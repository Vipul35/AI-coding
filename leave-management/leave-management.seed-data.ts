import {
  EmployeeLeaveAccount,
  LeaveCycleType,
  LeavePolicyVersion,
  LeaveRequest,
  LeaveRequestStatus,
  LedgerEntry,
  LedgerEntryType,
} from "./leave-management.types";
import { computeAvailableBalance } from "./leave-management.helpers";

/** Fixed IDs — use these in Postman / curl while testing. */
export const SEED_IDS = {
  orgId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
  managerId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  employeeBobId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
  employeeCarolId: "dddddddd-dddd-dddd-dddd-dddddddddddd",
  leaveTypeVacationId: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee",
  leaveTypeSickId: "ffffffff-ffff-ffff-ffff-ffffffffffff",
  leaveTypeOtherId: "10101010-1010-1010-1010-101010101010",
  policyVersionVacationId: "20202020-2020-2020-2020-202020202020",
  policyVersionVacationINId: "20202021-2021-2021-2021-202120212021",
  policyVersionSickId: "30303030-3030-3030-3030-303030303030",
  accountBobVacationId: "40404040-4040-4040-4040-404040404040",
  accountBobSickId: "50505050-5050-5050-5050-505050505050",
  accountCarolVacationId: "60606060-6060-6060-6060-606060606060",
  sampleApprovedRequestId: "70707070-7070-7070-7070-707070707070",
} as const;

export interface SeedEmployee {
  id: string;
  orgId: string;
  name: string;
  employeeCode: string;
  managerId: string | null;
  joiningDate: string;
  countryCode: string;
}

export interface SeedLeaveType {
  id: string;
  orgId: string;
  code: string;
  name: string;
  isPaid: boolean;
}

export interface InMemorySeedData {
  employees: SeedEmployee[];
  leaveTypes: SeedLeaveType[];
  policies: LeavePolicyVersion[];
  accounts: EmployeeLeaveAccount[];
  ledger: Map<string, LedgerEntry[]>;
  requests: LeaveRequest[];
}

function ledgerEntry(
  accountId: string,
  entryType: LedgerEntryType,
  quantity: number,
  balanceAfter: EmployeeLeaveAccount,
  createdAt: string,
  referenceId?: string,
): LedgerEntry {
  return {
    id: `${accountId}-${entryType}-${createdAt}`,
    accountId,
    entryType,
    quantity,
    balanceAfter: {
      accrued: balanceAfter.accrued,
      carriedForward: balanceAfter.carriedForward,
      used: balanceAfter.used,
      reserved: balanceAfter.reserved,
      expired: balanceAfter.expired,
      available: balanceAfter.available,
    },
    referenceType: referenceId ? "LEAVE_REQUEST" : "SYSTEM_JOB",
    referenceId,
    createdAt,
  };
}

