import { bigint, index, integer, jsonb, pgTable, smallint, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { staff, users } from "./identity.js";
import { financialSummaries } from "./mono.js";

// One row per credit assessment run on a customer — the automated "is this
// person fit for credit, and how much" recommendation a credit officer reads
// before deciding. Append-only: a re-run adds a row, so we can always say what
// the system recommended at the time a decision was made, and on what data.
//
// Advisory only. Nothing here changes a credit limit — staff still decide.
//
// Two layers, stored separately so they can be audited separately:
//  - `policy*`: the deterministic rules (assessment-policy.ts). Same features +
//    same policyVersion always give the same answer.
//  - `ai*`: the language-model review (DeepSeek). It can only make the
//    recommendation more cautious, never raise the limit above the rules.
//  - `final*`: the two combined — what the screen shows as the recommendation.
export const creditAssessments = pgTable(
  "credit_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    // The financial snapshot the bank figures came from, when there was one.
    financialSummaryId: uuid("financial_summary_id").references(() => financialSummaries.id),
    requestedByStaffId: uuid("requested_by_staff_id").references(() => staff.id),

    policyVersion: integer("policy_version").notNull(),
    // Every input the rules and the model were given (no names, BVN or phone).
    features: jsonb("features").notNull(),

    policyDecision: text("policy_decision").notNull(), // 'approve' | 'refer' | 'decline'
    policyScore: smallint("policy_score").notNull(), // 300–850, same scale as credit_profiles.score
    policyBand: text("policy_band").notNull(),
    policyLimitKobo: bigint("policy_limit_kobo", { mode: "bigint" }).notNull(),
    policyResult: jsonb("policy_result").notNull(),

    // 'ok' | 'disabled' (no key) | 'failed' (call or parse failed — rules stand alone)
    aiStatus: text("ai_status").notNull(),
    aiModel: text("ai_model"),
    aiResult: jsonb("ai_result"),
    aiError: text("ai_error"),
    aiLatencyMs: integer("ai_latency_ms"),

    finalDecision: text("final_decision").notNull(),
    finalLimitKobo: bigint("final_limit_kobo", { mode: "bigint" }).notNull(),
    finalMonthlyRepaymentKobo: bigint("final_monthly_repayment_kobo", { mode: "bigint" }).notNull(),
    finalTier: text("final_tier").notNull(),

    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("credit_assessments_user_idx").on(t.userId, t.createdAt)],
);
