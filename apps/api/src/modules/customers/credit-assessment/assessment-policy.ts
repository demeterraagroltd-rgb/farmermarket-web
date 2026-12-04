import { DEFAULT_SCORECARD, runScorecard, type ScorecardFactors } from "@farmermarket/core";
import type { CreditFeatures } from "./assessment-features";

// The deterministic half of a credit assessment: plain, versioned rules that
// say approve / refer / decline, a 300–850 score, and how much credit the
// customer can afford. Same features + same POLICY_VERSION always give the
// same answer — this is the part a regulator or an auditor can replay.
//
// Every number below is a business setting, not a law of nature. Change them
// here (and bump POLICY_VERSION) as real repayment data comes in.

export const POLICY_VERSION = 1;

export const CREDIT_POLICY = {
  /** Below this bank-evidenced monthly income we don't extend credit. ₦30,000. */
  minMonthlyIncomeKobo: 3_000_000,
  /** All debt repayments together (other lenders + us) may take at most this share of income. */
  maxTotalDebtServiceRatio: 0.4,
  /** Our own monthly repayment may take at most this share of income on its own. */
  maxOwnRepaymentRatio: 0.25,
  /** Months a limit is repaid over when sizing it from monthly affordability. */
  tenorMonths: 1,
  /** Hard ceiling per score band, in kobo. D gets nothing. */
  bandCapKobo: { A: 15_000_000, B: 10_000_000, C: 5_000_000, D: 0 } as Record<string, number>,
  /** Share of the affordable amount offered per band — riskier bands get less headroom. */
  bandAffordabilityShare: { A: 1, B: 0.8, C: 0.6, D: 0 } as Record<string, number>,
  /** Limits are offered in whole ₦1,000 steps. */
  roundToKobo: 100_000,
  /** Gambling as a share of income: refer above the first, decline above the second. */
  gamblingReferShare: 0.1,
  gamblingDeclineShare: 0.25,
  /** Declared income more than this multiple of what the bank shows gets a human look. */
  declaredIncomeReferRatio: 1.5,
  /** Bank data older than this is too old to lend on without a refresh. */
  maxDataAgeDays: 45,
  /** Fewer months of statement than this is too thin to judge regularity. */
  minMonthsOfHistory: 3,
  /** Loans received from other lenders in this many separate months looks like loan stacking. */
  loanStackingMonths: 3,
  /** Our own overdue: refer from day 1, decline past this many days. */
  ownOverdueDeclineDays: 30,
  /** Same employer text on this many other applications is worth a look. */
  sharedEmployerReferCount: 5,
};

export type Decision = "approve" | "refer" | "decline";

export interface PolicyReason {
  code: string;
  /** What it does to the decision: knockout → decline, refer → human review, info → shown only. */
  effect: "decline" | "refer" | "info" | "positive";
  message: string;
}

