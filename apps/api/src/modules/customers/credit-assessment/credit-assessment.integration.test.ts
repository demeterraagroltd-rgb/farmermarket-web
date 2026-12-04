import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { applicantProfiles, auditLogs, bankAccounts, bankTransactions, creditAssessments, staff, users, type Db } from "@farmermarket/db";
import { createTestDb, type TestDb } from "../../../test/test-db";
import { KycService } from "../../kyc/kyc.service";
import { MonoSyncService } from "../../mono-data/mono-sync.service";
import { WalletService } from "../../wallet/wallet.service";
import { OrdersService } from "../../orders/orders.service";
import { Customer360Service } from "../customer-360.service";
import { CustomerFinancialService } from "../customer-financial.service";
import { CreditAssessmentService } from "./credit-assessment.service";
import type { CreditAiClient } from "./deepseek.client";

// End to end on real SQL: stored Mono data → features → rules → (stubbed) AI →
// a persisted, audited assessment. The model is stubbed so the test is about
// our wiring and guard-rails, not about what DeepSeek happens to say.

const any = {} as never;
const NOW = new Date("2026-12-01T12:00:00Z");

class StubAi implements CreditAiClient {
  readonly model = "stub";
  calls: { system: string; user: string }[] = [];
  constructor(private readonly reply: () => string) {}
  async completeJson(system: string, user: string) {
    this.calls.push({ system, user });
    return this.reply();
  }
}

const aiAnswer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    recommendation: "approve",
    riskLevel: "low",
    confidence: 0.7,
    suggestedLimitKobo: 3_000_000,
    summary: "Regular government salary, no other lenders.",
    incomeAssessment: "Salary is regular.",
    strengths: ["Regular salary"],
    concerns: [],
    redFlags: [],
    questionsForApplicant: [],
    ...over,
  });

describe("Credit assessment (real Postgres)", () => {
  let t: TestDb;
  let db: Db;
  let c360: Customer360Service;
  let financial: CustomerFinancialService;
  let staffId: string;
  let customerId: string;

  beforeAll(async () => {
    t = await createTestDb();
    db = t.db;
    const kyc = new KycService(db, any, any, any, any, any, new MonoSyncService(db, any));
    c360 = new Customer360Service(db, kyc, new WalletService(db, any, any, any), new OrdersService(db, any, any, kyc, any));
    financial = new CustomerFinancialService(db);

    [{ id: staffId }] = await db
      .insert(staff)
      .values({ email: "credit@example.com", passwordHash: "x", fullName: "Chi Credit", role: "credit" })
      .returning({ id: staff.id });
    [{ id: customerId }] = await db.insert(users).values({ phone: "2348022222222", fullName: "Bola Adeyemi" }).returning({ id: users.id });
    await db.insert(applicantProfiles).values({
      userId: customerId,
      fullName: "Bola Adeyemi",
      phone: "2348022222222",
      employmentType: "Government",
      employer: "Lagos State Govt",
      jobTitle: "Teacher",
      netMonthlySalaryKobo: 20_000_000n,
      verificationStatus: "verified",
      bankAnalysis: {
        pulledAt: "2026-11-30T00:00:00Z",
        accountName: "BOLA ADEYEMI",
        institution: "GTBank",
        balanceKobo: 3_000_000,
        monthsAnalysed: 6,
        salaryDetected: true,
        estimatedMonthlyIncomeKobo: 20_000_000,
        incomeConfidence: "high",
        salaryRegularity: "regular",
        employerNameMatch: true,
        source: "statement",
      },
    });
    const [acct] = await db
      .insert(bankAccounts)
      .values({ userId: customerId, monoAccountId: "acc_bola", institution: "GTBank", accountName: "BOLA ADEYEMI", accountNumberLast4: "9876" })
      .returning();
    let i = 0;
    for (const m of ["06", "07", "08", "09", "10", "11"]) {
      const row = (direction: "credit" | "debit", amountKobo: bigint, narration: string, day: string) => ({
        userId: customerId,
        bankAccountId: acct.id,
        monoAccountId: "acc_bola",
        externalId: `tx${++i}`,
        direction,
        amountKobo,
        narration,
        occurredAt: new Date(`2026-${m}-${day}T09:00:00Z`),
        retrievedAt: new Date("2026-11-30T00:00:00Z"),
      });
      await db.insert(bankTransactions).values([
        row("credit", 20_000_000n, "NIP/LAGOS STATE GOVT SALARY 2234567890 BOLA ADEYEMI", "25"),
        row("debit", 15_000_000n, "POS PURCHASE SHOPRITE", "27"),
      ]);
    }
  });

  afterAll(async () => {
    await t.close();
  });

  it("stores the rules, the AI review and the combined recommendation, and audits it", async () => {
    const ai = new StubAi(() => aiAnswer());
    const svc = new CreditAssessmentService(db, c360, financial, ai);
    const out = await svc.run(staffId, customerId, NOW);

    // BVN/NIN were never checked, so the rules refer to a human — the AI can't override that.
    expect(out.policy).toMatchObject({ decision: "refer" });
    expect(out.final.decision).toBe("refer");
    // The AI's ₦30,000 is below the rules' figure, so it wins.
    expect(out.final.limitKobo).toBe(3_000_000);
    expect(out.ai.status).toBe("ok");
    expect(out.adjustments.join(" ")).toMatch(/lowered the limit/);

    // What reached the model: figures and labels, no name, phone or account digits.
    const sent = ai.calls[0].user;
    expect(sent).not.toMatch(/bola|adeyemi/i);
    expect(sent).not.toContain("2234567890");
    expect(sent).not.toContain("2348022222222");

    const [row] = await db.select().from(creditAssessments).where(eq(creditAssessments.id, out.id));
    expect(row.requestedByStaffId).toBe(staffId);
    expect(row.finalLimitKobo).toBe(3_000_000n);
    const audits = await db.select().from(auditLogs).where(eq(auditLogs.action, "customer.credit_assessed"));
    expect(audits).toHaveLength(1);

    const listed = await svc.list(customerId);
    expect(listed.aiEnabled).toBe(true);
    expect(listed.items[0].id).toBe(out.id);
  });

  it("still produces the rules' answer when the AI call fails", async () => {
    const svc = new CreditAssessmentService(db, c360, financial, new StubAi(() => "{ not json"));
    const out = await svc.run(staffId, customerId, NOW);
    expect(out.ai.status).toBe("failed");
    expect(out.ai.error).toBeTruthy();
    expect(out.final.decision).toBe(out.policy.decision);
  });

  it("runs on the rules alone with no AI key", async () => {
    const svc = new CreditAssessmentService(db, c360, financial, null);
    const out = await svc.run(staffId, customerId, NOW);
    expect(out.ai.status).toBe("disabled");
    expect(out.ai.model).toBeNull();
  });
});
