import { IsDateString, IsNumber, IsOptional, IsString, IsUUID, Min } from "class-validator";

export class ApplyLeaveDto {
  @IsUUID()
  leaveTypeId: string;

  @IsDateString()
  startDate: string;

  @IsDateString()
  endDate: string;

  @IsOptional()
  @IsString()
  reason?: string;
}

export class LeaveActionDto {
  @IsOptional()
  @IsString()
  comment?: string;
}

export class CreateLeaveTypeDto {
  @IsString()
  code: string;

  @IsString()
  name: string;

  @IsOptional()
  isPaid?: boolean;
}

export class CreateLeavePolicyDto {
  @IsUUID()
  leaveTypeId: string;

  @IsString()
  cycleType: string;

  @IsString()
  countryCode: string;

  @IsNumber()
  @Min(0)
  annualEntitlement: number;

  effectiveFrom: string;
  accrualRules?: Record<string, unknown>;
  carryForwardRules?: Record<string, unknown>;
  expiryRules?: Record<string, unknown>;
}

export class BalanceQueryDto {
  @IsOptional()
  @IsDateString()
  cycleStart?: string;

  @IsOptional()
  @IsUUID()
  leaveTypeId?: string;
}

export class HistoryQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  page?: number;

  @IsOptional()
  pageSize?: number;
}

export class ReconstructQueryDto {
  @IsDateString()
  asOf: string;

  @IsOptional()
  @IsDateString()
  cycleStart?: string;
}

export class ListRequestsQueryDto {
  @IsOptional()
  status?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  page?: number;

  @IsOptional()
  pageSize?: number;
}

export class PendingApprovalsQueryDto {
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @IsOptional()
  page?: number;

  @IsOptional()
  pageSize?: number;
}
