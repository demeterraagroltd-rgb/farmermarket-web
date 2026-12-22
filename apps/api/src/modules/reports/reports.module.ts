import { PurchaseReporter } from "./purchase-reporter";
import { ChannelsController } from "./channels.controller";
import { CampaignController } from "./campaign.controller";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { ReportsController } from "./reports.controller";
import { ReportsService } from "./reports.service";

@Module({
  imports: [AuthModule], // JwtService for JwtAuthGuard
  controllers: [ReportsController, CampaignController, ChannelsController],
  providers: [ReportsService, PurchaseReporter],
})
export class ReportsModule {}
