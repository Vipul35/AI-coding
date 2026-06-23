import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
  BadRequestException,
  OnModuleInit,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import {
  LEAVE_API_ERRORS,
  LeaveManagementErrorCode,
} from "./leave-management.constants";
import {
  buildApproveMutation,
  buildIdempotencyScope,
  buildReleaseMutation,
  buildReserveMutation,
  canTransition,
  computeLeaveDays,
  datesOverlap,
  hasSufficientBalance,
  isValidDateRange,
  reconstructBalanceFromLedger,
  resolveActivePolicyVersion,
} from "./leave-management.helpers";
import {
  buildInMemorySeedData,
  SEED_IDS,
  SEED_TEST_FIXTURE,
  SeedEmployee,
  SeedLeaveType,
} from "./leave-management.seed-data";
import {
  ApplyLeaveDto,
  CreateLeavePolicyDto,
  CreateLeaveTypeDto,
  LeaveActionDto,
} from "./dto/leave-management.dto";
import {
  EmployeeLeaveAccount,
  LeavePolicyVersion,
  LeaveRequest,
  LeaveRequestStatus,
  LedgerEntry,
  PaginatedResult,
} from "./leave-management.types";

/**
 * Fully in-memory leave management — no database.
 * Hardcoded seed data loads on startup; all mutations stay in Maps until restart.
 */
@Injectable()
export class LeaveManagementService implements OnModuleInit {
  private accounts = new Map<string, EmployeeLeaveAccount>();
  private requests = new Map<string, LeaveRequest>();
  private ledger = new Map<string, LedgerEntry[]>();
  private idempotency = new Map<string, unknown>();
  private leaveTypes = new Map<string, SeedLeaveType>();
  private employees = new Map<string, SeedEmployee>();
  private policyVersions = new Map<string, LeavePolicyVersion>();

  onModuleInit(): void {
    this.loadSeedData();
  }

  getTestFixture() {
    return SEED_TEST_FIXTURE;
  }

  resetToSeed(): { message: string } {
    this.loadSeedData();
    return { message: "In-memory store reset to hardcoded seed data" };
  }

  getLeaveTypes(orgId: string): SeedLeaveType[] {
    return [...this.leaveTypes.values()].filter((t) => t.orgId === orgId);
  }

  getBalances(
    orgId: string,
    employeeId: string,
    leaveTypeId?: string,
  ): (EmployeeLeaveAccount & { countryCode: string })[] {
    const employee = this.getEmployee(orgId, employeeId);
    return [...this.accounts.values()]
      .filter(
        (a) =>
          a.orgId === orgId &&
          a.employeeId === employeeId &&
          (!leaveTypeId || a.leaveTypeId === leaveTypeId),
      )
      .map((account) => ({
        ...account,
        countryCode: employee.countryCode,
      }));
  }

  getBalanceHistory(
    orgId: string,
    employeeId: string,
    leaveTypeId: string,
    page = 1,
    pageSize = 50,
  ): PaginatedResult<LedgerEntry> {
    const account = this.findAccount(orgId, employeeId, leaveTypeId);
    const entries = this.ledger.get(account.id) ?? [];
    const start = (page - 1) * pageSize;
    return {
      data: entries.slice(start, start + pageSize),
      page,
      pageSize,
      total: entries.length,
    };
  }

  reconstructBalance(
    orgId: string,
    employeeId: string,
    leaveTypeId: string,
    asOf: string,
  ) {
    if (Number.isNaN(Date.parse(asOf))) {
      this.throwError(LeaveManagementErrorCode.INVALID_AS_OF);
    }
    const account = this.findAccount(orgId, employeeId, leaveTypeId);
    const entries = this.ledger.get(account.id) ?? [];
    return reconstructBalanceFromLedger(entries, new Date(asOf));
  }

