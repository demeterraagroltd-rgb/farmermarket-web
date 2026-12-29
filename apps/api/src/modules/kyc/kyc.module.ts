import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { MonoModule } from "../integrations/mono/mono.module";
import { LookupModule } from "../integrations/mono-lookup/lookup.module";
import { MonoDataModule } from "../mono-data/mono-data.module";
import { DirectDebitModule } from "../direct-debit/direct-debit.module";
import { KycService } from "./kyc.service";
import { CustomerRegisterController, KycController } from "./kyc.controller";
import { AdminKycController } from "./admin-kyc.controller";
import { AppraisalReportsController } from "./appraisal-reports.controller";
import { AppraisalReportsService } from "./appraisal-reports.service";
import { MonoWebhookController } from "./mono-webhook.controller";

@Module({
  // guards + JWT signing; Mono Connect for banking, Mono Lookup for identity
  imports: [AuthModule, MonoModule, LookupModule, MonoDataModule, DirectDebitModule],
  controllers: [
    CustomerRegisterController,
    KycController,
    AdminKycController,
    AppraisalReportsController,
    MonoWebhookController,
  ],
  providers: [KycService, AppraisalReportsService],
  exports: [KycService], // OrdersService uses assertVerified / getVerificationStatus
})
export class KycModule {}
