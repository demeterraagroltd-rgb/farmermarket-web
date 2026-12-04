import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { KycModule } from "../kyc/kyc.module";
import { OrdersModule } from "../orders/orders.module";
import { WalletModule } from "../wallet/wallet.module";
import { CustomersController } from "./customers.controller";
import { CustomersService } from "./customers.service";
import { Customer360Service } from "./customer-360.service";
import { CustomerFinancialService } from "./customer-financial.service";
import { CustomerTestDeletionService } from "./customer-test-deletion.service";
import { CreditAssessmentController } from "./credit-assessment/credit-assessment.controller";
import { CreditAssessmentService } from "./credit-assessment/credit-assessment.service";
import { CREDIT_AI_CLIENT, creditAiClientFromEnv } from "./credit-assessment/deepseek.client";

@Module({
  // The 360 page composes existing services rather than re-querying their
  // tables: KYC/identity/bank, credit + repayments, and orders.
  imports: [AuthModule, KycModule, WalletModule, OrdersModule],
  controllers: [CustomersController, CreditAssessmentController],
  providers: [
    CustomersService,
    Customer360Service,
    CustomerFinancialService,
    CustomerTestDeletionService,
    CreditAssessmentService,
    // DeepSeek when DEEPSEEK_API_KEY is set; otherwise null and assessments run on the rules alone.
    { provide: CREDIT_AI_CLIENT, useFactory: creditAiClientFromEnv },
  ],
})
export class CustomersModule {}
