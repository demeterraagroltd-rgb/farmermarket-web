import "reflect-metadata";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { applicantProfiles, auditLogs, kycDocuments, staff, users, type Db } from "@farmermarket/db";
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
    await db.delete(applicantProfiles);
    await db.delete(users);
    send.mockReset().mockResolvedValue(true);
    service = new UnfinishedApplicationsService(db, { send } as never);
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

  it("uses the 'almost done' email once an ID is uploaded", async () => {
    const id = await seed();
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
});
