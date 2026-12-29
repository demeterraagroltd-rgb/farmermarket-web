import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { appraisalReports, auditLogs, staff, users, type Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";

export const createAppraisalReportSchema = z.object({
  recommendation: z.enum(["proceed", "hold", "decline"]),
  source: z.string().trim().min(3).max(200),
  reportDate: z.string().date(),
  findings: z.string().trim().min(3).max(4000),
  nextSteps: z.string().trim().max(2000).optional(),
}).strict();
export type CreateAppraisalReportInput = z.infer<typeof createAppraisalReportSchema>;

/** Written appraisals staff leave on an applicant for each other. Advisory: never changes a status or limit. */
@Injectable()
export class AppraisalReportsService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async list(userId: string) {
    const items = await this.db
      .select({
        id: appraisalReports.id,
        recommendation: appraisalReports.recommendation,
        source: appraisalReports.source,
        reportDate: appraisalReports.reportDate,
        findings: appraisalReports.findings,
        nextSteps: appraisalReports.nextSteps,
        createdAt: appraisalReports.createdAt,
        createdBy: staff.fullName,
      })
      .from(appraisalReports)
      .innerJoin(staff, eq(staff.id, appraisalReports.createdByStaffId))
      .where(eq(appraisalReports.userId, userId))
      .orderBy(desc(appraisalReports.createdAt));
    return { items };
  }

  async create(staffId: string, userId: string, input: CreateAppraisalReportInput) {
    const [user] = await this.db.select({ id: users.id }).from(users).where(eq(users.id, userId)).limit(1);
    if (!user) throw new NotFoundException("Applicant not found");
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(appraisalReports)
        .values({ ...input, nextSteps: input.nextSteps || null, userId, createdByStaffId: staffId })
        .returning({ id: appraisalReports.id });
      // The audit row points at the report; it doesn't copy credit details,
      // because audit logs outlive an erased customer.
      await tx.insert(auditLogs).values({
        actorStaffId: staffId,
        action: "customer.appraisal_report_added",
        targetType: "user",
        targetId: userId,
        metadata: { reportId: row.id },
      });
    });
    return this.list(userId);
  }
}
