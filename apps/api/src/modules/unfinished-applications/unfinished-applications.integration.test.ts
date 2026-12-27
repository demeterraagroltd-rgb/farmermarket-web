import "reflect-metadata";
import { BulkSmsNigeriaSender } from "../integrations/sms/bulksmsnigeria.sms";
import { SmsDeliveryService } from "./sms-delivery.service";
import { SmsPreviewService } from "./sms-preview.service";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { applicantProfiles, auditLogs, bnplPlans, orders, kycDocuments, kycEvents, staff, users, type Db } from "@farmermarket/db";
import { createTestDb, type TestDb } from "../../test/test-db";
import { UnfinishedApplicationsService } from "./unfinished-applications.service";

const COMPLETE = {
  dateOfBirth: "1990-01-01", bvnHash: "x", nin: "12345678901", residentialAddress: { street: "x" },
  stateOfOrigin: "Lagos", lgaOfOrigin: "Ikeja", employmentType: "Private", employer: "Acme",
  jobTitle: "Clerk", netMonthlySalaryKobo: 100n,
};

describe("unfinished applications (real Postgres)", () => {
  let t: TestDb;
  let db: Db;
  let staffId: string;
  let service: UnfinishedApplicationsService;
  let n = 0;
  const send = vi.fn();

  const seed = async (profile: Partial<typeof applicantProfiles.$inferInsert> = {}, deactivatedAt?: Date) => {
    const phone = `0803000${String(++n).padStart(4, "0")}`;
    const [u] = await db.insert(users).values({ phone, fullName: "Ada", deactivatedAt }).returning();
    await db.insert(applicantProfiles).values({ userId: u.id, fullName: "Ada", phone, email: `a${n}@example.test`, ...profile });
    return u.id;
  };

  beforeAll(async () => {
    t = await createTestDb();
    db = t.db;
    const [s] = await db.insert(staff)
      .values({ email: "s@example.test", passwordHash: "x", fullName: "Staff", role: "admin" }).returning();
    staffId = s.id;
  });
  afterAll(() => t.close());
  beforeEach(async () => {
    await db.delete(auditLogs);
    await db.delete(kycDocuments);
    await db.delete(kycEvents);
    await db.delete(applicantProfiles);
    await db.delete(orders);
    await db.delete(users);
    send.mockReset().mockResolvedValue(true);
    service = new UnfinishedApplicationsService(db, { send } as never);
  });

  it("sends approved recipients once, rechecks progress, and reconciles actual costs", async () => {
    const updatedAt = new Date(Date.now() - 86400000 * 2);
    await seed({ updatedAt });
    const stopped = await seed({ updatedAt });
    const preview = new SmsPreviewService(db);
    const sender = new BulkSmsNigeriaSender({ apiToken: "test", senderId: "Farmer" });
    const send = vi.spyOn(sender, "sendTracked").mockResolvedValue({ messageId: "abc", costKobo: 649 });
    vi.spyOn(sender, "delivery").mockResolvedValue("delivered");
    const svc = new SmsDeliveryService(db, preview, sender);
    const at = new Date(Date.now() + 60000);
    const { recipients } = await preview.evaluate(false, at);
    await svc.schedule(at, recipients);
    await expect(svc.schedule(at, recipients)).rejects.toThrow("Already scheduled");
    await svc.dispatch();
    expect(send).not.toHaveBeenCalled();
    await db.update(applicantProfiles).set({ verificationStatus: "submitted" }).where(eq(applicantProfiles.userId, stopped));
    const clock = vi.spyOn(Date, "now").mockReturnValue(+at);
    try {
      await Promise.all([svc.dispatch(+at), new SmsDeliveryService(db, preview, sender).dispatch(+at)]);
      await svc.dispatch(+at);
      expect(send).toHaveBeenCalledTimes(1);
      const report = await svc.report(true);
      expect(report.actualKobo).toBe(649);
      expect(report.rows.map(r => r.state).sort()).toEqual(["delivered", "skipped"]);
    } finally { clock.mockRestore(); }
  });

  it("shares edited preview wording without changing the original or recording delivery", async () => {
    const preview = new SmsPreviewService(db);
    await expect(preview.saveDraft(staffId, "otp", "test")).rejects.toThrow();
    await expect(preview.saveDraft(staffId, "id", "x".repeat(161))).rejects.toThrow();
    await preview.saveDraft(staffId, "id", "Farmer Market: Please finish your application.");
    const plan = await preview.run();
    expect(plan.templates.id).toContain("Please finish");
    expect(plan.defaults.id).toContain("Upload one");
    expect(plan.used).toBe(0);
  });

  it("previews read-only and records only one simulation across retries", async () => {
    const now = new Date();
    const updatedAt = new Date(+now - 30 * 3600000);
    const eligible = await seed({ ...COMPLETE, updatedAt });
    await seed({ verificationStatus: "submitted", updatedAt });
    await seed({ updatedAt }, now);
    const blocked = await seed({ updatedAt });
    await service.markDoNotEmail(blocked, staffId);
    const preview = new SmsPreviewService(db);
    const result = await preview.run(false, now);
    expect(result.rows).toMatchObject([{ template: "id", firstName: "Ada" }]);
    expect(JSON.stringify(result)).not.toContain(eligible);
    expect((await preview.run(true, now)).rows).toEqual(result.rows);
    expect(await preview.run(true, now)).toMatchObject({ rows: [], used: 698 });
    expect(send).not.toHaveBeenCalled();
    await db.update(applicantProfiles).set({ verificationStatus: "submitted" }).where(eq(applicantProfiles.userId, eligible));
    expect((await preview.run(false, new Date(+now + 72 * 3600000))).rows).toEqual([]);
  });

  it("lists only people who never submitted, and never emails by itself", async () => {
    const id = await seed();
    await seed({ verificationStatus: "submitted" });
    await seed({ verificationStatus: "needs_more_info" });
    await seed({ verificationStatus: "verified" });
    await seed({}, new Date());
    expect((await service.list()).map((a) => a.userId)).toEqual([id]);
    expect(send).not.toHaveBeenCalled();
  });

  it("shows what each person still has to give us", async () => {
    const id = await seed({ ...COMPLETE, employer: " " });
    expect((await service.list())[0].missing).toEqual(["your employer", expect.stringContaining("photo ID")]);
    await db.update(applicantProfiles).set({ employer: "Acme" }).where(eq(applicantProfiles.userId, id));
    await db.insert(kycDocuments).values({ userId: id, kind: "passport", cloudinaryPublicId: "x" });
    expect((await service.list())[0].missing).toEqual([]);
  });

  it("emails the one person chosen, records who sent it, and won't repeat it the same day", async () => {
    const id = await seed();
    await seed();
    await service.sendEmail(id, staffId);
    await expect(service.sendEmail(id, staffId)).rejects.toThrow("last 24 hours");
    expect(send).toHaveBeenCalledTimes(1);
    const email = send.mock.calls[0][0];
    expect(email.subject).toBe("Your Farmer Market application is saved");
    // The header and the footer must name the same inbox.
    expect(email.replyTo).toBe("admin@demeterra.ng");
    expect(email.html).toContain("admin@demeterra.ng");
    expect(email.html).not.toContain("admin@farmermarket.ng");
    expect(await db.select().from(auditLogs)).toMatchObject([{ targetId: id, actorStaffId: staffId }]);
  });

  it("rechecks order history before sending from a stale page", async () => {
    const userId = await seed({ verificationStatus: "verified" });
    const [plan] = await db.insert(bnplPlans).values({ name: "Test", durationMonths: 1 }).returning();
    await db.insert(orders).values({ userId, bnplPlanId: plan.id, subtotalKobo: 100n, totalKobo: 100n });
    expect(await service.list(undefined, true)).toHaveLength(0);
    await expect(service.sendEmail(userId, staffId, true)).rejects.toThrow("ordered");
    expect(send).not.toHaveBeenCalled();
  });

  it("only offers shopping help to verified customers without orders", async () => {
    const id = await seed({ verificationStatus: "verified" });
    const pending = await seed({ verificationStatus: "submitted" });
    expect((await service.list(undefined, true)).map(p => p.userId)).toEqual([id]);
    await expect(service.sendEmail(pending, staffId, true)).rejects.toThrow();
    await service.sendEmail(id, staffId, true);
    expect(send.mock.calls[0][0].html).toContain("/marketplace");
  });

  it("uses the 'almost done' email only when the profile and ID are ready", async () => {
    const id = await seed(COMPLETE);
    await db.insert(kycDocuments).values({ userId: id, kind: "passport", cloudinaryPublicId: "x" });
    await service.sendEmail(id, staffId);
    expect(send.mock.calls[0][0].subject).toContain("almost done");
  });

  it("sends once on a double click", async () => {
    const id = await seed();
    const results = await Promise.allSettled([service.sendEmail(id, staffId), service.sendEmail(id, staffId)]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("refuses when they've submitted since, have no email, or asked not to be emailed", async () => {
    await expect(service.sendEmail(await seed({ verificationStatus: "submitted" }), staffId)).rejects.toThrow("submitted");
    await expect(service.sendEmail(await seed({ email: null }), staffId)).rejects.toThrow("no email address");
    const id = await seed();
    await service.markDoNotEmail(id, staffId);
    await expect(service.sendEmail(id, staffId)).rejects.toThrow("asked not to be emailed");
    expect(send).not.toHaveBeenCalled();
  });

  it("records nothing when the email isn't accepted, so staff can try again", async () => {
    const id = await seed();
    send.mockResolvedValueOnce(false);
    await expect(service.sendEmail(id, staffId)).rejects.toThrow("wasn't accepted");
    expect((await service.list())[0].timesEmailed).toBe(0);
    await expect(service.sendEmail(id, staffId)).resolves.toEqual({ sent: true });
  });

  it("counts reminders sent and who submitted after getting one", async () => {
    expect(await service.results()).toEqual({ emailsSent: 0, peopleEmailed: 0, submittedAfter: 0 });
    const hour = 3600000;
    const at = (hoursAgo: number) => new Date(Date.now() - hoursAgo * hour);
    const emailed = (targetId: string, hoursAgo: number, firstOrder = false) =>
      db.insert(auditLogs).values({ action: "application.unfinished_emailed", targetType: "user", targetId, metadata: { firstOrder }, createdAt: at(hoursAgo) });
    const submitted = (userId: string, hoursAgo: number) =>
      db.insert(kycEvents).values({ userId, toStatus: "submitted", createdAt: at(hoursAgo) });

    // Two reminders, then submitted twice (sent back once): one person.
    const finished = await seed({ verificationStatus: "submitted" });
    await emailed(finished, 72);
    await emailed(finished, 40);
    await submitted(finished, 30);
    await submitted(finished, 10);
    // Reminded, still unfinished.
    await emailed(await seed(), 5);
    // Submitted without a reminder.
    await submitted(await seed({ verificationStatus: "submitted" }), 5);
    // Submitted before a shopping-help email, which isn't a reminder.
    const customer = await seed({ verificationStatus: "verified" });
    await submitted(customer, 50);
    await emailed(customer, 5, true);

    expect(await service.results()).toEqual({ emailsSent: 3, peopleEmailed: 2, submittedAfter: 1 });
  });
});
