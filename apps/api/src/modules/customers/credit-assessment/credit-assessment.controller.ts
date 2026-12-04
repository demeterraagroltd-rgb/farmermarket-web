import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../../common/guards/roles.guard";
import { Roles } from "../../../common/decorators/roles.decorator";
import { CurrentStaff, type AuthenticatedStaff } from "../../../common/decorators/current-staff.decorator";
import { CreditAssessmentService } from "./credit-assessment.service";

// The AI credit check on the Customer 360 page. Advisory: running it records a
// recommendation, it never changes the customer's credit limit.
@ApiTags("customers")
@ApiBearerAuth()
@Controller("admin/customers/:id/credit-assessments")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("super_admin", "admin", "credit")
export class CreditAssessmentController {
  constructor(private readonly assessments: CreditAssessmentService) {}

  @Get()
  list(@Param("id", new ParseUUIDPipe()) id: string) {
    return this.assessments.list(id);
  }

  @Post()
  run(@Param("id", new ParseUUIDPipe()) id: string, @CurrentStaff() staff: AuthenticatedStaff) {
    return this.assessments.run(staff.staffId, id);
  }
}
