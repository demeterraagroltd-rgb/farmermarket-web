import { SmsDeliveryService } from "./sms-delivery.service";
import { Body, Param, Controller, Get, Post, UseGuards } from "@nestjs/common";
import { CurrentStaff, type AuthenticatedStaff } from "../../common/decorators/current-staff.decorator";
import { nextPreview } from "./sms-preview";
import { Roles } from "../../common/decorators/roles.decorator";
import { CronSecretGuard } from "../../common/guards/cron-secret.guard";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { SmsPreviewService } from "./sms-preview.service";

@Controller("admin/sms-preview")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("super_admin", "admin")
export class SmsPreviewController {
  constructor(private readonly preview: SmsPreviewService, private readonly delivery: SmsDeliveryService) {}
  @Get("deliveries")
  deliveries() { return this.delivery.report(); }
  @Post("deliveries/refresh")
  refresh() { return this.delivery.report(true); }
  @Post("deliveries/cancel")
  cancel() { return this.delivery.cancel(); }

  @Get()
  review() { return this.preview.run(false, nextPreview(new Date())); }

  @Post("drafts/:key")
  save(@CurrentStaff() staff: AuthenticatedStaff, @Param("key") key: string, @Body("body") body: unknown) {
    return this.preview.saveDraft(staff.staffId, key, body);
  }
}

@Controller("sms-preview")
export class SmsPreviewCronController {
  constructor(private readonly preview: SmsPreviewService, private readonly delivery: SmsDeliveryService) {}
  @Get("readiness")
  @UseGuards(CronSecretGuard)
  readiness() { return this.delivery.readiness(); }
  @Post("cron")
  @UseGuards(CronSecretGuard)
  async simulate() {
    const { month, projected, rows, overBudget } = await this.preview.run(true);
    return { mode: "preview", month, projected, simulated: rows.length, overBudget };
  }
}
