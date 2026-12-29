import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { CurrentStaff, type AuthenticatedStaff } from "../../common/decorators/current-staff.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { AppraisalReportsService, createAppraisalReportSchema, type CreateAppraisalReportInput } from "./appraisal-reports.service";

@ApiTags("kyc")
@ApiBearerAuth()
@Controller("admin/kyc/:userId/appraisal-reports")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("super_admin", "admin", "credit")
export class AppraisalReportsController {
  constructor(private readonly reports: AppraisalReportsService) {}

  @Get()
  list(@Param("userId", new ParseUUIDPipe()) userId: string) {
    return this.reports.list(userId);
  }

  @Post()
  create(
    @CurrentStaff() staff: AuthenticatedStaff,
    @Param("userId", new ParseUUIDPipe()) userId: string,
    @Body(new ZodValidationPipe(createAppraisalReportSchema)) body: CreateAppraisalReportInput,
  ) {
    return this.reports.create(staff.staffId, userId, body);
  }
}
