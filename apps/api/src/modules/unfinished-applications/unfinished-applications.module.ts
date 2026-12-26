import { SmsDeliveryService } from "./sms-delivery.service";
import { SmsPreviewController, SmsPreviewCronController } from "./sms-preview.controller";
import { SmsPreviewService } from "./sms-preview.service";
import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { UnfinishedApplicationsController } from "./unfinished-applications.controller";
import { UnfinishedApplicationsService } from "./unfinished-applications.service";

@Module({
  imports: [AuthModule], // JwtService for JwtAuthGuard
  controllers: [UnfinishedApplicationsController, SmsPreviewController, SmsPreviewCronController],
  providers: [UnfinishedApplicationsService, SmsPreviewService, SmsDeliveryService],
})
export class UnfinishedApplicationsModule {}
