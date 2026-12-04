import { describe, expect, it } from "vitest";
import { buildFeatures, redactNarration, type CreditFeatures, type FeatureInputs } from "./assessment-features";
import { CREDIT_POLICY, evaluatePolicy } from "./assessment-policy";
import { buildUserPrompt, combine, parseAiReview, type AiReview } from "./ai-review";

const NOW = new Date("2026-12-01T12:00:00Z");
const signal = (over: Record<string, unknown> = {}) => ({
  category: "other" as const,
  present: false,
  count: 0,
  totalKobo: 0,
  monthsActive: 0,
  monthsCovered: 6,
  firstAt: null,
  lastAt: null,
  trend: null,
  samples: [],
  ...over,
});
const months = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];

/** A solid applicant: verified, ₦250k regular salary from the declared employer, no other debt. */
function inputs(over: Partial<FeatureInputs> = {}): FeatureInputs {
  return {
    now: NOW,
    customerName: "Ada Okonkwo",
    declared: {
      employmentType: "Government",
      employer: "Lagos State Govt",
      jobTitle: "Teacher",
      monthlyIncomeKobo: 25_000_000,
      salaryDay: 25,
      yearsEmployed: "5",
      dependantsCount: 2,
      maritalStatus: "married",
      requestedLimitKobo: null,
      state: "Lagos",
    },
    identity: { bvn: "verified", nin: "verified", kycStatus: "verified" },
    employer: { nameSuspicious: false, nameReasons: [], paymentMatched: true, sharedWithCount: 0 },
    bank: { connectedAccounts: 1, transactionCount: 240, earliest: "2026-06-01T00:00:00Z", latest: "2026-11-28T00:00:00Z" },
    analysis: {
      pulledAt: "2026-11-29T00:00:00Z",
      accountName: "ADA OKONKWO",
      institution: "GTBank",
      balanceKobo: 4_000_000,
      monthsAnalysed: 6,
      salaryDetected: true,
      estimatedMonthlyIncomeKobo: 25_000_000,
      incomeConfidence: "high",
      salaryRegularity: "regular",
      employerNameMatch: true,
      source: "statement",
    },
    incomeSources: [
      {
        key: "LASG SALARY",
        label: "NIP/LASG SALARY 0123456789 ADA OKONKWO",
        count: 6,
        months: 6,
        totalKobo: 150_000_000,
        averageKobo: 25_000_000,
        lastAt: "2026-11-25T00:00:00Z",
        typicalDay: 25,
        shareOfCredits: 0.9,
        recurring: true,
        likelySalary: true,
        samples: [],
      },
    ],
    spending: {
      months: 6,
      transactionsAnalysed: 240,
      cashFlow: months.map((month) => ({ month, creditsKobo: 26_000_000, debitsKobo: 24_000_000, netKobo: 2_000_000 })),
      loanRepayment: signal({ category: "loan_repayment" }),
      loanReceived: signal({ category: "loan_disbursement" }),
      gambling: signal({ category: "gambling" }),
      recurring: [],
      unusualCount: 0,
    },
    history: { ordersCount: 0, schedules: [], currentLimitKobo: 0, usedKobo: 0 },
    ...over,
  };
}

const assess = (over: Partial<FeatureInputs> = {}) => evaluatePolicy(buildFeatures(inputs(over)));
const codes = (r: ReturnType<typeof assess>) => r.reasons.map((x) => x.code);

describe("redactNarration", () => {
  it("strips digits and the customer's own name", () => {
    expect(redactNarration("NIP/LASG SALARY 0123456789 ADA OKONKWO", "Ada Okonkwo")).toBe("NIP/LASG SALARY # [CUSTOMER] [CUSTOMER]");
  });
});

describe("buildFeatures", () => {
  it("never carries the name, account number or raw narration digits", () => {
    const json = JSON.stringify(buildFeatures(inputs()));
    expect(json).not.toMatch(/okonkwo/i);
    expect(json).not.toContain("0123456789");
  });

  it("derives averages per month and the declared/verified ratio", () => {
    const f = buildFeatures(inputs({ declared: { ...inputs().declared!, monthlyIncomeKobo: 40_000_000 } }));
    expect(f.cashflow.avgMonthlyNetKobo).toBe(2_000_000);
    expect(f.income.declaredToVerifiedRatio).toBe(1.6);
    expect(f.bank.monthsOfHistory).toBe(6);
  });
});

