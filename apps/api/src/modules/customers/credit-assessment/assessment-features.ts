import type { BankAnalysis } from "../../kyc/bank-analysis";
import type { IncomeSource } from "../../mono-data/income-sources";
import type { RecurringExpense } from "../../mono-data/recurring-expenses";
import type { CategorySignal } from "../../mono-data/spending-signals";
import type { VerificationState } from "../customer-360";

// Turns everything we hold about a customer — what they declared, what their
// identity checks said, what Mono's bank data shows, and how they have repaid
// us — into one flat, numeric picture. Pure: no I/O, no clock except `now`.
//
// The result is what both the rules (assessment-policy.ts) and the language
// model read, and it is stored on the assessment row. It deliberately carries
// no name, phone, BVN, NIN, address or account number — only figures,
// statuses, and payer/payee labels with digits stripped.

export interface FeatureInputs {
  now: Date;
  /** The customer's own name, only so it can be scrubbed out of narrations. */
  customerName: string | null;
  declared: {
    employmentType: string | null;
    employer: string | null;
    jobTitle: string | null;
    monthlyIncomeKobo: number | null;
    salaryDay: number | null;
    yearsEmployed: string | null;
    dependantsCount: number | null;
    maritalStatus: string | null;
    requestedLimitKobo: number | null;
    state: string | null;
  } | null;
  identity: { bvn: VerificationState; nin: VerificationState; kycStatus: string };
  employer: {
    nameSuspicious: boolean | null;
    nameReasons: string[];
    paymentMatched: boolean | null;
    sharedWithCount: number | null;
  } | null;
  bank: {
    connectedAccounts: number;
    transactionCount: number;
    earliest: string | null;
    latest: string | null;
  };
  analysis: BankAnalysis | null;
  incomeSources: IncomeSource[];
  spending: {
    months: number;
    transactionsAnalysed: number;
    cashFlow: { month: string; creditsKobo: number; debitsKobo: number; netKobo: number }[];
    loanRepayment: CategorySignal;
    loanReceived: CategorySignal;
    gambling: CategorySignal;
    recurring: RecurringExpense[];
    unusualCount: number;
  } | null;
  history: {
    ordersCount: number;
    /** Naira, as WalletService reports schedules. */
    schedules: { amount: number; amountPaid: number; isPaid: boolean; isOverdue: boolean; daysPastDue: number }[];
    currentLimitKobo: number;
    usedKobo: number;
  };
}

export interface CreditFeatures {
  asOf: string;
  declared: {
    employmentType: string | null;
    hasEmployer: boolean;
    hasJobTitle: boolean;
    monthlyIncomeKobo: number | null;
    salaryDay: number | null;
    yearsEmployed: string | null;
    dependantsCount: number | null;
    maritalStatus: string | null;
    requestedLimitKobo: number | null;
    state: string | null;
  };
  identity: { bvn: VerificationState; nin: VerificationState; kycStatus: string };
  employer: {
    nameSuspicious: boolean | null;
    nameReasons: string[];
    /** The declared employer shows up paying them in their bank data. */
    paymentMatched: boolean | null;
    /** Other applicants who declared the exact same employer text. */
    sharedWithCount: number | null;
  };
  bank: {
    connected: boolean;
    transactionCount: number;
    monthsOfHistory: number;
    /** Days since the newest stored transaction / analysis — how stale the picture is. */
    dataAgeDays: number | null;
    balanceKobo: number | null;
  };
  income: {
    /** Bank-evidenced monthly income — what affordability is based on. null = we could not see one. */
    verifiedMonthlyIncomeKobo: number | null;
    source: BankAnalysis["source"] | null;
    confidence: BankAnalysis["incomeConfidence"];
    regularity: BankAnalysis["salaryRegularity"];
    salaryDetected: boolean;
    employerNameInSalary: boolean | null;
    /** declared ÷ verified. 1.6 = they told us 60% more than the bank shows. */
    declaredToVerifiedRatio: number | null;
    topSources: { label: string; months: number; averageKobo: number; shareOfCredits: number; likelySalary: boolean }[];
  };
  cashflow: {
    months: number;
    avgMonthlyCreditsKobo: number;
    avgMonthlyDebitsKobo: number;
    avgMonthlyNetKobo: number;
    monthsWithNegativeNet: number;
  };
  obligations: {
    /** Average monthly repayments to other lenders over the window. */
    loanRepaymentMonthlyKobo: number;
    loanRepaymentMonths: number;
    loanRepaymentTrend: CategorySignal["trend"];
    loansReceivedCount: number;
    loansReceivedMonths: number;
    loansReceivedTotalKobo: number;
    recurringCommitments: { label: string; category: string; months: number; averageKobo: number }[];
  };
  risk: {
    gamblingMonthlyKobo: number;
    gamblingMonths: number;
    gamblingTrend: CategorySignal["trend"];
    /** Gambling spend ÷ verified income. null when income is unknown. */
    gamblingShareOfIncome: number | null;
    unusualTransactions: number;
  };
  history: {
    ordersCount: number;
    schedulesCount: number;
    paidSchedules: number;
    overdueSchedules: number;
    maxDaysPastDue: number;
    totalFinancedKobo: number;
    totalRepaidKobo: number;
    outstandingKobo: number;
    currentLimitKobo: number;
    usedKobo: number;
  };
}

