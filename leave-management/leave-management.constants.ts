export const LEAVE_MANAGEMENT_API_TAG = "Leave Management";

export const LeaveManagementApiPath = {
  BASE: "api/v1/organizations/:orgId",
  LEAVE_BALANCES: "employees/:employeeId/leave-balances",
  LEAVE_BALANCE_HISTORY:
    "employees/:employeeId/leave-balances/:leaveTypeId/history",
  LEAVE_BALANCE_RECONSTRUCT:
    "employees/:employeeId/leave-balances/:leaveTypeId/reconstruct",
  APPLY_LEAVE: "employees/:employeeId/leave-requests",
  MY_LEAVE_REQUESTS: "employees/:employeeId/leave-requests",
  LEAVE_REQUEST: "leave-requests/:requestId",
  CANCEL_LEAVE: "leave-requests/:requestId/cancel",
  PENDING_APPROVALS: "managers/:managerId/leave-requests/pending",
  APPROVE_LEAVE: "leave-requests/:requestId/approve",
  REJECT_LEAVE: "leave-requests/:requestId/reject",
  CREATE_LEAVE_TYPE: "leave-types",
  CREATE_LEAVE_POLICY: "leave-policies",
  RUN_ACCRUAL: "internal/leave-accrual/run",
  TEST_FIXTURE: "leave-management/test-fixture",
  LIST_LEAVE_TYPES: "leave-types",
} as const;

export const LeaveManagementErrorCode = {
  EMPLOYEE_NOT_FOUND: "EMPLOYEE_NOT_FOUND",
  ACCOUNT_NOT_FOUND: "ACCOUNT_NOT_FOUND",
  REQUEST_NOT_FOUND: "REQUEST_NOT_FOUND",
  INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE",
  INVALID_DATE_RANGE: "INVALID_DATE_RANGE",
  INVALID_AS_OF: "INVALID_AS_OF",
  INVALID_STATE_TRANSITION: "INVALID_STATE_TRANSITION",
  DUPLICATE_REQUEST: "DUPLICATE_REQUEST",
  OVERLAPPING_LEAVE: "OVERLAPPING_LEAVE",
  FORBIDDEN: "FORBIDDEN",
  NOT_APPROVER: "NOT_APPROVER",
  LEAVE_TYPE_EXISTS: "LEAVE_TYPE_EXISTS",
  CONCURRENT_MODIFICATION: "CONCURRENT_MODIFICATION",
  POLICY_NOT_FOUND_FOR_COUNTRY: "POLICY_NOT_FOUND_FOR_COUNTRY",
  POLICY_COUNTRY_MISMATCH: "POLICY_COUNTRY_MISMATCH",
} as const;

export const IDEMPOTENCY_HEADER = "idempotency-key";

export const LEAVE_REQUEST_TRANSITIONS: Record<string, string[]> = {
  PENDING: ["APPROVED", "REJECTED", "CANCELLED"],
  APPROVED: [],
  REJECTED: [],
  CANCELLED: [],
};

/**
 * API error catalog — maps error codes to HTTP status codes.
 */
export const LEAVE_API_ERRORS: Record<
  string,
  { status: number; message: string }
> = {
  [LeaveManagementErrorCode.EMPLOYEE_NOT_FOUND]: {
    status: 404,
    message: "Employee not found",
  },
  [LeaveManagementErrorCode.ACCOUNT_NOT_FOUND]: {
    status: 404,
    message: "Leave account not found for employee and leave type",
  },
  [LeaveManagementErrorCode.REQUEST_NOT_FOUND]: {
    status: 404,
    message: "Leave request not found",
  },
  [LeaveManagementErrorCode.INSUFFICIENT_BALANCE]: {
    status: 409,
    message: "Insufficient leave balance",
  },
  [LeaveManagementErrorCode.INVALID_DATE_RANGE]: {
    status: 400,
    message: "Invalid leave date range",
  },
  [LeaveManagementErrorCode.INVALID_AS_OF]: {
    status: 400,
    message: "Invalid asOf timestamp",
  },
  [LeaveManagementErrorCode.INVALID_STATE_TRANSITION]: {
    status: 409,
    message: "Leave request cannot transition to the requested state",
  },
  [LeaveManagementErrorCode.DUPLICATE_REQUEST]: {
    status: 409,
    message: "Duplicate leave request",
  },
  [LeaveManagementErrorCode.OVERLAPPING_LEAVE]: {
    status: 422,
    message: "Leave dates overlap with an existing approved or pending request",
  },
  [LeaveManagementErrorCode.FORBIDDEN]: {
    status: 403,
    message: "Forbidden",
  },
  [LeaveManagementErrorCode.NOT_APPROVER]: {
    status: 403,
    message: "Caller is not the designated approver",
  },
  [LeaveManagementErrorCode.LEAVE_TYPE_EXISTS]: {
    status: 409,
    message: "Leave type code already exists",
  },
  [LeaveManagementErrorCode.CONCURRENT_MODIFICATION]: {
    status: 409,
    message: "Balance was modified concurrently; retry the request",
  },
  [LeaveManagementErrorCode.POLICY_NOT_FOUND_FOR_COUNTRY]: {
    status: 404,
    message: "No leave policy configured for this leave type in the employee country",
  },
  [LeaveManagementErrorCode.POLICY_COUNTRY_MISMATCH]: {
    status: 422,
    message: "Leave account policy does not match employee country",
  },
};