export function buildInMemorySeedData(): InMemorySeedData {
  const { orgId } = SEED_IDS;
  const cycleStart = `${new Date().getFullYear()}-01-01`;
  const cycleEnd = `${new Date().getFullYear()}-12-31`;

  const employees: SeedEmployee[] = [
    {
      id: SEED_IDS.managerId,
      orgId,
      name: "Alice Manager",
      employeeCode: "MGR-001",
      managerId: null,
      joiningDate: "2018-03-15",
      countryCode: "US",
    },
    {
      id: SEED_IDS.employeeBobId,
      orgId,
      name: "Bob Employee",
      employeeCode: "EMP-101",
      managerId: SEED_IDS.managerId,
      joiningDate: "2021-06-01",
      countryCode: "US",
    },
    {
      id: SEED_IDS.employeeCarolId,
      orgId,
      name: "Carol Employee",
      employeeCode: "EMP-102",
      managerId: SEED_IDS.managerId,
      joiningDate: "2022-01-10",
      countryCode: "IN",
    },
  ];

  const leaveTypes: SeedLeaveType[] = [
    {
      id: SEED_IDS.leaveTypeVacationId,
      orgId,
      code: "VACATION",
      name: "Vacation Leave",
      isPaid: true,
    },
    {
      id: SEED_IDS.leaveTypeSickId,
      orgId,
      code: "SICK",
      name: "Sick Leave",
      isPaid: true,
    },
    {
      id: SEED_IDS.leaveTypeOtherId,
      orgId,
      code: "OTHER",
      name: "Other Leave",
      isPaid: false,
    },
  ];

  const policies: LeavePolicyVersion[] = [
    {
      id: SEED_IDS.policyVersionVacationId,
      policyId: "policy-vacation-us",
      leaveTypeId: SEED_IDS.leaveTypeVacationId,
      countryCode: "US",
      versionNumber: 1,
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      annualEntitlement: 25,
      accrualRules: { frequency: "MONTHLY", amountPerPeriod: 2.08 },
      carryForwardRules: { enabled: true, maxCarryForwardDays: 5 },
      expiryRules: { enabled: true, expiryAfterMonths: 3, appliesTo: "CARRIED_FORWARD" },
    },
    {
      id: SEED_IDS.policyVersionVacationINId,
      policyId: "policy-vacation-in",
      leaveTypeId: SEED_IDS.leaveTypeVacationId,
      countryCode: "IN",
      versionNumber: 1,
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      annualEntitlement: 20,
      accrualRules: { frequency: "MONTHLY", amountPerPeriod: 1.67 },
      carryForwardRules: { enabled: true, maxCarryForwardDays: 10 },
      expiryRules: { enabled: true, expiryAfterMonths: 6, appliesTo: "CARRIED_FORWARD" },
    },
    {
      id: SEED_IDS.policyVersionSickId,
      policyId: "policy-sick-us",
      leaveTypeId: SEED_IDS.leaveTypeSickId,
      countryCode: "US",
      versionNumber: 1,
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      annualEntitlement: 10,
      accrualRules: { frequency: "YEARLY", amountPerPeriod: 10 },
      carryForwardRules: { enabled: false },
      expiryRules: { enabled: false, appliesTo: "NONE" },
    },
  ];

  const bobVacation: EmployeeLeaveAccount = {
    id: SEED_IDS.accountBobVacationId,
    orgId,
    employeeId: SEED_IDS.employeeBobId,
    leaveTypeId: SEED_IDS.leaveTypeVacationId,
    policyVersionId: SEED_IDS.policyVersionVacationId,
    cycleStart,
    cycleEnd,
    accrued: 25,
    carriedForward: 0,
    used: 3,
    reserved: 0,
    expired: 0,
    available: 0,
    version: 1,
  };
  bobVacation.available = computeAvailableBalance(bobVacation);

  const bobSick: EmployeeLeaveAccount = {
    id: SEED_IDS.accountBobSickId,
    orgId,
    employeeId: SEED_IDS.employeeBobId,
    leaveTypeId: SEED_IDS.leaveTypeSickId,
    policyVersionId: SEED_IDS.policyVersionSickId,
    cycleStart,
    cycleEnd,
    accrued: 10,
    carriedForward: 0,
    used: 0,
    reserved: 0,
    expired: 0,
    available: 0,
    version: 1,
  };
  bobSick.available = computeAvailableBalance(bobSick);

  const carolVacation: EmployeeLeaveAccount = {
    id: SEED_IDS.accountCarolVacationId,
    orgId,
    employeeId: SEED_IDS.employeeCarolId,
    leaveTypeId: SEED_IDS.leaveTypeVacationId,
    policyVersionId: SEED_IDS.policyVersionVacationINId,
    cycleStart,
    cycleEnd,
    accrued: 20,
    carriedForward: 2,
    used: 0,
    reserved: 2,
    expired: 0,
    available: 0,
    version: 1,
  };
  carolVacation.available = computeAvailableBalance(carolVacation);

  const accounts = [bobVacation, bobSick, carolVacation];

  const ledger = new Map<string, LedgerEntry[]>();

  ledger.set(SEED_IDS.accountBobVacationId, [
    ledgerEntry(
      SEED_IDS.accountBobVacationId,
      LedgerEntryType.ACCRUAL,
      25,
      { ...bobVacation, used: 0, available: 25 },
      "2026-01-01T00:00:00.000Z",
    ),
    ledgerEntry(
      SEED_IDS.accountBobVacationId,
      LedgerEntryType.DEBIT,
      3,
      bobVacation,
      "2026-02-10T10:00:00.000Z",
      SEED_IDS.sampleApprovedRequestId,
    ),
  ]);

  ledger.set(SEED_IDS.accountBobSickId, [
    ledgerEntry(
      SEED_IDS.accountBobSickId,
      LedgerEntryType.ACCRUAL,
      10,
      bobSick,
      "2026-01-01T00:00:00.000Z",
    ),
  ]);

  ledger.set(SEED_IDS.accountCarolVacationId, [
    ledgerEntry(
      SEED_IDS.accountCarolVacationId,
      LedgerEntryType.ACCRUAL,
      20,
      { ...carolVacation, carriedForward: 0, reserved: 0, available: 20 },
      "2026-01-01T00:00:00.000Z",
    ),
    ledgerEntry(
      SEED_IDS.accountCarolVacationId,
      LedgerEntryType.CARRY_FORWARD,
      2,
      { ...carolVacation, reserved: 0, available: 22 },
      "2026-01-01T00:01:00.000Z",
    ),
    ledgerEntry(
      SEED_IDS.accountCarolVacationId,
      LedgerEntryType.RESERVE,
      2,
      carolVacation,
      "2026-03-01T09:00:00.000Z",
      "pending-carol-request",
    ),
  ]);

  const requests: LeaveRequest[] = [
    {
      id: SEED_IDS.sampleApprovedRequestId,
      orgId,
      employeeId: SEED_IDS.employeeBobId,
      leaveTypeId: SEED_IDS.leaveTypeVacationId,
      accountId: SEED_IDS.accountBobVacationId,
      status: LeaveRequestStatus.APPROVED,
      startDate: "2026-02-03",
      endDate: "2026-02-05",
      totalDays: 3,
      reason: "Family trip",
      approverId: SEED_IDS.managerId,
      createdAt: "2026-02-01T08:00:00.000Z",
      updatedAt: "2026-02-10T10:00:00.000Z",
    },
    {
      id: "pending-carol-request",
      orgId,
      employeeId: SEED_IDS.employeeCarolId,
      leaveTypeId: SEED_IDS.leaveTypeVacationId,
      accountId: SEED_IDS.accountCarolVacationId,
      status: LeaveRequestStatus.PENDING,
      startDate: "2026-04-07",
      endDate: "2026-04-08",
      totalDays: 2,
      reason: "Personal errand",
      approverId: SEED_IDS.managerId,
      createdAt: "2026-03-01T09:00:00.000Z",
      updatedAt: "2026-03-01T09:00:00.000Z",
    },
  ];

  return { employees, leaveTypes, policies, accounts, ledger, requests };
}

