import {
  AccrualRules,
  CycleWindow,
  EmployeeLeaveAccount,
  LeaveBalanceSnapshot,
  LeavePolicyVersion,
  LeaveRequestStatus,
  LedgerEntry,
  LedgerEntryType,
} from "./leave-management.types";
import { LEAVE_REQUEST_TRANSITIONS } from "./leave-management.constants";

const MS_PER_DAY = 86_400_000;

export function computeAvailableBalance(
  snapshot: LeaveBalanceSnapshot,
): number {
  const available =
    snapshot.accrued +
    snapshot.carriedForward -
    snapshot.used -
    snapshot.reserved -
    snapshot.expired;
  return roundDays(available);
}

export function roundDays(value: number): number {
  return Math.round(value * 100) / 100;
}

export function computeLeaveDays(startDate: string, endDate: string): number {
  const start = parseDate(startDate);
  const end = parseDate(endDate);
  if (end < start) {
    return -1;
  }
  return roundDays((end.getTime() - start.getTime()) / MS_PER_DAY + 1);
}

export function isValidDateRange(startDate: string, endDate: string): boolean {
  return computeLeaveDays(startDate, endDate) > 0;
}

export function resolveCycleWindow(
  cycleType: string,
  referenceDate: Date,
  joiningDate: string,
): CycleWindow {
  if (cycleType === "JOINING_DATE_ANNIVERSARY") {
    const join = parseDate(joiningDate);
    const year = referenceDate.getFullYear();
    let cycleStart = new Date(year, join.getMonth(), join.getDate());
    if (referenceDate < cycleStart) {
      cycleStart = new Date(year - 1, join.getMonth(), join.getDate());
    }
    const cycleEnd = new Date(
      cycleStart.getFullYear() + 1,
      cycleStart.getMonth(),
      cycleStart.getDate() - 1,
    );
    return {
      cycleStart: formatDate(cycleStart),
      cycleEnd: formatDate(cycleEnd),
    };
  }

  const year = referenceDate.getFullYear();
  return {
    cycleStart: `${year}-01-01`,
    cycleEnd: `${year}-12-31`,
  };
}

export interface PolicyGeoFilter {
  countryCode: string;
  leaveTypeId: string;
}

export function resolveActivePolicyVersion(
  versions: LeavePolicyVersion[],
  asOf: Date,
  geo?: PolicyGeoFilter,
): LeavePolicyVersion | null {
  const asOfStr = formatDate(asOf);
  return (
    versions
      .filter(
        (v) =>
          v.effectiveFrom <= asOfStr &&
          (!v.effectiveTo || v.effectiveTo >= asOfStr) &&
          (!geo ||
            (v.countryCode === geo.countryCode &&
              v.leaveTypeId === geo.leaveTypeId)),
      )
      .sort((a, b) => b.versionNumber - a.versionNumber)[0] ?? null
  );
}

export function calculateMonthlyAccrual(
  policy: LeavePolicyVersion,
  monthsElapsed: number,
  alreadyAccrued: number,
): number {
  const rules: AccrualRules = policy.accrualRules;
  if (!rules || rules.frequency === "NONE") {
    return 0;
  }

  let amount = 0;
  switch (rules.frequency) {
    case "MONTHLY":
      amount = (rules.amountPerPeriod ?? 0) * monthsElapsed;
      break;
    case "QUARTERLY":
      amount = (rules.amountPerPeriod ?? 0) * Math.floor(monthsElapsed / 3);
      break;
    case "YEARLY":
      amount = rules.amountPerPeriod ?? policy.annualEntitlement;
      break;
    default:
      amount = 0;
  }

  if (rules.maxAccrualPerCycle != null) {
    amount = Math.min(amount, rules.maxAccrualPerCycle - alreadyAccrued);
  }
  return roundDays(Math.max(0, amount));
}

export function applyPolicyChangeAdjustment(
  oldEntitlement: number,
  newEntitlement: number,
  currentAvailable: number,
): number {
  if (newEntitlement >= oldEntitlement) {
    return 0;
  }
  const capReduction = oldEntitlement - newEntitlement;
  return roundDays(-Math.min(capReduction, currentAvailable));
}

export function canTransition(
  current: LeaveRequestStatus,
  next: LeaveRequestStatus,
): boolean {
  const allowed = LEAVE_REQUEST_TRANSITIONS[current] ?? [];
  return allowed.includes(next);
}

export function hasSufficientBalance(
  account: EmployeeLeaveAccount,
  requestedDays: number,
): boolean {
  return computeAvailableBalance(account) >= requestedDays;
}

