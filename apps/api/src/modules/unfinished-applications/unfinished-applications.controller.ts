import { Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { CurrentStaff, type AuthenticatedStaff } from "../../common/decorators/current-staff.decorator";
import { UnfinishedApplicationsService } from "./unfinished-applications.service";

@ApiTags("unfinished-applications")
@ApiBearerAuth()
@Controller("admin/unfinished-applications")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("super_admin", "admin")
export class UnfinishedApplicationsController {
  constructor(private readonly unfinished: UnfinishedApplicationsService) {}

  @Get()
  list() {
    return this.unfinished.list();
  }

  @Get("results")
  results() {
    return this.unfinished.results();
  }

  @Get("first-order")
  firstOrder() {
    return this.unfinished.list(undefined, true);
  }

  @Post(":userId/first-order")
  firstOrderHelp(@CurrentStaff() staff: AuthenticatedStaff, @Param("userId", ParseUUIDPipe) userId: string) {
    return this.unfinished.sendEmail(userId, staff.staffId, true);
  }

  @Post(":userId/email")
  email(@CurrentStaff() staff: AuthenticatedStaff, @Param("userId", ParseUUIDPipe) userId: string) {
    return this.unfinished.sendEmail(userId, staff.staffId);
  }

  @Post(":userId/do-not-email")
  doNotEmail(@CurrentStaff() staff: AuthenticatedStaff, @Param("userId", ParseUUIDPipe) userId: string) {
    return this.unfinished.markDoNotEmail(userId, staff.staffId);
  }
}