  applyLeave(
    orgId: string,
    employeeId: string,
    dto: ApplyLeaveDto,
    idempotencyKey?: string,
  ): LeaveRequest {
    const cached = this.checkIdempotency<LeaveRequest>(
      orgId,
      "apply-leave",
      idempotencyKey,
    );
    if (cached) return cached;

    if (!isValidDateRange(dto.startDate, dto.endDate)) {
      this.throwError(LeaveManagementErrorCode.INVALID_DATE_RANGE);
    }

    const totalDays = computeLeaveDays(dto.startDate, dto.endDate);
    const employee = this.getEmployee(orgId, employeeId);
    this.assertPolicyExistsForEmployee(
      orgId,
      employee.countryCode,
      dto.leaveTypeId,
    );
    const account = this.findAccount(orgId, employeeId, dto.leaveTypeId);

    this.assertNoOverlap(employeeId, dto.startDate, dto.endDate);

    if (!hasSufficientBalance(account, totalDays)) {
      this.throwError(LeaveManagementErrorCode.INSUFFICIENT_BALANCE);
    }

    const request: LeaveRequest = {
      id: randomUUID(),
      orgId,
      employeeId,
      leaveTypeId: dto.leaveTypeId,
      accountId: account.id,
      status: LeaveRequestStatus.PENDING,
      startDate: dto.startDate,
      endDate: dto.endDate,
      totalDays,
      reason: dto.reason,
      approverId: employee.managerId ?? undefined,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const { account: updated, ledger: entry } = buildReserveMutation(
      account,
      totalDays,
    );
    this.accounts.set(account.id, updated);
    this.appendLedger(account.id, entry, request.id);
    this.requests.set(request.id, request);
    this.saveIdempotency(orgId, "apply-leave", idempotencyKey, request);
    return request;
  }

  listLeaveRequests(
    orgId: string,
    employeeId: string,
    status?: string,
    page = 1,
    pageSize = 20,
  ): PaginatedResult<LeaveRequest> {
    const all = [...this.requests.values()].filter(
      (r) => r.orgId === orgId && r.employeeId === employeeId,
    );
    const filtered = status ? all.filter((r) => r.status === status) : all;
    const start = (page - 1) * pageSize;
    return {
      data: filtered.slice(start, start + pageSize),
      page,
      pageSize,
      total: filtered.length,
    };
  }

  getLeaveRequest(orgId: string, requestId: string): LeaveRequest {
    const request = this.requests.get(requestId);
    if (!request || request.orgId !== orgId) {
      this.throwError(LeaveManagementErrorCode.REQUEST_NOT_FOUND);
    }
    return request;
  }

  cancelLeave(
    orgId: string,
    requestId: string,
    actorId: string,
    _dto: LeaveActionDto,
    idempotencyKey?: string,
  ): LeaveRequest {
    const cached = this.checkIdempotency<LeaveRequest>(
      orgId,
      "cancel-leave",
      idempotencyKey,
    );
    if (cached) return cached;

    const request = this.getLeaveRequest(orgId, requestId);
    if (request.employeeId !== actorId) {
      this.throwError(LeaveManagementErrorCode.FORBIDDEN);
    }
    this.transitionRequest(request, LeaveRequestStatus.CANCELLED);
    this.releaseReservation(request);
    request.updatedAt = new Date().toISOString();
    this.saveIdempotency(orgId, "cancel-leave", idempotencyKey, request);
    return request;
  }

  listPendingApprovals(
    orgId: string,
    managerId: string,
    page = 1,
    pageSize = 20,
  ): PaginatedResult<LeaveRequest> {
    const pending = [...this.requests.values()].filter((r) => {
      if (r.orgId !== orgId || r.status !== LeaveRequestStatus.PENDING) {
        return false;
      }
      if (r.approverId === managerId) return true;
      const employee = this.employees.get(r.employeeId);
      return employee?.managerId === managerId;
    });
    const start = (page - 1) * pageSize;
    return {
      data: pending.slice(start, start + pageSize),
      page,
      pageSize,
      total: pending.length,
    };
  }

  approveLeave(
    orgId: string,
    requestId: string,
    managerId: string,
    _dto: LeaveActionDto,
    idempotencyKey?: string,
  ): LeaveRequest {
    const cached = this.checkIdempotency<LeaveRequest>(
      orgId,
      "approve-leave",
      idempotencyKey,
    );
    if (cached) return cached;

    const request = this.getLeaveRequest(orgId, requestId);
    this.assertManagerCanAct(request, managerId);
    this.transitionRequest(request, LeaveRequestStatus.APPROVED);

    const account = this.accounts.get(request.accountId);
    const { account: updated, ledgers } = buildApproveMutation(
      account,
      request.totalDays,
    );
    this.accounts.set(account.id, updated);
    for (const entry of ledgers) {
      this.appendLedger(account.id, entry, request.id);
    }
    request.updatedAt = new Date().toISOString();
    this.saveIdempotency(orgId, "approve-leave", idempotencyKey, request);
    return request;
  }

  rejectLeave(
    orgId: string,
    requestId: string,
    managerId: string,
    _dto: LeaveActionDto,
    idempotencyKey?: string,
  ): LeaveRequest {
    const cached = this.checkIdempotency<LeaveRequest>(
      orgId,
      "reject-leave",
      idempotencyKey,
    );
    if (cached) return cached;

    const request = this.getLeaveRequest(orgId, requestId);
    this.assertManagerCanAct(request, managerId);
    this.transitionRequest(request, LeaveRequestStatus.REJECTED);
    this.releaseReservation(request);
    request.updatedAt = new Date().toISOString();
    this.saveIdempotency(orgId, "reject-leave", idempotencyKey, request);
    return request;
  }

  createLeaveType(orgId: string, dto: CreateLeaveTypeDto) {
    const existing = [...this.leaveTypes.values()].find(
      (t) => t.orgId === orgId && t.code === dto.code,
    );
    if (existing) {
      this.throwError(LeaveManagementErrorCode.LEAVE_TYPE_EXISTS);
    }
    const type: SeedLeaveType = {
      id: randomUUID(),
      orgId,
      code: dto.code,
      name: dto.name,
      isPaid: dto.isPaid ?? true,
    };
    this.leaveTypes.set(type.id, type);
    return type;
  }

  createLeavePolicy(orgId: string, dto: CreateLeavePolicyDto) {
    const countryCode = dto.countryCode.toUpperCase();
    const version: LeavePolicyVersion = {
      id: randomUUID(),
      policyId: randomUUID(),
      leaveTypeId: dto.leaveTypeId,
      countryCode,
      versionNumber: 1,
      effectiveFrom: dto.effectiveFrom,
      effectiveTo: null,
      annualEntitlement: dto.annualEntitlement,
      accrualRules: (dto.accrualRules ?? {
        frequency: "NONE",
      }) as unknown as LeavePolicyVersion["accrualRules"],
      carryForwardRules: (dto.carryForwardRules ?? {
        enabled: false,
      }) as unknown as LeavePolicyVersion["carryForwardRules"],
      expiryRules: (dto.expiryRules ?? {
        enabled: false,
        appliesTo: "NONE",
      }) as unknown as LeavePolicyVersion["expiryRules"],
    };
    this.policyVersions.set(version.id, version);
    return {
      orgId,
      policyId: version.policyId,
      versionId: version.id,
      countryCode,
      ...dto,
    };
  }

  private loadSeedData(): void {
    const seed = buildInMemorySeedData();
    this.accounts.clear();
    this.requests.clear();
    this.ledger.clear();
    this.idempotency.clear();
    this.leaveTypes.clear();
    this.employees.clear();
    this.policyVersions.clear();

    for (const employee of seed.employees) {
      this.employees.set(employee.id, employee);
    }
    for (const type of seed.leaveTypes) {
      this.leaveTypes.set(type.id, type);
    }
    for (const policy of seed.policies) {
      this.policyVersions.set(policy.id, policy);
    }
    for (const account of seed.accounts) {
      this.accounts.set(account.id, account);
    }
    for (const request of seed.requests) {
      this.requests.set(request.id, request);
    }
    for (const [accountId, entries] of seed.ledger.entries()) {
      this.ledger.set(accountId, [...entries]);
    }
  }

  private findAccount(
    orgId: string,
    employeeId: string,
    leaveTypeId: string,
  ): EmployeeLeaveAccount {
    const employee = this.getEmployee(orgId, employeeId);
    const account = [...this.accounts.values()].find(
      (a) =>
        a.orgId === orgId &&
        a.employeeId === employeeId &&
        a.leaveTypeId === leaveTypeId,
    );
    if (!account) {
      this.throwError(LeaveManagementErrorCode.ACCOUNT_NOT_FOUND);
    }
    this.assertAccountPolicyMatchesCountry(account, employee.countryCode);
    return account;
  }

  private assertPolicyExistsForEmployee(
    _orgId: string,
    countryCode: string,
    leaveTypeId: string,
  ): void {
    const policy = resolveActivePolicyVersion(
      [...this.policyVersions.values()],
      new Date(),
      { countryCode, leaveTypeId },
    );
    if (!policy) {
      this.throwError(LeaveManagementErrorCode.POLICY_NOT_FOUND_FOR_COUNTRY);
    }
  }

  private assertAccountPolicyMatchesCountry(
    account: EmployeeLeaveAccount,
    countryCode: string,
  ): void {
    const policy = this.policyVersions.get(account.policyVersionId);
    if (!policy || policy.countryCode !== countryCode) {
      this.throwError(LeaveManagementErrorCode.POLICY_COUNTRY_MISMATCH);
    }
  }

  private getEmployee(orgId: string, employeeId: string): SeedEmployee {
    const employee = this.employees.get(employeeId);
    if (!employee || employee.orgId !== orgId) {
      this.throwError(LeaveManagementErrorCode.EMPLOYEE_NOT_FOUND);
    }
    return employee;
  }

  private assertManagerCanAct(
    request: LeaveRequest,
    managerId: string,
  ): void {
    const employee = this.employees.get(request.employeeId);
    const isApprover =
      request.approverId === managerId ||
      employee?.managerId === managerId;
    if (!isApprover) {
      this.throwError(LeaveManagementErrorCode.NOT_APPROVER);
    }
  }

  private transitionRequest(
    request: LeaveRequest,
    next: LeaveRequestStatus,
  ): void {
    if (!canTransition(request.status, next)) {
      this.throwError(LeaveManagementErrorCode.INVALID_STATE_TRANSITION);
    }
    request.status = next;
  }

  private releaseReservation(request: LeaveRequest): void {
    const account = this.accounts.get(request.accountId);
    const { account: updated, ledger: entry } = buildReleaseMutation(
      account,
      request.totalDays,
    );
    this.accounts.set(account.id, updated);
    this.appendLedger(account.id, entry, request.id);
  }

  private appendLedger(
    accountId: string,
    entry: Omit<LedgerEntry, "id" | "createdAt">,
    referenceId: string,
  ): void {
    const full: LedgerEntry = {
      ...entry,
      id: randomUUID(),
      referenceId,
      createdAt: new Date().toISOString(),
    };
    const list = this.ledger.get(accountId) ?? [];
    list.push(full);
    this.ledger.set(accountId, list);
  }

  private assertNoOverlap(
    employeeId: string,
    startDate: string,
    endDate: string,
  ): void {
    const overlapping = [...this.requests.values()].some(
      (r) =>
        r.employeeId === employeeId &&
        (r.status === LeaveRequestStatus.PENDING ||
          r.status === LeaveRequestStatus.APPROVED) &&
        datesOverlap(r.startDate, r.endDate, startDate, endDate),
    );
    if (overlapping) {
      throw new UnprocessableEntityException(
        LEAVE_API_ERRORS[LeaveManagementErrorCode.OVERLAPPING_LEAVE],
      );
    }
  }

  private checkIdempotency<T>(
    orgId: string,
    operation: string,
    key?: string,
  ): T | null {
    if (!key) return null;
    const scope = buildIdempotencyScope(orgId, operation, key);
    return (this.idempotency.get(scope) as T) ?? null;
  }

  private saveIdempotency(
    orgId: string,
    operation: string,
    key: string | undefined,
    body: unknown,
  ): void {
    if (!key) return;
    const scope = buildIdempotencyScope(orgId, operation, key);
    this.idempotency.set(scope, body);
  }

  private throwError(code: string): never {
    const err = LEAVE_API_ERRORS[code];
    if (!err) {
      throw new BadRequestException(code);
    }
    switch (err.status) {
      case 404:
        throw new NotFoundException({ error: code, message: err.message });
      case 403:
        throw new ForbiddenException({ error: code, message: err.message });
      case 422:
        throw new UnprocessableEntityException({
          error: code,
          message: err.message,
        });
      default:
        throw new ConflictException({ error: code, message: err.message });
    }
  }
}

/** Re-export seed org id for quick imports in tests. */
export { SEED_IDS };