export function buildReserveMutation(
  account: EmployeeLeaveAccount,
  quantity: number,
): { account: EmployeeLeaveAccount; ledger: Omit<LedgerEntry, "id" | "createdAt"> } {
  const next: EmployeeLeaveAccount = {
    ...account,
    reserved: roundDays(account.reserved + quantity),
    version: account.version + 1,
  };
  next.available = computeAvailableBalance(next);
  return {
    account: next,
    ledger: buildLedgerEntry(account, next, LedgerEntryType.RESERVE, quantity),
  };
}

export function buildReleaseMutation(
  account: EmployeeLeaveAccount,
  quantity: number,
): { account: EmployeeLeaveAccount; ledger: Omit<LedgerEntry, "id" | "createdAt"> } {
  const next: EmployeeLeaveAccount = {
    ...account,
    reserved: roundDays(Math.max(0, account.reserved - quantity)),
    version: account.version + 1,
  };
  next.available = computeAvailableBalance(next);
  return {
    account: next,
    ledger: buildLedgerEntry(account, next, LedgerEntryType.RELEASE, quantity),
  };
}

export function buildApproveMutation(
  account: EmployeeLeaveAccount,
  quantity: number,
): {
  account: EmployeeLeaveAccount;
  ledgers: Omit<LedgerEntry, "id" | "createdAt">[];
} {
  const afterRelease: EmployeeLeaveAccount = {
    ...account,
    reserved: roundDays(Math.max(0, account.reserved - quantity)),
    version: account.version + 1,
  };
  afterRelease.available = computeAvailableBalance(afterRelease);

  const afterDebit: EmployeeLeaveAccount = {
    ...afterRelease,
    used: roundDays(afterRelease.used + quantity),
    version: afterRelease.version + 1,
  };
  afterDebit.available = computeAvailableBalance(afterDebit);

  return {
    account: afterDebit,
    ledgers: [
      buildLedgerEntry(account, afterRelease, LedgerEntryType.RELEASE, quantity),
      buildLedgerEntry(
        afterRelease,
        afterDebit,
        LedgerEntryType.DEBIT,
        quantity,
      ),
    ],
  };
}

export function reconstructBalanceFromLedger(
  entries: LedgerEntry[],
  asOf: Date,
): LeaveBalanceSnapshot {
  const snapshot: LeaveBalanceSnapshot = {
    accrued: 0,
    carriedForward: 0,
    used: 0,
    reserved: 0,
    expired: 0,
    available: 0,
  };

  const filtered = entries
    .filter((e) => new Date(e.createdAt) <= asOf)
    .sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    );

  for (const entry of filtered) {
    applyLedgerEntryToSnapshot(snapshot, entry);
  }
  snapshot.available = computeAvailableBalance(snapshot);
  return snapshot;
}

export function datesOverlap(
  aStart: string,
  aEnd: string,
  bStart: string,
  bEnd: string,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

export function buildIdempotencyScope(
  orgId: string,
  operation: string,
  key: string,
): string {
  return `${orgId}:${operation}:${key}`;
}

function applyLedgerEntryToSnapshot(
  snapshot: LeaveBalanceSnapshot,
  entry: LedgerEntry,
): void {
  const qty = entry.quantity;
  switch (entry.entryType) {
    case LedgerEntryType.ACCRUAL:
      snapshot.accrued = roundDays(snapshot.accrued + qty);
      break;
    case LedgerEntryType.CARRY_FORWARD:
      snapshot.carriedForward = roundDays(snapshot.carriedForward + qty);
      break;
    case LedgerEntryType.EXPIRE:
      snapshot.expired = roundDays(snapshot.expired + qty);
      break;
    case LedgerEntryType.DEBIT:
      snapshot.used = roundDays(snapshot.used + qty);
      break;
    case LedgerEntryType.RESERVE:
      snapshot.reserved = roundDays(snapshot.reserved + qty);
      break;
    case LedgerEntryType.RELEASE:
      snapshot.reserved = roundDays(Math.max(0, snapshot.reserved - qty));
      break;
    case LedgerEntryType.POLICY_ADJUSTMENT:
      snapshot.accrued = roundDays(snapshot.accrued + qty);
      break;
    default:
      break;
  }
}

function buildLedgerEntry(
  before: EmployeeLeaveAccount,
  after: EmployeeLeaveAccount,
  entryType: LedgerEntryType,
  quantity: number,
): Omit<LedgerEntry, "id" | "createdAt"> {
  return {
    accountId: after.id,
    entryType,
    quantity,
    balanceAfter: {
      accrued: after.accrued,
      carriedForward: after.carriedForward,
      used: after.used,
      reserved: after.reserved,
      expired: after.expired,
      available: after.available,
    },
    referenceType: "LEAVE_REQUEST",
  };
}

function parseDate(value: string): Date {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}

function formatDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
