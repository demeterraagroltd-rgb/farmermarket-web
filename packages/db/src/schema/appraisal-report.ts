import { date, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { staff, users } from "./identity.js";

// A written appraisal of one applicant, for colleagues to read before deciding
// — e.g. from a credit bureau report when no bank account could be linked.
//
// Staff-only: never returned by a customer endpoint (`verification_note` is the
// text applicants see). Append-only: a correction is a new row, so what a
// decision was based on stays readable. Advisory: it changes no status or limit.
export const appraisalReports = pgTable(
  "appraisal_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    recommendation: text("recommendation").notNull(), // 'proceed' | 'hold' | 'decline'
    // Where the facts came from and who wrote it up.
    source: text("source").notNull(),
    reportDate: date("report_date").notNull(),
    findings: text("findings").notNull(),
    nextSteps: text("next_steps"),
    createdByStaffId: uuid("created_by_staff_id").notNull().references(() => staff.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("appraisal_reports_user_idx").on(t.userId, t.createdAt)],
);
