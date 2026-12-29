import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { appraisalReports, auditLogs, staff, users, type Db } from "@farmermarket/db";
import { createTestDb, type TestDb } from "../../test/test-db";
import { CustomersService } from "../customers/customers.service";
import { AppraisalReportsService, createAppraisalReportSchema } from "./appraisal-reports.service";

const report = {
  recommendation: "hold" as const,
  source: "Credit bureau report",
  reportDate: "2026-12-01",
  findings: "One open loan in arrears.",
};

describe("Appraisal reports (real Postgres)", () => {
  let t: TestDb;
  let db: Db;
  let reports: AppraisalReportsService;
  let staffId: string;
  let userId: string;

  beforeAll(async () => {
    t = await createTestDb();
    db = t.db;
    reports = new AppraisalReportsService(db);
    [{ id: staffId }] = await db
      .insert(staff)
      .values({ email: "credit@example.com", passwordHash: "x", fullName: "Chi Credit", role: "credit" })
      .returning({ id: staff.id });
    [{ id: userId }] = await db.insert(users).values({ phone: "2348033333333", fullName: "Test Applicant" }).returning({ id: users.id });
  });
  afterAll(() => t.close());

  it("keeps every report, newest first, with who wrote it", async () => {
    await reports.create(staffId, userId, report);
    const { items } = await reports.create(staffId, userId, { ...report, recommendation: "proceed", nextSteps: "Collect a payslip." });
    expect(items.map((r) => r.recommendation)).toEqual(["proceed", "hold"]);
    expect(items[0]).toMatchObject({ createdBy: "Chi Credit", nextSteps: "Collect a payslip.", reportDate: "2026-12-01" });
  });

  it("audits the report without copying its credit details", async () => {
    const rows = await db.select().from(auditLogs).where(eq(auditLogs.action, "customer.appraisal_report_added"));
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("arrears");
  });

  it("404s for an unknown applicant", async () => {
    await expect(reports.create(staffId, "00000000-0000-4000-8000-000000000000", report)).rejects.toThrow("Applicant not found");
  });

  it("rejects an unknown recommendation or a blank finding", () => {
    expect(createAppraisalReportSchema.safeParse({ ...report, recommendation: "approve" }).success).toBe(false);
    expect(createAppraisalReportSchema.safeParse({ ...report, findings: "   " }).success).toBe(false);
  });

  it("is erased with the customer", async () => {
    const out = await new CustomersService(db).remove(userId, staffId);
    expect(out.outcome).toBe("purged");
    expect(await db.select().from(appraisalReports).where(eq(appraisalReports.userId, userId))).toHaveLength(0);
  });
});