describe("evaluatePolicy", () => {
  it("approves a verified, salaried applicant and sizes the limit from affordability", () => {
    const r = assess();
    expect(r.decision).toBe("approve");
    expect(["A", "B"]).toContain(r.band);
    // 25% of ₦250k = ₦62,500 a month — the own-repayment cap binds, rounded down to ₦1,000.
    expect(r.affordability.maxMonthlyRepaymentKobo).toBe(6_250_000);
    expect(r.recommendedLimitKobo).toBeLessThanOrEqual(6_250_000);
    expect(r.recommendedLimitKobo % CREDIT_POLICY.roundToKobo).toBe(0);
    expect(r.recommendedLimitKobo).toBeGreaterThan(0);
  });

  it("never offers more than the applicant asked for", () => {
    const r = assess({ declared: { ...inputs().declared!, requestedLimitKobo: 2_000_000 } });
    expect(r.recommendedLimitKobo).toBe(2_000_000);
  });

  it("declines an identity mismatch whatever the income", () => {
    const r = assess({ identity: { bvn: "mismatch", nin: "verified", kycStatus: "verified" } });
    expect(r.decision).toBe("decline");
    expect(r.recommendedLimitKobo).toBe(0);
    expect(codes(r)).toContain("BVN_MISMATCH");
  });

  it("refers when there is no bank data at all", () => {
    const r = assess({
      bank: { connectedAccounts: 0, transactionCount: 0, earliest: null, latest: null },
      analysis: null,
      incomeSources: [],
      spending: null,
    });
    expect(r.decision).toBe("refer");
    expect(codes(r)).toContain("NO_BANK_DATA");
  });

  it("declines heavy betting and refers moderate betting", () => {
    const heavy = assess({ spending: { ...inputs().spending!, gambling: signal({ category: "gambling", totalKobo: 6 * 7_000_000, monthsActive: 6 }) } });
    expect(heavy.decision).toBe("decline");
    const some = assess({ spending: { ...inputs().spending!, gambling: signal({ category: "gambling", totalKobo: 6 * 3_000_000, monthsActive: 6 }) } });
    expect(some.decision).toBe("refer");
    expect(codes(some)).toContain("GAMBLING");
  });

  it("declines when other lenders already take the affordable share of income", () => {
    const r = assess({ spending: { ...inputs().spending!, loanRepayment: signal({ category: "loan_repayment", totalKobo: 6 * 11_000_000, monthsActive: 6 }) } });
    expect(codes(r)).toContain("OVER_INDEBTED");
    expect(r.decision).toBe("decline");
  });

  it("refers loan stacking and inflated declared income", () => {
    const r = assess({
      declared: { ...inputs().declared!, monthlyIncomeKobo: 50_000_000 },
      spending: { ...inputs().spending!, loanReceived: signal({ category: "loan_disbursement", count: 5, monthsActive: 4, totalKobo: 20_000_000 }) },
    });
    expect(r.decision).toBe("refer");
    expect(codes(r)).toEqual(expect.arrayContaining(["LOAN_STACKING", "DECLARED_INCOME_INFLATED"]));
  });

  it("treats our own overdue repayments: refer when recent, decline past 30 days", () => {
    const overdue = (daysPastDue: number) =>
      assess({ history: { ordersCount: 1, schedules: [{ amount: 10_000, amountPaid: 0, isPaid: false, isOverdue: true, daysPastDue }], currentLimitKobo: 1_000_000, usedKobo: 1_000_000 } });
    expect(overdue(5).decision).toBe("refer");
    expect(overdue(45).decision).toBe("decline");
  });

  it("declines income below the minimum", () => {
    const r = assess({ analysis: { ...inputs().analysis!, estimatedMonthlyIncomeKobo: 2_000_000 } });
    expect(codes(r)).toContain("INCOME_BELOW_MINIMUM");
    expect(r.decision).toBe("decline");
  });

  it("is deterministic", () => {
    expect(assess()).toEqual(assess());
  });
});

const review = (over: Partial<AiReview> = {}): AiReview => ({
  recommendation: "approve",
  riskLevel: "low",
  confidence: 0.8,
  suggestedLimitKobo: null,
  summary: "Fine.",
  incomeAssessment: "Regular salary.",
  strengths: [],
  concerns: [],
  redFlags: [],
  questionsForApplicant: [],
  ...over,
});

describe("combine (rules + AI)", () => {
  const policy = assess();

  it("with no AI, the rules are the answer", () => {
    const f = combine(policy, null);
    expect(f.decision).toBe(policy.decision);
    expect(f.limitKobo).toBe(policy.recommendedLimitKobo);
  });

  it("the AI can lower the limit but never raise it", () => {
    expect(combine(policy, review({ suggestedLimitKobo: 1_050_000 })).limitKobo).toBe(1_000_000);
    expect(combine(policy, review({ suggestedLimitKobo: 1_000_000_000 })).limitKobo).toBe(policy.recommendedLimitKobo);
  });

  it("an AI decline becomes a referral to a human, not a decline", () => {
    const f = combine(policy, review({ recommendation: "decline" }));
    expect(f.decision).toBe("refer");
    expect(f.adjustments.join(" ")).toMatch(/human review/);
  });

  it("the AI cannot approve what the rules declined", () => {
    const declined = assess({ identity: { bvn: "mismatch", nin: "verified", kycStatus: "verified" } });
    const f = combine(declined, review({ recommendation: "approve", suggestedLimitKobo: 5_000_000 }));
    expect(f.decision).toBe("decline");
    expect(f.limitKobo).toBe(0);
  });
});

describe("AI prompt and parsing", () => {
  it("does not send marital status, dependants or location to the model", () => {
    const prompt = buildUserPrompt(buildFeatures(inputs()), assess());
    expect(prompt).not.toMatch(/maritalStatus|dependantsCount|"state"/);
    expect(prompt).not.toMatch(/okonkwo/i);
  });

  it("parses a fenced JSON answer and rejects a malformed one", () => {
    const ok = parseAiReview("```json\n" + JSON.stringify(review()) + "\n```");
    expect(ok.recommendation).toBe("approve");
    expect(() => parseAiReview(JSON.stringify({ recommendation: "maybe" }))).toThrow(/expected shape/);
    expect(() => parseAiReview("not json")).toThrow();
  });
});

// Type-only check that features stay serialisable as plain JSON.
export type _Serialisable = CreditFeatures extends Record<string, unknown> ? true : false;
