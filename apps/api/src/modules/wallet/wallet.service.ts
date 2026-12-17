import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { koboToNaira, nairaToKobo } from "@farmermarket/core";
import {
  auditLogs,
  creditProfiles,
  debitAttempts,
  orders,
  repaymentSchedules,
  repayments,
  bnplPlans,
  users,
  type Db,
} from "@farmermarket/db";
import { DB } from "../../db/db.module";
import { LedgerService } from "../ledger/ledger.service";
import { AuthService } from "../auth/auth.service";
import { EmailService } from "../notifications/email.service";
import { emails } from "../notifications/templates";
import type { PayRepaymentInput } from "./dto/pay-repayment.dto";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

export interface RepaymentReceipt {
  repaymentId: string;
  userId: string;
  amountKobo: bigint;
  installmentNumber: number;
  totalInstallments: number;
  fullyPaid: boolean;
}

@Injectable()
export class WalletService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly ledger: LedgerService,
    private readonly authService: AuthService,
    private readonly email: EmailService,
  ) {}

  // GET /v1/credit/profile — the first customer-facing read of the row
  // ApplicationsService.decide() already writes on approval (§14's next
  // piece, per WalletRepository's own TODO comment).
  async getCreditProfile(userId: string) {
    const [profile] = await this.db.select().from(creditProfiles).where(eq(creditProfiles.userId, userId)).limit(1);

    const totalLimitKobo = profile?.creditLimitKobo ?? 0n;
    const usedKobo = profile?.usedCreditKobo ?? 0n;

    const userOrders = await this.db.select({ id: orders.id }).from(orders).where(eq(orders.userId, userId));
    const userRepayments = await this.db
      .select({
        amountKobo: repayments.amountKobo,
        paidAt: repayments.paidAt,
        dueDate: repaymentSchedules.dueDate,
      })
      .from(repayments)
      .innerJoin(repaymentSchedules, eq(repayments.repaymentScheduleId, repaymentSchedules.id))
      .where(eq(repaymentSchedules.userId, userId));

    const onTime = userRepayments.filter((r) => r.paidAt <= r.dueDate).length;

    return {
      totalLimit: koboToNaira(totalLimitKobo),
      usedAmount: koboToNaira(usedKobo),
      availableAmount: koboToNaira(totalLimitKobo - usedKobo),
      // 300-850 scale (§8) — a profile awaiting its first scorecard run has
      // no score yet; the mid-point is a neutral placeholder, not a claim
      // about creditworthiness. The Dart `CreditInfo.creditScore` is
      // non-nullable, so returning null isn't an option here.
      creditScore: profile?.score ?? 575,
      tier: profile?.tier ?? "None",
      totalOrders: userOrders.length,
      onTimeRepayments: onTime,
      repaymentRate: userRepayments.length > 0 ? onTime / userRepayments.length : 1,
    };
  }

  // GET /v1/wallet/transactions — a display-only derivation from orders +
  // repayments, both already user-scoped. The plan's "transactions become
  // a view over the ledger" (§5.4) is the accounting-grade version of this;
  // this is the pragmatic scope for Phase 4's first pass — same facts,
  // simpler query, no join through ledger_entries' system accounts needed.
  async getTransactions(userId: string) {
    const userOrders = await this.db
      .select({ id: orders.id, totalKobo: orders.totalKobo, placedAt: orders.placedAt })
      .from(orders)
      .where(eq(orders.userId, userId));

    const userRepayments = await this.db
      .select({
        id: repayments.id,
        amountKobo: repayments.amountKobo,
        paidAt: repayments.paidAt,
        orderId: repaymentSchedules.orderId,
      })
      .from(repayments)
      .innerJoin(repaymentSchedules, eq(repayments.repaymentScheduleId, repaymentSchedules.id))
      .where(eq(repaymentSchedules.userId, userId));

    const purchaseTxns = userOrders.map((o) => ({
      id: `order-${o.id}`,
      type: "purchase" as const,
      amount: koboToNaira(o.totalKobo),
      description: "Order placed",
      referenceId: o.id,
      createdAt: o.placedAt,
      isCredit: false,
    }));

    const repaymentTxns = userRepayments.map((r) => ({
      id: `repayment-${r.id}`,
      type: "repayment" as const,
      amount: koboToNaira(r.amountKobo),
      description: "Repayment",
      referenceId: r.orderId,
      createdAt: r.paidAt,
      isCredit: true,
    }));

    return [...purchaseTxns, ...repaymentTxns].sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
    );
  }

  // GET /v1/wallet/repayments
  async getRepaymentSchedules(userId: string) {
    const rows = await this.db
      .select({
        id: repaymentSchedules.id,
        orderId: repaymentSchedules.orderId,
        amountKobo: repaymentSchedules.amountKobo,
        amountPaidKobo: repaymentSchedules.amountPaidKobo,
        dueDate: repaymentSchedules.dueDate,
        isPaid: repaymentSchedules.isPaid,
        installmentNumber: repaymentSchedules.installmentNumber,
        totalInstallments: repaymentSchedules.totalInstallments,
        bnplPlanName: bnplPlans.name,
      })
      .from(repaymentSchedules)
      .innerJoin(orders, eq(repaymentSchedules.orderId, orders.id))
      .innerJoin(bnplPlans, eq(orders.bnplPlanId, bnplPlans.id))
      .where(eq(repaymentSchedules.userId, userId))
      .orderBy(repaymentSchedules.dueDate);

    const now = new Date();
    return rows.map((r) => ({
      id: r.id,
      orderId: r.orderId,
      // "restaurantName" is a legacy field name from the app's original
      // food-delivery scaffold — Farmer Market is a single-seller catalog
      // today (plan §17 open item #11, undecided), so there's no per-order
      // merchant name to put here yet.
      restaurantName: "Farmer Market",
      amount: koboToNaira(r.amountKobo),
      amountPaid: koboToNaira(r.amountPaidKobo),
      dueDate: r.dueDate,
      isPaid: r.isPaid,
      isOverdue: !r.isPaid && r.dueDate < now,
      installmentNumber: r.installmentNumber,
      totalInstallments: r.totalInstallments,
      bnplPlanName: r.bnplPlanName,
    }));
  }

  // POST /v1/wallet/repayments/:id/pay
  //
  // No real payment rail is wired up (Paystack/Flutterwave are "anticipated
  // later", §9.3) — this records that a repayment happened and moves the
  // money in the ledger, the same "record what happened, wire the real rail
  // in later" pattern as the rest of Phase 4.
  async payRepayment(userId: string, scheduleId: string, input: PayRepaymentInput) {
    await this.authService.assertTxnPin(userId, input.txnPin);
    return this._recordRepayment(scheduleId, input.amountNaira, userId);
  }

  // Staff-initiated equivalent (dashboard collections) — same money movement,
  // any customer's schedule, no caller-scope check. With `by`, the payment is
  // attributed to that staff member in the audit log along with their note
  // (e.g. "Recova ref RCV-123, paid 12 Dec") — how a payment we never got a
  // webhook for is put on the books.
  async recordRepayment(scheduleId: string, amountNaira: number, by?: { staffId: string; note?: string }) {
    const amountKobo = nairaToKobo(amountNaira);
    const receipt = await this.db.transaction(async (tx) => {
      await this.assertNoDebitInFlight(tx, [scheduleId]);
      const receipt = await this.applyRepaymentTx(tx, scheduleId, amountKobo);
      if (by) {
        await tx.insert(auditLogs).values({
          actorStaffId: by.staffId,
          action: receipt.fullyPaid ? "repayment.marked_paid" : "repayment.recorded",
          targetType: "repayment_schedule",
          targetId: scheduleId,
          metadata: { amountKobo: amountKobo.toString(), note: by.note ?? null, repaymentId: receipt.repaymentId },
        });
      }
      return receipt;
    });
    await this.sendReceipt(receipt);
    return { success: true, fullyPaid: receipt.fullyPaid };
  }

  /**
   * Staff: the customer has paid off this whole credit — every installment
   * still open on the order is recorded as paid in full, in one transaction.
   * For when the money arrived somewhere our records can't see (a Recova
   * deduction whose webhook never came, a bank transfer, cash). Once settled,
   * the installments drop out of collections, so no more reminders or
   * overdue notices go out for them.
   */
  async settleOrderByStaff(staffId: string, orderId: string, note: string) {
    const result = await this.db.transaction(async (tx) => {
      const open = await tx
        .select({ id: repaymentSchedules.id, amountKobo: repaymentSchedules.amountKobo, amountPaidKobo: repaymentSchedules.amountPaidKobo })
        .from(repaymentSchedules)
        .where(and(eq(repaymentSchedules.orderId, orderId), eq(repaymentSchedules.isPaid, false)))
        .orderBy(asc(repaymentSchedules.installmentNumber))
        .for("update");
      if (open.length === 0) {
        throw new BadRequestException("Nothing is outstanding on this credit — it's already settled.");
      }
      await this.assertNoDebitInFlight(tx, open.map((o) => o.id));

      let totalKobo = 0n;
      let last: RepaymentReceipt | null = null;
      for (const o of open) {
        const owed = o.amountKobo - o.amountPaidKobo;
        if (owed <= 0n) continue;
        last = await this.applyRepaymentTx(tx, o.id, owed);
        totalKobo += owed;
      }
      await tx.insert(auditLogs).values({
        actorStaffId: staffId,
        action: "credit.settled_manually",
        targetType: "order",
        targetId: orderId,
        metadata: { note, installments: open.length, amountKobo: totalKobo.toString(), scheduleIds: open.map((o) => o.id) },
      });
      return { installments: open.length, totalKobo, last };
    });
    // One receipt for the settlement, not one per installment.
    if (result.last) await this.sendReceipt({ ...result.last, amountKobo: result.totalKobo });
    return { success: true, installmentsSettled: result.installments, amountNaira: koboToNaira(result.totalKobo) };
  }

  private async _recordRepayment(scheduleId: string, amountNaira: number, expectedUserId?: string) {
    const amountKobo = nairaToKobo(amountNaira);
    const receipt = await this.db.transaction(async (tx) => {
      await this.assertNoDebitInFlight(tx, [scheduleId]);
      return this.applyRepaymentTx(tx, scheduleId, amountKobo, expectedUserId);
    });
    await this.sendReceipt(receipt);
    return { success: true };
  }

  /**
   * A debit already on its way to the customer's bank will credit its
   * installment when it lands; paying it by hand meanwhile would collect twice.
   */
  private async assertNoDebitInFlight(tx: Tx, scheduleIds: string[]) {
    const inFlight = await tx
      .select({ id: debitAttempts.id })
      .from(debitAttempts)
      .where(and(inArray(debitAttempts.repaymentScheduleId, scheduleIds), inArray(debitAttempts.status, ["initiated", "processing"])))
      .limit(1);
    if (inFlight.length > 0) {
      throw new ConflictException("An automatic debit for this installment is in progress — please wait for it to complete.");
    }
  }

  /**
   * Records money received against one installment, inside the caller's
   * transaction: the repayment row, the schedule, the customer's used credit and
   * the ledger legs, all or nothing. The schedule row is locked for the duration,
   * so two payments arriving together (a manual one and an auto-debit, or a
   * webhook delivered twice) are applied one after the other against the true
   * balance — never both against the same stale one.
   *
   * Send the receipt with {@link sendReceipt} *after* the transaction commits.
   */
  async applyRepaymentTx(tx: Tx, scheduleId: string, amountKobo: bigint, expectedUserId?: string): Promise<RepaymentReceipt> {
    const [schedule] = await tx
      .select()
      .from(repaymentSchedules)
      .where(eq(repaymentSchedules.id, scheduleId))
      .limit(1)
      .for("update");
    if (!schedule || (expectedUserId && schedule.userId !== expectedUserId)) {
      throw new NotFoundException("Repayment schedule not found");
    }
    if (schedule.isPaid) throw new BadRequestException("This installment is already paid");
    const userId = schedule.userId;

    const newPaidKobo = schedule.amountPaidKobo + amountKobo;
    if (newPaidKobo > schedule.amountKobo) {
      throw new BadRequestException("Amount exceeds what's owed on this installment");
    }

    const [repayment] = await tx
      .insert(repayments)
      .values({ repaymentScheduleId: scheduleId, amountKobo })
      .returning();

    await tx
      .update(repaymentSchedules)
      .set({ amountPaidKobo: newPaidKobo, isPaid: newPaidKobo === schedule.amountKobo })
      .where(eq(repaymentSchedules.id, scheduleId));

    const [profile] = await tx.select().from(creditProfiles).where(eq(creditProfiles.userId, userId)).limit(1);
    const usedKobo = profile?.usedCreditKobo ?? 0n;
    // used_credit_kobo has a CHECK (>= 0) — a repayment can't push it
    // negative, but floor here too rather than letting the DB constraint
    // be the only thing standing between a bug and a 500.
    const newUsedKobo = usedKobo - amountKobo < 0n ? 0n : usedKobo - amountKobo;

    await tx
      .update(creditProfiles)
      .set({ usedCreditKobo: newUsedKobo, updatedAt: new Date() })
      .where(eq(creditProfiles.userId, userId));

    // A repayment reverses part of the receivable: cash comes in, the
    // amount owed goes down. Same two accounts as order placement,
    // opposite direction.
    await this.ledger.post(tx, repayment.id, [
      { accountName: "Cash", accountType: "asset", direction: "D", amountKobo, repaymentId: repayment.id },
      { accountName: "Loans Receivable", accountType: "asset", direction: "C", amountKobo, repaymentId: repayment.id },
    ]);

    return {
      repaymentId: repayment.id,
      userId,
      amountKobo,
      installmentNumber: schedule.installmentNumber,
      totalInstallments: schedule.totalInstallments,
      fullyPaid: newPaidKobo === schedule.amountKobo,
    };
  }

  /** Receipt email — fire-and-forget, never blocks or fails a repayment. */
  async sendReceipt(receipt: RepaymentReceipt): Promise<void> {
    const [buyer] = await this.db
      .select({ fullName: users.fullName, email: users.email })
      .from(users)
      .where(eq(users.id, receipt.userId))
      .limit(1);
    if (buyer?.email) {
      void this.email.send({
        to: buyer.email,
        ...emails.repaymentReceived(buyer.fullName ?? "there", {
          amount: koboToNaira(receipt.amountKobo).toLocaleString("en-NG", { style: "currency", currency: "NGN" }),
          installmentNumber: receipt.installmentNumber,
          totalInstallments: receipt.totalInstallments,
          fullyPaid: receipt.fullyPaid,
        }),
      });
    }
  }

  // ── Staff / dashboard: Order Review workspace ────────────────────────────

  /**
   * One customer's full credit position — profile + every repayment
   * schedule across every order they've placed, aged the same way
   * `listAllRepayments` ages the collections view. Backs the Order Review
   * workspace's "Existing Credit / Repayment History" section and its
   * `hasOverdueRepayments` readiness flag.
   */
  async getCreditPositionForStaff(userId: string) {
    const [profile] = await this.db.select().from(creditProfiles).where(eq(creditProfiles.userId, userId)).limit(1);
    const totalLimitKobo = profile?.creditLimitKobo ?? 0n;
    const usedKobo = profile?.usedCreditKobo ?? 0n;

    const rows = await this.db
      .select({
        id: repaymentSchedules.id,
        orderId: repaymentSchedules.orderId,
        amountKobo: repaymentSchedules.amountKobo,
        amountPaidKobo: repaymentSchedules.amountPaidKobo,
        dueDate: repaymentSchedules.dueDate,
        isPaid: repaymentSchedules.isPaid,
        installmentNumber: repaymentSchedules.installmentNumber,
        totalInstallments: repaymentSchedules.totalInstallments,
        bnplPlanName: bnplPlans.name,
      })
      .from(repaymentSchedules)
      .innerJoin(orders, eq(repaymentSchedules.orderId, orders.id))
      .innerJoin(bnplPlans, eq(orders.bnplPlanId, bnplPlans.id))
      .where(eq(repaymentSchedules.userId, userId))
      .orderBy(repaymentSchedules.dueDate);

    const now = new Date();
    let overdueCount = 0;
    let totalOverdueKobo = 0n;
    let totalOutstandingKobo = 0n;

    const schedules = rows.map((r) => {
      const dueKobo = r.amountKobo - r.amountPaidKobo;
      const daysPastDue = r.isPaid ? 0 : Math.max(0, Math.floor((now.getTime() - r.dueDate.getTime()) / 86_400_000));
      const isOverdue = !r.isPaid && r.dueDate < now;
      const bucket = r.isPaid
        ? "paid"
        : daysPastDue === 0
          ? "current"
          : daysPastDue <= 30
            ? "1-30"
            : daysPastDue <= 60
              ? "31-60"
              : "60+";

      if (isOverdue) {
        overdueCount += 1;
        totalOverdueKobo += dueKobo;
      }
      if (!r.isPaid) totalOutstandingKobo += dueKobo;

      return {
        id: r.id,
        orderId: r.orderId,
        amount: koboToNaira(r.amountKobo),
        amountPaid: koboToNaira(r.amountPaidKobo),
        amountDue: koboToNaira(dueKobo),
        dueDate: r.dueDate,
        isPaid: r.isPaid,
        isOverdue,
        daysPastDue,
        bucket,
        installmentNumber: r.installmentNumber,
        totalInstallments: r.totalInstallments,
        bnplPlanName: r.bnplPlanName,
      };
    });

    return {
      profile: {
        totalLimit: koboToNaira(totalLimitKobo),
        usedAmount: koboToNaira(usedKobo),
        availableAmount: koboToNaira(totalLimitKobo - usedKobo),
        tier: profile?.tier ?? "None",
        score: profile?.score ?? null,
        isVerified: profile?.isVerified ?? false,
      },
      schedules,
      overdueCount,
      totalOverdue: koboToNaira(totalOverdueKobo),
      totalOutstanding: koboToNaira(totalOutstandingKobo),
    };
  }

  // ── Staff / dashboard: collections ───────────────────────────────────────

  async listAllRepayments() {
    const rows = await this.db
      .select({
        id: repaymentSchedules.id,
        orderId: repaymentSchedules.orderId,
        userId: repaymentSchedules.userId,
        buyerName: users.fullName,
        buyerPhone: users.phone,
        amountKobo: repaymentSchedules.amountKobo,
        amountPaidKobo: repaymentSchedules.amountPaidKobo,
        dueDate: repaymentSchedules.dueDate,
        isPaid: repaymentSchedules.isPaid,
        installmentNumber: repaymentSchedules.installmentNumber,
        totalInstallments: repaymentSchedules.totalInstallments,
        bnplPlanName: bnplPlans.name,
      })
      .from(repaymentSchedules)
      .innerJoin(orders, eq(repaymentSchedules.orderId, orders.id))
      .innerJoin(bnplPlans, eq(orders.bnplPlanId, bnplPlans.id))
      .leftJoin(users, eq(repaymentSchedules.userId, users.id))
      .orderBy(repaymentSchedules.dueDate);

    const now = new Date();
    return rows.map((r) => {
      const daysPastDue = r.isPaid ? 0 : Math.max(0, Math.floor((now.getTime() - r.dueDate.getTime()) / 86_400_000));
      const bucket = r.isPaid
        ? "paid"
        : daysPastDue === 0
          ? "current"
          : daysPastDue <= 30
            ? "1-30"
            : daysPastDue <= 60
              ? "31-60"
              : "60+";
      return {
        id: r.id,
        orderId: r.orderId,
        buyerName: r.buyerName ?? null,
        buyerPhone: r.buyerPhone ?? null,
        amount: koboToNaira(r.amountKobo),
        amountPaid: koboToNaira(r.amountPaidKobo),
        amountDue: koboToNaira(r.amountKobo - r.amountPaidKobo),
        dueDate: r.dueDate,
        isPaid: r.isPaid,
        isOverdue: !r.isPaid && r.dueDate < now,
        daysPastDue,
        bucket,
        installmentNumber: r.installmentNumber,
        totalInstallments: r.totalInstallments,
        bnplPlanName: r.bnplPlanName,
      };
    });
  }
}
