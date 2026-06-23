export enum LeaveCycleType {
  CALENDAR_YEAR = "CALENDAR_YEAR",
  JOINING_DATE_ANNIVERSARY = "JOINING_DATE_ANNIVERSARY",
}

export enum LeaveRequestStatus {
  PENDING = "PENDING",
  APPROVED = "APPROVED",
  REJECTED = "REJECTED",
  CANCELLED = "CANCELLED",
}

export enum LedgerEntryType {
  ACCRUAL = "ACCRUAL",
  CARRY_FORWARD = "CARRY_FORWARD",
  EXPIRE = "EXPIRE",
  DEBIT = "DEBIT",
  RESERVE = "RESERVE",
  RELEASE = "RELEASE",
  POLICY_ADJUSTMENT = "POLICY_ADJUSTMENT",
}

export interface LeaveBalanceSnapshot {
  accrued: number;
  carriedForward: number;
  used: number;
  reserved: number;
  expired: number;
  available: number;
}

export interface EmployeeLeaveAccount extends LeaveBalanceSnapshot {
  id: string;
  orgId: string;
  employeeId: string;
  leaveTypeId: string;
  policyVersionId: string;
  cycleStart: string;
  cycleEnd: string;
  version: number;
}

export interface LeavePolicy {
  id: string;
  orgId: string;
  leaveTypeId: string;
  countryCode: string;
  cycleType: LeaveCycleType;
}

export interface LeavePolicyVersion {
  id: string;
  policyId: string;
  leaveTypeId: string;
  countryCode: string;
  versionNumber: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  annualEntitlement: number;
  accrualRules: AccrualRules;
  carryForwardRules: CarryForwardRules;
  expiryRules: ExpiryRules;
}

export interface AccrualRules {
  frequency: "MONTHLY" | "QUARTERLY" | "YEARLY" | "NONE";
  amountPerPeriod?: number;
  maxAccrualPerCycle?: number;
  prorateOnJoin?: boolean;
}

export interface CarryForwardRules {
  enabled: boolean;
  maxCarryForwardDays?: number;
  expiryMonths?: number;
}

export interface ExpiryRules {
  enabled: boolean;
  expiryAfterMonths?: number;
  appliesTo: "CARRIED_FORWARD" | "ALL" | "NONE";
}

export interface LeaveRequest {
  id: string;
  orgId: string;
  employeeId: string;
  leaveTypeId: string;
  accountId: string;
  status: LeaveRequestStatus;
  startDate: string;
  endDate: string;
  totalDays: number;
  reason?: string;
  approverId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  accountId: string;
  entryType: LedgerEntryType;
  quantity: number;
  balanceAfter: LeaveBalanceSnapshot;
  referenceType?: string;
  referenceId?: string;
  createdAt: string;
}

export interface CycleWindow {
  cycleStart: string;
  cycleEnd: string;
}

export interface PaginatedResult<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ApiErrorBody {
  statusCode: number;
  error: string;
  message: string;
}
