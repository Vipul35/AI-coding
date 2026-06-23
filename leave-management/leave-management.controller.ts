import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
} from "@nestjs/common";
import { ApiHeader, ApiResponse, ApiTags } from "@nestjs/swagger";
import {
  IDEMPOTENCY_HEADER,
  LEAVE_MANAGEMENT_API_TAG,
  LeaveManagementApiPath,
} from "./leave-management.constants";
import { LeaveManagementService } from "./leave-management.service";
import {
  ApplyLeaveDto,
  BalanceQueryDto,
  CreateLeavePolicyDto,
  CreateLeaveTypeDto,
  HistoryQueryDto,
  LeaveActionDto,
  ListRequestsQueryDto,
  PendingApprovalsQueryDto,
  ReconstructQueryDto,
} from "./dto/leave-management.dto";

@ApiTags(LEAVE_MANAGEMENT_API_TAG)
@Controller(LeaveManagementApiPath.BASE)
export class LeaveManagementController {
  constructor(private readonly leaveService: LeaveManagementService) {}

  // ─── Balances ───────────────────────────────────────────────────────────────

  @Get(LeaveManagementApiPath.LEAVE_BALANCES)
  @ApiResponse({ status: 200, description: "Current leave balances per type" })
  @ApiResponse({ status: 404, description: "EMPLOYEE_NOT_FOUND" })
  getBalances(
    @Param("orgId") orgId: string,
    @Param("employeeId") employeeId: string,
    @Query() query: BalanceQueryDto,
  ) {
    return this.leaveService.getBalances(
      orgId,
      employeeId,
      query.leaveTypeId,
    );
  }

  @Get(LeaveManagementApiPath.LEAVE_BALANCE_HISTORY)
  @ApiResponse({ status: 200, description: "Paginated ledger history" })
  @ApiResponse({ status: 404, description: "ACCOUNT_NOT_FOUND" })
  getBalanceHistory(
    @Param("orgId") orgId: string,
    @Param("employeeId") employeeId: string,
    @Param("leaveTypeId") leaveTypeId: string,
    @Query() query: HistoryQueryDto,
  ) {
    return this.leaveService.getBalanceHistory(
      orgId,
      employeeId,
      leaveTypeId,
      query.page ?? 1,
      query.pageSize ?? 50,
    );
  }

  @Get(LeaveManagementApiPath.LEAVE_BALANCE_RECONSTRUCT)
  @ApiResponse({
    status: 200,
    description: "Balance reconstructed from ledger at asOf timestamp",
  })
  @ApiResponse({ status: 400, description: "INVALID_AS_OF" })
  @ApiResponse({ status: 404, description: "ACCOUNT_NOT_FOUND" })
  reconstructBalance(
    @Param("orgId") orgId: string,
    @Param("employeeId") employeeId: string,
    @Param("leaveTypeId") leaveTypeId: string,
    @Query() query: ReconstructQueryDto,
  ) {
    return this.leaveService.reconstructBalance(
      orgId,
      employeeId,
      leaveTypeId,
      query.asOf,
    );
  }

  // ─── Employee leave requests ─────────────────────────────────────────────────