export interface PolicyResult {
  policyVersion: number;
  decision: Decision;
  score: number;
  band: string;
  factors: ScorecardFactors;
  scorecardReasonCodes: string[];
  affordability: {
    incomeKobo: number | null;
    existingDebtMonthlyKobo: number;
    /** What the customer can put towards us each month under the ratios above. */
    maxMonthlyRepaymentKobo: number;
  };
  /** What the rules would offer, before the requested amount caps it. */
  computedLimitKobo: number;
  /** Final rules recommendation — min(computed, requested), or 0 on decline. */
  recommendedLimitKobo: number;
  reasons: PolicyReason[];
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
const naira = (kobo: number) => `₦${Math.round(kobo / 100).toLocaleString("en-NG")}`;

/** The scorecard's 0–1 factors, derived from features. No bureau yet, so `bureau` is a bank-statement proxy. */
export function deriveFactors(f: CreditFeatures): ScorecardFactors {
  const income = f.income.verifiedMonthlyIncomeKobo;

  const employmentType =
    f.declared.employmentType === "Government" ? 1 : f.declared.employmentType === "Private" ? 0.7 : f.declared.employmentType === "Self-employed" ? 0.5 : 0.3;

  const employerVerification =
    f.employer.paymentMatched || f.income.employerNameInSalary ? 1 : f.employer.nameSuspicious === false ? 0.4 : 0;

  // ₦30k → 0, ₦300k+ → 1.
  const netSalary = income ? clamp01((income - 3_000_000) / (30_000_000 - 3_000_000)) : 0;

  const regularity = f.income.regularity === "regular" ? 1 : f.income.regularity === "partial" ? 0.6 : f.income.regularity === "irregular" ? 0.25 : 0;
  const salaryConsistency = regularity * clamp01(f.bank.monthsOfHistory / 6);

  const debtToIncome = income ? 1 - clamp01(f.obligations.loanRepaymentMonthlyKobo / income / 0.5) : 0;

  // Proxy until a credit bureau is connected: neutral 0.6, less for loan-app stacking.
  const bureau = clamp01(0.6 - 0.1 * Math.max(0, f.obligations.loansReceivedMonths - 1) - (f.obligations.loanRepaymentTrend === "increasing" ? 0.1 : 0));

  // How they have treated *us*: overdue is strongly negative, completed repayments positive.
  const h = f.history;
  const behavioural =
    h.overdueSchedules > 0 ? -Math.min(1, 0.4 + h.maxDaysPastDue / 60) : h.paidSchedules > 0 ? Math.min(1, 0.2 + 0.1 * h.paidSchedules) : 0;

  return { employmentType, employerVerification, netSalary, salaryConsistency, debtToIncome, bureau, behavioural };
}

export function evaluatePolicy(f: CreditFeatures, policy = CREDIT_POLICY): PolicyResult {
  const reasons: PolicyReason[] = [];
  const add = (code: string, effect: PolicyReason["effect"], message: string) => reasons.push({ code, effect, message });

  const factors = deriveFactors(f);
  const card = runScorecard(DEFAULT_SCORECARD, factors);
  const income = f.income.verifiedMonthlyIncomeKobo;

  // ── Identity ────────────────────────────────────────────────────────────
  for (const [name, state] of [["BVN", f.identity.bvn], ["NIN", f.identity.nin]] as const) {
    if (state === "mismatch") add(`${name}_MISMATCH`, "decline", `${name} record does not match what the customer declared.`);
    else if (state === "partial") add(`${name}_PARTIAL`, "refer", `${name} record only partly matches the declared details.`);
    else if (state === "unverified" || state === "not_provided") add(`${name}_UNVERIFIED`, "refer", `${name} has not been verified against a government record.`);
    else add(`${name}_VERIFIED`, "positive", `${name} verified.`);
  }

  // ── Bank data available? ──────────────────────────────────────────────────
  if (!f.bank.connected && f.bank.transactionCount === 0) {
    add("NO_BANK_DATA", "refer", "No bank account linked through Mono, so income and spending can't be checked.");
  } else {
    if (f.bank.dataAgeDays !== null && f.bank.dataAgeDays > policy.maxDataAgeDays)
      add("STALE_BANK_DATA", "refer", `Newest bank data is ${f.bank.dataAgeDays} days old — refresh it before deciding.`);
    if (f.bank.monthsOfHistory < policy.minMonthsOfHistory)
      add("THIN_HISTORY", "refer", `Only ${f.bank.monthsOfHistory} month(s) of statement — too little to judge regular income.`);
  }

  // ── Income ──────────────────────────────────────────────────────────────
  if (income === null) {
    if (f.bank.transactionCount > 0) add("NO_VERIFIED_INCOME", "refer", "The bank statement doesn't show a recognisable regular income.");
  } else if (income < policy.minMonthlyIncomeKobo) {
    add("INCOME_BELOW_MINIMUM", "decline", `Bank-evidenced income ${naira(income)}/month is below the ${naira(policy.minMonthlyIncomeKobo)} minimum.`);
  } else {
    add("VERIFIED_INCOME", "positive", `Bank shows about ${naira(income)}/month income (${f.income.regularity ?? "unknown"} regularity).`);
  }
  if (f.income.declaredToVerifiedRatio !== null && f.income.declaredToVerifiedRatio > policy.declaredIncomeReferRatio) {
    add("DECLARED_INCOME_INFLATED", "refer", `Declared income is ${f.income.declaredToVerifiedRatio}× what the bank shows.`);
  }

  // ── Employer ────────────────────────────────────────────────────────────
  if (f.employer.nameSuspicious) add("EMPLOYER_NAME_SUSPICIOUS", "refer", `Employer name looks unreal: ${f.employer.nameReasons.join(" ")}`);
  if ((f.employer.sharedWithCount ?? 0) >= policy.sharedEmployerReferCount)
    add("EMPLOYER_SHARED", "refer", `${f.employer.sharedWithCount} other applicants declared the same employer.`);
  if (f.employer.paymentMatched || f.income.employerNameInSalary) add("EMPLOYER_PAYS_SALARY", "positive", "Declared employer appears in salary credits.");

  // ── Other lenders ───────────────────────────────────────────────────────
  if (f.obligations.loansReceivedMonths >= policy.loanStackingMonths)
    add("LOAN_STACKING", "refer", `Received loans from other lenders in ${f.obligations.loansReceivedMonths} different months.`);
  if (f.obligations.loanRepaymentTrend === "increasing") add("RISING_LOAN_REPAYMENTS", "info", "Repayments to other lenders are rising.");

  // ── Gambling ────────────────────────────────────────────────────────────
  const gs = f.risk.gamblingShareOfIncome;
  if (gs !== null && gs > policy.gamblingDeclineShare) add("HEAVY_GAMBLING", "decline", `Betting spend is ${Math.round(gs * 100)}% of income.`);
  else if (gs !== null && gs > policy.gamblingReferShare) add("GAMBLING", "refer", `Betting spend is ${Math.round(gs * 100)}% of income.`);
  else if (f.risk.gamblingMonthlyKobo > 0) add("SOME_GAMBLING", "info", `Some betting activity (~${naira(f.risk.gamblingMonthlyKobo)}/month).`);

  // ── Cash flow ───────────────────────────────────────────────────────────
  if (f.cashflow.months >= 2 && f.cashflow.monthsWithNegativeNet * 2 > f.cashflow.months)
    add("NEGATIVE_CASHFLOW", "refer", `Spent more than they received in ${f.cashflow.monthsWithNegativeNet} of ${f.cashflow.months} months.`);

  // ── Our own history ─────────────────────────────────────────────────────
  if (f.history.overdueSchedules > 0) {
    if (f.history.maxDaysPastDue > policy.ownOverdueDeclineDays)
      add("OWN_SEVERELY_OVERDUE", "decline", `Has a Farmer Market repayment ${f.history.maxDaysPastDue} days overdue.`);
    else add("OWN_OVERDUE", "refer", `Has ${f.history.overdueSchedules} overdue Farmer Market repayment(s).`);
  } else if (f.history.paidSchedules > 0) {
    add("GOOD_REPAYMENT_HISTORY", "positive", `Repaid ${f.history.paidSchedules} Farmer Market instalment(s) with nothing overdue.`);
  }

  // ── Affordability ───────────────────────────────────────────────────────
  const existingDebt = f.obligations.loanRepaymentMonthlyKobo;
  const maxMonthly = income
    ? Math.max(0, Math.min(income * policy.maxTotalDebtServiceRatio - existingDebt, income * policy.maxOwnRepaymentRatio))
    : 0;
  if (income && maxMonthly <= 0)
    add("OVER_INDEBTED", "decline", `Existing loan repayments (~${naira(existingDebt)}/month) already use up the affordable share of income.`);

  if (card.band === "D") add("LOW_SCORE", "refer", `Score ${card.score} is in the lowest band.`);

  const bandShare = policy.bandAffordabilityShare[card.band] ?? 0;
  const bandCap = policy.bandCapKobo[card.band] ?? 0;
  const raw = Math.min(maxMonthly * policy.tenorMonths * bandShare, bandCap);
  const computedLimitKobo = Math.floor(raw / policy.roundToKobo) * policy.roundToKobo;

  const decision: Decision = reasons.some((r) => r.effect === "decline")
    ? "decline"
    : reasons.some((r) => r.effect === "refer") || computedLimitKobo <= 0
      ? "refer"
      : "approve";

  const requested = f.declared.requestedLimitKobo;
  const recommendedLimitKobo = decision === "decline" ? 0 : requested && requested > 0 ? Math.min(computedLimitKobo, requested) : computedLimitKobo;

  return {
    policyVersion: POLICY_VERSION,
    decision,
    score: card.score,
    band: card.band,
    factors,
    scorecardReasonCodes: card.reasonCodes,
    affordability: { incomeKobo: income, existingDebtMonthlyKobo: existingDebt, maxMonthlyRepaymentKobo: Math.floor(maxMonthly) },
    computedLimitKobo,
    recommendedLimitKobo,
    reasons,
  };
}
