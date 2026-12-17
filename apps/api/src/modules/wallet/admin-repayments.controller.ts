import { Body, Controller, Get, Param, ParseUUIDPipe, Post, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { CurrentStaff, type AuthenticatedStaff } from "../../common/decorators/current-staff.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { WalletService } from "./wallet.service";
import {
  AdminRecordRepaymentDto,
  AdminSettleCreditDto,
  adminRecordRepaymentSchema,
  adminSettleCreditSchema,
} from "./dto/admin-repayment.dto";

// Collections view (§12 "Collections" report / §11.4 repayments section) —
// every repayment schedule across all customers, aged, plus the ability to
// record a payment received off-platform: one installment (in full or in
// part), or the whole credit at once. Either way the installments stop being
// chased by the collections run.
@ApiTags("wallet")
@ApiBearerAuth()
@Controller("admin/repayments")
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles("super_admin", "admin", "credit")
export class AdminRepaymentsController {
  constructor(private readonly walletService: WalletService) {}

  @Get()
  listAll() {
    return this.walletService.listAllRepayments();
  }

  /** One installment paid — the full amount still owed, or part of it. */
  @Post(":id/record")
  record(
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodValidationPipe(adminRecordRepaymentSchema)) body: AdminRecordRepaymentDto,
    @CurrentStaff() staff: AuthenticatedStaff,
  ) {
    return this.walletService.recordRepayment(id, body.amountNaira, { staffId: staff.staffId, note: body.note });
  }

  /** The whole credit (every open installment on the order) paid off. */
  @Post("orders/:orderId/settle")
  settle(
    @Param("orderId", new ParseUUIDPipe()) orderId: string,
    @Body(new ZodValidationPipe(adminSettleCreditSchema)) body: AdminSettleCreditDto,
    @CurrentStaff() staff: AuthenticatedStaff,
  ) {
    return this.walletService.settleOrderByStaff(staff.staffId, orderId, body.note);
  }
}