  @Post(LeaveManagementApiPath.APPLY_LEAVE)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true })
  @ApiResponse({ status: 201, description: "Leave applied; balance reserved" })
  @ApiResponse({ status: 400, description: "INVALID_DATE_RANGE" })
  @ApiResponse({ status: 409, description: "INSUFFICIENT_BALANCE | DUPLICATE_REQUEST" })
  @ApiResponse({ status: 422, description: "OVERLAPPING_LEAVE" })
  applyLeave(
    @Param("orgId") orgId: string,
    @Param("employeeId") employeeId: string,
    @Body() dto: ApplyLeaveDto,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey: string,
  ) {
    return this.leaveService.applyLeave(
      orgId,
      employeeId,
      dto,
      idempotencyKey,
    );
  }

  @Get(LeaveManagementApiPath.MY_LEAVE_REQUESTS)
  @ApiResponse({ status: 200, description: "Paginated leave request history" })
  listMyRequests(
    @Param("orgId") orgId: string,
    @Param("employeeId") employeeId: string,
    @Query() query: ListRequestsQueryDto,
  ) {
    return this.leaveService.listLeaveRequests(
      orgId,
      employeeId,
      query.status,
      query.page ?? 1,
      query.pageSize ?? 20,
    );
  }

  @Get(LeaveManagementApiPath.LEAVE_REQUEST)
  @ApiResponse({ status: 200, description: "Leave request detail" })
  @ApiResponse({ status: 404, description: "REQUEST_NOT_FOUND" })
  getLeaveRequest(
    @Param("orgId") orgId: string,
    @Param("requestId") requestId: string,
  ) {
    return this.leaveService.getLeaveRequest(orgId, requestId);
  }

  @Post(LeaveManagementApiPath.CANCEL_LEAVE)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true })
  @ApiResponse({ status: 200, description: "Cancelled; reservation released" })
  @ApiResponse({ status: 403, description: "FORBIDDEN" })
  @ApiResponse({ status: 409, description: "INVALID_STATE_TRANSITION" })
  cancelLeave(
    @Param("orgId") orgId: string,
    @Param("requestId") requestId: string,
    @Body() dto: LeaveActionDto,
    @Headers("x-actor-id") actorId: string,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey: string,
  ) {
    return this.leaveService.cancelLeave(
      orgId,
      requestId,
      actorId,
      dto,
      idempotencyKey,
    );
  }

  // ─── Manager approvals ─────────────────────────────────────────────────────────

  @Get(LeaveManagementApiPath.PENDING_APPROVALS)
  @ApiResponse({ status: 200, description: "Pending leave requests for manager" })
  listPendingApprovals(
    @Param("orgId") orgId: string,
    @Param("managerId") managerId: string,
    @Query() query: PendingApprovalsQueryDto,
  ) {
    return this.leaveService.listPendingApprovals(
      orgId,
      managerId,
      query.page ?? 1,
      query.pageSize ?? 20,
    );
  }

  @Post(LeaveManagementApiPath.APPROVE_LEAVE)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true })
  @ApiResponse({ status: 200, description: "Approved; reserved → used" })
  @ApiResponse({ status: 403, description: "NOT_APPROVER" })
  @ApiResponse({ status: 409, description: "INVALID_STATE_TRANSITION" })
  approveLeave(
    @Param("orgId") orgId: string,
    @Param("requestId") requestId: string,
    @Body() dto: LeaveActionDto,
    @Headers("x-actor-id") managerId: string,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey: string,
  ) {
    return this.leaveService.approveLeave(
      orgId,
      requestId,
      managerId,
      dto,
      idempotencyKey,
    );
  }

  @Post(LeaveManagementApiPath.REJECT_LEAVE)
  @ApiHeader({ name: IDEMPOTENCY_HEADER, required: true })
  @ApiResponse({ status: 200, description: "Rejected; reservation released" })
  @ApiResponse({ status: 403, description: "NOT_APPROVER" })
  @ApiResponse({ status: 409, description: "INVALID_STATE_TRANSITION" })
  rejectLeave(
    @Param("orgId") orgId: string,
    @Param("requestId") requestId: string,
    @Body() dto: LeaveActionDto,
    @Headers("x-actor-id") managerId: string,
    @Headers(IDEMPOTENCY_HEADER) idempotencyKey: string,
  ) {
    return this.leaveService.rejectLeave(
      orgId,
      requestId,
      managerId,
      dto,
      idempotencyKey,
    );
  }

  // ─── Admin ───────────────────────────────────────────────────────────────────

  @Get(LeaveManagementApiPath.TEST_FIXTURE)
  @ApiResponse({
    status: 200,
    description: "Hardcoded in-memory test IDs and sample request bodies",
  })
  getTestFixture(@Param("orgId") orgId: string) {
    return this.leaveService.getTestFixture();
  }

  @Post(`${LeaveManagementApiPath.TEST_FIXTURE}/reset`)
  @ApiResponse({ status: 200, description: "Reset in-memory store to seed data" })
  resetTestFixture() {
    return this.leaveService.resetToSeed();
  }

  @Get(LeaveManagementApiPath.LIST_LEAVE_TYPES)
  @ApiResponse({ status: 200, description: "Configured leave types (in-memory)" })
  listLeaveTypes(@Param("orgId") orgId: string) {
    return this.leaveService.getLeaveTypes(orgId);
  }

  @Post(LeaveManagementApiPath.CREATE_LEAVE_TYPE)
  @ApiResponse({ status: 201, description: "Leave type created" })
  @ApiResponse({ status: 409, description: "LEAVE_TYPE_EXISTS" })
  createLeaveType(
    @Param("orgId") orgId: string,
    @Body() dto: CreateLeaveTypeDto,
  ) {
    return this.leaveService.createLeaveType(orgId, dto);
  }

  @Post(LeaveManagementApiPath.CREATE_LEAVE_POLICY)
  @ApiResponse({ status: 201, description: "Policy version created" })
  createLeavePolicy(
    @Param("orgId") orgId: string,
    @Body() dto: CreateLeavePolicyDto,
  ) {
    return this.leaveService.createLeavePolicy(orgId, dto);
  }
}
