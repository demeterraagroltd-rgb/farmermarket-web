import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { BadRequestException, ConflictException } from "@nestjs/common";
import {
  auditLogs,
  bnplPlans,
  creditProfiles,
  debitAttempts,
  debitMandates,
  orders,
  repaymentSchedules,
  repayments,
  staff,
  users,
  type Db,
} from "@farmermarket/db";
import { createTestDb, type TestDb } from "../../test/test-db";
import { EmailService } from "../notifications/email.service";
import { LedgerService } from "../ledger/ledger.service";
import { FakeSmsSender } from "../integrations/sms/fake.sms";
import { CollectionsService } from "../collections/collections.service";
import { WalletService } from "./wallet.service";

// Staff putting a payment on the books by hand — the fallback for when a
// Recova (or any) payment confirmation never reached us. Real SQL, so the
// money movement, the credit release and the audit trail are all proven.

const DAY = 86_400_000;

describe("Staff marking repayments paid (real Postgres)", () => {
  let t: TestDb;
  let db: Db;
  let wallet: WalletService;
  let staffId: string;
  let planId: string;
  let n = 0;

  /** A customer with an order whose installments fell due yesterday onwards. */
  const seed = async (installments: number[] = [5_000_000, 5_000_000, 5_000_000]) => {
    n += 1;
    const [u] = await db
      .insert(users)
      .values({ phone: `23481${String(n).padStart(8, "0")}`, fullName: "Ada Okonkwo", email: `ada-admin${n}@example.com` })
      .returning();
    const owed = BigInt(installments.reduce((a, b) => a + b, 0));
    await db.insert(creditProfiles).values({ userId: u.id, creditLimitKobo: 50_000_000n, usedCreditKobo: owed, tier: "Gold", isVerified: true });
    const [o] = await db
      .insert(orders)
      .values({ userId: u.id, status: "confirmed", subtotalKobo: owed, totalKobo: owed, bnplPlanId: planId, pickupCenterName: "Hub", pickupCenterAddress: "x" })
      .returning();
    const rows = await db
      .insert(repaymentSchedules)
      .values(
        installments.map((a, i) => ({
          orderId: o.id,
          userId: u.id,
          installmentNumber: i + 1,
          totalInstallments: installments.length,
          amountKobo: BigInt(a),
          dueDate: new Date(Date.now() - DAY + i * 30 * DAY),
        })),
      )
      .returning();
    return { userId: u.id, orderId: o.id, scheduleIds: rows.map((r) => r.id) };
  };

  const scheduleOf = async (id: string) => (await db.select().from(repaymentSchedules).where(eq(repaymentSchedules.id, id)))[0];
  const usedCredit = async (userId: string) =>
    (await db.select().from(creditProfiles).where(eq(creditProfiles.userId, userId)))[0].usedCreditKobo;

  beforeAll(async () => {
    t = await createTestDb();
    db = t.db;
    [{ id: staffId }] = await db
      .insert(staff)
      .values({ email: "credit@example.com", passwordHash: "x", fullName: "Chidi Credit", role: "credit" })
      .returning({ id: staff.id });
    [{ id: planId }] = await db.insert(bnplPlans).values({ name: "Pay Over 3 Months", durationMonths: 3 }).returning({ id: bnplPlans.id });
    wallet = new WalletService(db, new LedgerService(), {} as never, new EmailService());
  }, 90_000);
  afterAll(async () => {
    await t.close();
  });

  describe("one installment", () => {
    it("marks it paid with no transaction PIN, releases the credit and records who did it and why", async () => {
      const { userId, scheduleIds } = await seed();
      const res = await wallet.recordRepayment(scheduleIds[0], 50_000, { staffId, note: "Recova ref RCV-881" });

      expect(res).toEqual({ success: true, fullyPaid: true });
      expect((await scheduleOf(scheduleIds[0])).isPaid).toBe(true);
      expect(await usedCredit(userId)).toBe(10_000_000n);
      const [log] = await db.select().from(auditLogs).where(eq(auditLogs.targetId, scheduleIds[0]));
      expect(log).toMatchObject({ actorStaffId: staffId, action: "repayment.marked_paid", targetType: "repayment_schedule" });
      expect(log.metadata).toMatchObject({ note: "Recova ref RCV-881", amountKobo: "5000000" });
    });

    it("can record part of an installment, which stays open for the rest", async () => {
      const { scheduleIds } = await seed();
      const res = await wallet.recordRepayment(scheduleIds[0], 20_000, { staffId, note: "bank transfer" });
      expect(res.fullyPaid).toBe(false);
      const s = await scheduleOf(scheduleIds[0]);
      expect(s).toMatchObject({ isPaid: false, amountPaidKobo: 2_000_000n });
      const [log] = await db.select().from(auditLogs).where(eq(auditLogs.targetId, scheduleIds[0]));
      expect(log.action).toBe("repayment.recorded");
    });

    it("refuses an installment that is already paid", async () => {
      const { scheduleIds } = await seed();
      await wallet.recordRepayment(scheduleIds[0], 50_000, { staffId, note: "cash" });
      await expect(wallet.recordRepayment(scheduleIds[0], 50_000, { staffId, note: "cash again" })).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe("the whole credit", () => {
    it("settles every open installment at once and writes one audit entry", async () => {
      const { userId, orderId, scheduleIds } = await seed();
      await wallet.recordRepayment(scheduleIds[0], 20_000, { staffId, note: "part" }); // 30,000 still owed on #1

      const res = await wallet.settleOrderByStaff(staffId, orderId, "Recova confirmed full deduction, ref RCV-900");

      expect(res).toEqual({ success: true, installmentsSettled: 3, amountNaira: 130_000 });
      for (const id of scheduleIds) expect((await scheduleOf(id)).isPaid).toBe(true);
      expect(await usedCredit(userId)).toBe(0n);
      const logs = await db.select().from(auditLogs).where(eq(auditLogs.targetId, orderId));
      expect(logs).toHaveLength(1);
      expect(logs[0]).toMatchObject({ action: "credit.settled_manually", targetType: "order", actorStaffId: staffId });
    });

    it("says so when there is nothing left to settle", async () => {
      const { orderId } = await seed([5_000_000]);
      await wallet.settleOrderByStaff(staffId, orderId, "paid");
      await expect(wallet.settleOrderByStaff(staffId, orderId, "paid twice")).rejects.toBeInstanceOf(BadRequestException);
    });

    it("waits while an automatic debit is on its way, and changes nothing", async () => {
      const { userId, orderId, scheduleIds } = await seed();
      const [m] = await db
        .insert(debitMandates)
        .values({
          userId,
          monoCustomerId: "cus_x",
          monoMandateId: `mmd_admin_${n}`,
          reference: `fm-mdt-admin-${n}`,
          status: "active",
          amountKobo: 30_000_000n,
          startDate: new Date(),
          endDate: new Date(Date.now() + 365 * DAY),
        })
        .returning();
      await db.insert(debitAttempts).values({
        mandateId: m.id,
        repaymentScheduleId: scheduleIds[1],
        userId,
        reference: `fm-dbt-admin-${n}`,
        amountKobo: 5_000_000n,
        attemptNumber: 1,
        status: "processing",
      });

      await expect(wallet.settleOrderByStaff(staffId, orderId, "paid")).rejects.toBeInstanceOf(ConflictException);
      for (const id of scheduleIds) expect((await scheduleOf(id)).isPaid).toBe(false);
      expect(await db.select().from(repayments).where(eq(repayments.repaymentScheduleId, scheduleIds[0]))).toHaveLength(0);
    });
  });

  it("once settled, the collections run no longer chases the customer", async () => {
    const { orderId, scheduleIds } = await seed([5_000_000]); // due yesterday → an overdue notice today
    const collections = new CollectionsService(db, new EmailService(), new FakeSmsSender());

    const before = await collections.run({ dryRun: true, now: new Date() });
    expect(before.notices.map((x) => x.scheduleId)).toContain(scheduleIds[0]);

    await wallet.settleOrderByStaff(staffId, orderId, "Recova ref RCV-1");
    const after = await collections.run({ dryRun: true, now: new Date() });
    expect(after.notices.map((x) => x.scheduleId)).not.toContain(scheduleIds[0]);
  });
});