const DAY = 86_400_000;
const round = (n: number) => Math.round(n);
const naira2kobo = (n: number) => Math.round(n * 100);

/**
 * Removes anything that could identify someone from a bank narration before it
 * is stored on an assessment or sent to the model: digits (account numbers,
 * references, phone numbers) and the customer's own name.
 */
export function redactNarration(text: string, customerName: string | null): string {
  let out = text.replace(/\d+/g, "#");
  if (customerName) {
    for (const part of customerName.split(/\s+/).filter((p) => p.length >= 3)) {
      out = out.replace(new RegExp(`\\b${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "gi"), "[CUSTOMER]");
    }
  }
  return out.replace(/#(\s*#)+/g, "#").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function buildFeatures(input: FeatureInputs): CreditFeatures {
  const { now, analysis, spending, history } = input;
  const scrub = (s: string) => redactNarration(s, input.customerName);

  const verified = analysis?.estimatedMonthlyIncomeKobo && analysis.estimatedMonthlyIncomeKobo > 0 ? analysis.estimatedMonthlyIncomeKobo : null;
  const declaredIncome = input.declared?.monthlyIncomeKobo ?? null;

  const newest = [input.bank.latest, analysis?.pulledAt].filter(Boolean).map((d) => Date.parse(d as string)).filter(Number.isFinite);
  const dataAgeDays = newest.length ? Math.max(0, Math.floor((now.getTime() - Math.max(...newest)) / DAY)) : null;

  const monthsOfHistory =
    input.bank.earliest && input.bank.latest
      ? Math.max(1, Math.round((Date.parse(input.bank.latest) - Date.parse(input.bank.earliest)) / (30 * DAY)))
      : analysis?.monthsAnalysed ?? 0;

  const flow = spending?.cashFlow ?? [];
  const months = Math.max(1, flow.length);
  const sum = (f: (p: (typeof flow)[number]) => number) => flow.reduce((s, p) => s + f(p), 0);
  const windowMonths = Math.max(1, spending?.months ?? 1);

  const loanRep = spending?.loanRepayment;
  const loanRec = spending?.loanReceived;
  const gamb = spending?.gambling;
  const gamblingMonthly = gamb ? round(gamb.totalKobo / windowMonths) : 0;

  const schedules = history.schedules;
  const financed = schedules.reduce((s, r) => s + r.amount, 0);
  const repaid = schedules.reduce((s, r) => s + r.amountPaid, 0);

  return {
    asOf: now.toISOString(),
    declared: {
      employmentType: input.declared?.employmentType ?? null,
      hasEmployer: !!input.declared?.employer?.trim(),
      hasJobTitle: !!input.declared?.jobTitle?.trim(),
      monthlyIncomeKobo: declaredIncome,
      salaryDay: input.declared?.salaryDay ?? null,
      yearsEmployed: input.declared?.yearsEmployed ?? null,
      dependantsCount: input.declared?.dependantsCount ?? null,
      maritalStatus: input.declared?.maritalStatus ?? null,
      requestedLimitKobo: input.declared?.requestedLimitKobo ?? null,
      state: input.declared?.state ?? null,
    },
    identity: input.identity,
    employer: {
      nameSuspicious: input.employer?.nameSuspicious ?? null,
      nameReasons: input.employer?.nameReasons ?? [],
      paymentMatched: input.employer?.paymentMatched ?? null,
      sharedWithCount: input.employer?.sharedWithCount ?? null,
    },
    bank: {
      connected: input.bank.connectedAccounts > 0,
      transactionCount: input.bank.transactionCount,
      monthsOfHistory,
      dataAgeDays,
      balanceKobo: analysis?.balanceKobo ?? null,
    },
    income: {
      verifiedMonthlyIncomeKobo: verified,
      source: analysis?.source ?? null,
      confidence: analysis?.incomeConfidence ?? null,
      regularity: analysis?.salaryRegularity ?? null,
      salaryDetected: analysis?.salaryDetected ?? false,
      employerNameInSalary: analysis?.employerNameMatch ?? null,
      declaredToVerifiedRatio: declaredIncome && verified ? Math.round((declaredIncome / verified) * 100) / 100 : null,
      topSources: input.incomeSources.slice(0, 6).map((s) => ({
        label: scrub(s.label),
        months: s.months,
        averageKobo: s.averageKobo,
        shareOfCredits: Math.round(s.shareOfCredits * 100) / 100,
        likelySalary: s.likelySalary,
      })),
    },
    cashflow: {
      months: flow.length,
      avgMonthlyCreditsKobo: round(sum((p) => p.creditsKobo) / months),
      avgMonthlyDebitsKobo: round(sum((p) => p.debitsKobo) / months),
      avgMonthlyNetKobo: round(sum((p) => p.netKobo) / months),
      monthsWithNegativeNet: flow.filter((p) => p.netKobo < 0).length,
    },
    obligations: {
      loanRepaymentMonthlyKobo: loanRep ? round(loanRep.totalKobo / windowMonths) : 0,
      loanRepaymentMonths: loanRep?.monthsActive ?? 0,
      loanRepaymentTrend: loanRep?.trend ?? null,
      loansReceivedCount: loanRec?.count ?? 0,
      loansReceivedMonths: loanRec?.monthsActive ?? 0,
      loansReceivedTotalKobo: loanRec?.totalKobo ?? 0,
      recurringCommitments: (spending?.recurring ?? []).slice(0, 8).map((r) => ({
        label: scrub(r.label),
        category: r.category,
        months: r.months,
        averageKobo: r.averageKobo,
      })),
    },
    risk: {
      gamblingMonthlyKobo: gamblingMonthly,
      gamblingMonths: gamb?.monthsActive ?? 0,
      gamblingTrend: gamb?.trend ?? null,
      gamblingShareOfIncome: verified ? Math.round((gamblingMonthly / verified) * 1000) / 1000 : null,
      unusualTransactions: spending?.unusualCount ?? 0,
    },
    history: {
      ordersCount: history.ordersCount,
      schedulesCount: schedules.length,
      paidSchedules: schedules.filter((s) => s.isPaid).length,
      overdueSchedules: schedules.filter((s) => s.isOverdue).length,
      maxDaysPastDue: schedules.reduce((m, s) => Math.max(m, s.daysPastDue), 0),
      totalFinancedKobo: naira2kobo(financed),
      totalRepaidKobo: naira2kobo(repaid),
      outstandingKobo: naira2kobo(financed - repaid),
      currentLimitKobo: history.currentLimitKobo,
      usedKobo: history.usedKobo,
    },
  };
}
