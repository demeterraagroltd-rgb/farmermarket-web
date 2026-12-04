import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { desc, eq } from "drizzle-orm";
import { auditLogs, creditAssessments, financialSummaries, type Db } from "@farmermarket/db";
import { DB } from "../../../db/db.module";
import { Customer360Service } from "../customer-360.service";
import { CustomerFinancialService } from "../customer-financial.service";
import { buildFeatures, type CreditFeatures, type FeatureInputs } from "./assessment-features";
import { evaluatePolicy, type PolicyResult } from "./assessment-policy";
import { AI_PROMPT_VERSION, buildUserPrompt, combine, parseAiReview, SYSTEM_PROMPT, type AiReview } from "./ai-review";
import { CREDIT_AI_CLIENT, type CreditAiClient } from "./deepseek.client";

const WINDOW_MONTHS = 6;
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

type Row = typeof creditAssessments.$inferSelect;

/**
 * Runs a credit assessment for one customer: gathers everything already stored
 * about them, applies the rules, asks the AI for a second opinion, and records
 * the lot. Advisory — it never changes a credit limit.
 *
 * Like the Customer 360 read, it never calls Mono: it works from the last
 * stored sync. Refresh the bank data first if it is stale (the result says so).
 */
@Injectable()
export class CreditAssessmentService {
  private readonly log = new Logger("CreditAssessment");

  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly customer360: Customer360Service,
    private readonly financial: CustomerFinancialService,
    @Optional() @Inject(CREDIT_AI_CLIENT) private readonly ai: CreditAiClient | null,
  ) {}

  aiEnabled() {
    return !!this.ai;
  }

  async run(staffId: string, customerId: string, now: Date = new Date()) {
    const detail = await this.customer360.getDetail(staffId, customerId);
    const [spending, income, employer, [summary]] = await Promise.all([
      this.financial.spendingAnalysis(customerId, { months: WINDOW_MONTHS }, now),
      this.financial.incomeSources(customerId, { months: WINDOW_MONTHS }, now),
      this.financial.employerCheck(customerId, now),
      this.db
        .select({ id: financialSummaries.id })
        .from(financialSummaries)
        .where(eq(financialSummaries.userId, customerId))
        .orderBy(desc(financialSummaries.version))
        .limit(1),
    ]);

    const d = detail.declared;
    const inputs: FeatureInputs = {
      now,
      customerName: detail.customer.fullName,
      declared: d
        ? {
            employmentType: d.employmentType,
            employer: d.employer,
            jobTitle: d.jobTitle,
            monthlyIncomeKobo: d.declaredMonthlyIncomeKobo,
            salaryDay: num(d.salaryDay),
            yearsEmployed: d.yearsEmployed == null ? null : String(d.yearsEmployed),
            dependantsCount: num(d.dependantsCount),
            maritalStatus: d.maritalStatus,
            requestedLimitKobo: d.requestedLimitKobo,
            state: d.state,
          }
        : null,
      identity: { bvn: detail.identity.bvn.state, nin: detail.identity.nin.state, kycStatus: detail.summary.kycStatus },
      employer: employer.employer
        ? {
            nameSuspicious: employer.nameCheck?.suspicious ?? null,
            nameReasons: employer.nameCheck?.reasons ?? [],
            paymentMatched: employer.payment?.matched ?? null,
            sharedWithCount: employer.sharedWith?.count ?? null,
          }
        : null,
      bank: {
        connectedAccounts: detail.bank.accounts.filter((a) => a.status === "connected").length,
        transactionCount: detail.bank.transactions.count,
        earliest: detail.bank.transactions.earliest,
        latest: detail.bank.transactions.latest,
      },
      analysis: detail.financial.analysis,
      incomeSources: income.sources,
      spending: {
        months: spending.months,
        transactionsAnalysed: spending.transactionsAnalysed,
        cashFlow: spending.cashFlow,
        loanRepayment: spending.loanRepayment,
        loanReceived: spending.loanReceived,
        gambling: spending.gambling,
        recurring: spending.recurringExpenses.items,
        unusualCount: spending.unusualTransactions.length,
      },
      history: {
        ordersCount: detail.orders.length,
        schedules: detail.repayments.schedules,
        currentLimitKobo: Math.round(detail.credit.totalLimit * 100),
        usedKobo: Math.round(detail.credit.usedAmount * 100),
      },
    };

    const features = buildFeatures(inputs);
    const policy = evaluatePolicy(features);

    let aiStatus: "ok" | "disabled" | "failed" = "disabled";
    let aiReview: AiReview | null = null;
    let aiError: string | null = null;
    let aiLatencyMs: number | null = null;
    if (this.ai) {
      const started = Date.now();
      try {
        aiReview = parseAiReview(await this.ai.completeJson(SYSTEM_PROMPT, buildUserPrompt(features, policy)));
        aiStatus = "ok";
      } catch (e) {
        // The rules still stand on their own — an AI outage must never block a decision.
        aiStatus = "failed";
        aiError = (e instanceof Error ? e.message : String(e)).slice(0, 300);
        this.log.warn(`AI review failed for ${customerId}: ${aiError}`);
      }
      aiLatencyMs = Date.now() - started;
    }

    const final = combine(policy, aiReview);

    const [row] = await this.db
      .insert(creditAssessments)
      .values({
        userId: customerId,
        financialSummaryId: summary?.id ?? null,
        requestedByStaffId: staffId,
        policyVersion: policy.policyVersion,
        features,
        policyDecision: policy.decision,
        policyScore: policy.score,
        policyBand: policy.band,
        policyLimitKobo: BigInt(policy.recommendedLimitKobo),
        policyResult: policy,
        aiStatus,
        aiModel: this.ai ? `${this.ai.model}@prompt-v${AI_PROMPT_VERSION}` : null,
        aiResult: aiReview,
        aiError,
        aiLatencyMs,
        finalDecision: final.decision,
        finalLimitKobo: BigInt(final.limitKobo),
        finalMonthlyRepaymentKobo: BigInt(final.monthlyRepaymentKobo),
        finalTier: final.tier,
      })
      .returning();

    await this.db.insert(auditLogs).values({
      actorStaffId: staffId,
      action: "customer.credit_assessed",
      targetType: "user",
      targetId: customerId,
      metadata: { assessmentId: row.id, decision: final.decision, limitKobo: final.limitKobo, aiStatus },
    });

    return this.present(row);
  }

  async list(customerId: string, limit = 10) {
    const rows = await this.db
      .select()
      .from(creditAssessments)
      .where(eq(creditAssessments.userId, customerId))
      .orderBy(desc(creditAssessments.createdAt))
      .limit(limit);
    return { aiEnabled: this.aiEnabled(), items: rows.map((r) => this.present(r)) };
  }

  private present(r: Row) {
    return {
      id: r.id,
      createdAt: r.createdAt.toISOString(),
      policyVersion: r.policyVersion,
      final: {
        decision: r.finalDecision,
        limitKobo: Number(r.finalLimitKobo),
        monthlyRepaymentKobo: Number(r.finalMonthlyRepaymentKobo),
        tier: r.finalTier,
      },
      policy: r.policyResult as PolicyResult,
      ai: { status: r.aiStatus, model: r.aiModel, review: (r.aiResult as AiReview | null) ?? null, error: r.aiError, latencyMs: r.aiLatencyMs },
      // combine() is pure, so why the final differs from the rules is re-derived rather than stored twice.
      adjustments: combine(r.policyResult as PolicyResult, (r.aiResult as AiReview | null) ?? null).adjustments,
      features: r.features as CreditFeatures,
    };
  }
}