export const SEED_TEST_FIXTURE = {
  description: "In-memory test data — no database. All state resets on server restart.",
  orgId: SEED_IDS.orgId,
  manager: {
    id: SEED_IDS.managerId,
    name: "Alice Manager",
    pendingApprovalsUrl: `/api/v1/organizations/${SEED_IDS.orgId}/managers/${SEED_IDS.managerId}/leave-requests/pending`,
  },
  employees: [
    {
      id: SEED_IDS.employeeBobId,
      name: "Bob Employee",
      countryCode: "US",
      balancesUrl: `/api/v1/organizations/${SEED_IDS.orgId}/employees/${SEED_IDS.employeeBobId}/leave-balances`,
    },
    {
      id: SEED_IDS.employeeCarolId,
      name: "Carol Employee",
      countryCode: "IN",
      balancesUrl: `/api/v1/organizations/${SEED_IDS.orgId}/employees/${SEED_IDS.employeeCarolId}/leave-balances`,
    },
  ],
  geoPolicies: [
    {
      leaveTypeCode: "VACATION",
      countryCode: "US",
      annualEntitlement: 25,
      policyVersionId: SEED_IDS.policyVersionVacationId,
    },
    {
      leaveTypeCode: "VACATION",
      countryCode: "IN",
      annualEntitlement: 20,
      policyVersionId: SEED_IDS.policyVersionVacationINId,
    },
    {
      leaveTypeCode: "SICK",
      countryCode: "US",
      annualEntitlement: 10,
      policyVersionId: SEED_IDS.policyVersionSickId,
    },
  ],
  leaveTypes: [
    { id: SEED_IDS.leaveTypeVacationId, code: "VACATION", name: "Vacation Leave" },
    { id: SEED_IDS.leaveTypeSickId, code: "SICK", name: "Sick Leave" },
    { id: SEED_IDS.leaveTypeOtherId, code: "OTHER", name: "Other Leave" },
  ],
  sampleApplyLeaveBody: {
    leaveTypeId: SEED_IDS.leaveTypeVacationId,
    startDate: "2026-05-12",
    endDate: "2026-05-14",
    reason: "Long weekend",
  },
  headers: {
    idempotencyKey: "any-unique-uuid-per-mutation",
    actorId: "use employee or manager id for cancel/approve/reject",
  },
  cycleType: LeaveCycleType.CALENDAR_YEAR,
};
