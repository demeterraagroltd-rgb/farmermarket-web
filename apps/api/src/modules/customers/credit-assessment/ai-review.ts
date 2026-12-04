import { z } from "zod";
import type { CreditFeatures } from "./assessment-features";
import { CREDIT_POLICY, type Decision, type PolicyResult } from "./assessment-policy";

// The language-model half of a credit assessment. The model reads the same
// features the rules read, plus the rules' verdict, and writes what a careful
// credit analyst would: a summary, strengths, concerns, red flags, and
// questions to ask the applicant.
//
// It is a second opinion with one-way power. It can:
//  - escalate an "approve" to "refer" (a human must look), and
//  - lower the recommended limit.
// It can never approve what the rules declined, decline on its own (its
// "decline" becomes "refer"), or raise the limit above the rules' figure.
// That keeps every customer-affecting outcome explainable by the rules.

export const AI_PROMPT_VERSION = 1;

const flag = z.object({
  code: z.string().max(60),
  severity: z.enum(["low", "medium", "high"]),
  detail: z.string().max(400),
});

export const aiReviewSchema = z.object({
  recommendation: z.enum(["approve", "refer", "decline"]),
  riskLevel: z.enum(["low", "medium", "high"]),
  confidence: z.number().min(0).max(1),
  /** Kobo, like every other amount the model sees. null = no view, keep the rules' figure. */
  suggestedLimitKobo: z.number().int().min(0).nullable(),
  summary: z.string().max(1200),
  incomeAssessment: z.string().max(800),
  strengths: z.array(z.string().max(300)).max(8),
  concerns: z.array(z.string().max(300)).max(8),
  redFlags: z.array(flag).max(10),
  questionsForApplicant: z.array(z.string().max(300)).max(6),
});
export type AiReview = z.infer<typeof aiReviewSchema>;

export const SYSTEM_PROMPT = `You are a senior credit analyst at Farmer Market, a Nigerian buy-now-pay-later company that sells food on credit to salaried workers. Repayment is usually collected by direct debit around the customer's salary day.

You receive a JSON assessment file for ONE applicant: what they declared, identity-check results, figures derived from their bank statement (pulled via Mono open banking), and their repayment history with us. All money is in KOBO (100 kobo = 1 naira). Narration labels have digits and the customer's own name removed.

You also receive the verdict of our deterministic credit rules. Your job is a second opinion for a human credit officer:
1. Judge whether the person can afford and is likely to repay credit, and how much.
2. Look for things the rules may miss: income that is really transfers from friends/family or self-transfers between own accounts, salary that stopped recently, loan-app stacking (borrowing from one app to repay another), betting, very low or declining balances, declared details that don't fit the bank data, signs of a borrowed or newly opened account.
3. Be fair. Do not use or infer gender, religion, ethnicity, location, marital status or family size as reasons — judge only ability and willingness to pay. Do not invent facts that are not in the file. If the data is too thin, say so and recommend "refer".

Respond with ONLY a JSON object, no markdown, in exactly this shape:
{
  "recommendation": "approve" | "refer" | "decline",
  "riskLevel": "low" | "medium" | "high",
  "confidence": number between 0 and 1,
  "suggestedLimitKobo": integer in KOBO (same unit as the input, e.g. 2000000 = ₦20,000) you would be comfortable lending, or null for no view,
  "summary": "2-4 plain-English sentences a credit officer can read in 20 seconds",
  "incomeAssessment": "1-2 sentences: is the income real, regular and enough?",
  "strengths": ["..."],
  "concerns": ["..."],
  "redFlags": [{ "code": "SHORT_UPPER_SNAKE_CODE", "severity": "low" | "medium" | "high", "detail": "..." }],
  "questionsForApplicant": ["questions the officer should ask to resolve the concerns"]
}
In the text fields write amounts for humans in naira (₦); only suggestedLimitKobo is in kobo.`;

export function buildUserPrompt(features: CreditFeatures, policy: PolicyResult): string {
  // Personal circumstances are kept on the assessment for the officer, but the
  // model never sees them, so it can't weigh them even by accident.
  const { maritalStatus: _m, dependantsCount: _d, state: _s, ...declared } = features.declared;
  return JSON.stringify(
    {
      applicant: { ...features, declared },
      ourRules: {
        decision: policy.decision,
        score: policy.score,
        band: policy.band,
        recommendedLimitKobo: policy.recommendedLimitKobo,
        maxMonthlyRepaymentKobo: policy.affordability.maxMonthlyRepaymentKobo,
        reasons: policy.reasons.map((r) => `${r.effect.toUpperCase()}: ${r.message}`),
        notes: {
          minimumIncomeKobo: CREDIT_POLICY.minMonthlyIncomeKobo,
          maxTotalDebtServiceRatio: CREDIT_POLICY.maxTotalDebtServiceRatio,
          creditBureau: "not connected yet — no bureau data available",
        },
      },
    },
    null,
    1,
  );
}

/** Parses the model's reply. Tolerates a ```json fence; anything else that doesn't fit the schema throws. */
export function parseAiReview(text: string): AiReview {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const parsed: unknown = JSON.parse(cleaned);
  const result = aiReviewSchema.safeParse(parsed);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new Error(`AI answer didn't match the expected shape (${first.path.join(".") || "root"}: ${first.message})`);
  }
  return result.data;
}

export interface FinalRecommendation {
  decision: Decision;
  limitKobo: number;
  monthlyRepaymentKobo: number;
  tier: string;
  /** Why the final differs from the rules, when it does. */
  adjustments: string[];
}

const SEVERITY: Record<Decision, number> = { approve: 0, refer: 1, decline: 2 };

export function combine(policy: PolicyResult, ai: AiReview | null): FinalRecommendation {
  const adjustments: string[] = [];
  let decision = policy.decision;
  let limitKobo = policy.recommendedLimitKobo;

  if (ai) {
    // The model may escalate to human review, never decide a decline on its own.
    const aiDecision: Decision = ai.recommendation === "decline" ? "refer" : ai.recommendation;
    if (SEVERITY[aiDecision] > SEVERITY[decision]) {
      decision = aiDecision;
      adjustments.push(`AI review asked for a human review (it recommended "${ai.recommendation}").`);
    }
    if (ai.suggestedLimitKobo !== null && decision !== "decline") {
      const aiKobo = Math.floor(ai.suggestedLimitKobo / CREDIT_POLICY.roundToKobo) * CREDIT_POLICY.roundToKobo;
      if (aiKobo < limitKobo) {
        adjustments.push(`AI review lowered the limit from ₦${(limitKobo / 100).toLocaleString("en-NG")} to ₦${(aiKobo / 100).toLocaleString("en-NG")}.`);
        limitKobo = aiKobo;
      }
    }
  }
  if (decision === "decline") limitKobo = 0;

  return {
    decision,
    limitKobo,
    monthlyRepaymentKobo: Math.min(policy.affordability.maxMonthlyRepaymentKobo, Math.ceil(limitKobo / CREDIT_POLICY.tenorMonths)),
    tier: decision === "decline" ? "None" : policy.band,
    adjustments,
  };
}
