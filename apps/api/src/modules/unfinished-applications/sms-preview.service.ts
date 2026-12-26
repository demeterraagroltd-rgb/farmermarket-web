import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { applicantProfiles as p, auditLogs, kycDocuments, orders, users, type Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";
import { ID_DOC_KINDS, missingProfileFields } from "../kyc/requirements";
import { CAP, RATE, validTemplate, smsName, planSms, templates, type Entry, type Candidate } from "./sms-preview";

const ACTION = "application.sms_preview";
const STOP = "application.do_not_sms";

@Injectable()
export class SmsPreviewService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async saveDraft(staffId: string, key: string, body: unknown) {
    if (!Object.hasOwn(templates, key) || typeof body !== "string" || !validTemplate(body)) {
      throw new BadRequestException("Choose a valid message and use up to 160 plain SMS characters.");
    }
    await this.db.insert(auditLogs).values({
      action: "application.sms_draft", targetType: "sms_template", targetId: key,
      actorStaffId: staffId, metadata: { body: body.trim() },
    });
    return { saved: true };
  }

  async run(record = false, now = new Date()) {
    const { recipients, ...preview } = await this.evaluate(record, now);
    return preview;
  }

  // Internal only. The public preview never exposes full phone numbers.
  async evaluate(record = false, now = new Date()) {
    return this.db.transaction(async tx => {
      // Serialize scheduled simulations across instances and retries.
      if (record) await tx.execute(sql`select pg_advisory_xact_lock(hashtext('application.sms_preview'))`);
      const drafts = await tx.selectDistinctOn([auditLogs.targetId], {
        key: auditLogs.targetId, meta: auditLogs.metadata,
      }).from(auditLogs).where(eq(auditLogs.action, "application.sms_draft"))
        .orderBy(auditLogs.targetId, desc(auditLogs.createdAt));
      const messages: Record<string, string> = { ...templates };
      for (const draft of drafts) {
        const body = (draft.meta as { body?: string })?.body;
        if (draft.key && Object.hasOwn(templates, draft.key) && body && validTemplate(body)) messages[draft.key] = body;
      }
      const history = await tx.select({ id: auditLogs.targetId, action: auditLogs.action,
        at: auditLogs.createdAt, meta: auditLogs.metadata }).from(auditLogs)
        .where(inArray(auditLogs.action, [ACTION, STOP, "application.do_not_email"]));
      const excluded = new Set<string>();
      const entries: Entry[] = [];
      for (const row of history) {
        if (!row.id) continue;
        if (row.action !== ACTION) { excluded.add(row.id); continue; }
        const meta = row.meta as Pick<Entry, "cost" | "stage">;
        entries.push({ id: row.id, at: row.at, stage: meta.stage, cost: meta.cost });
      }
      const profiles = await tx.select({
        id: p.userId, phone: users.phone, updatedAt: p.updatedAt, verifiedAt: p.verifiedAt, status: p.verificationStatus,
        fullName: p.fullName, dateOfBirth: p.dateOfBirth, nin: p.nin, bvnHash: p.bvnHash,
        residentialAddress: p.residentialAddress, stateOfOrigin: p.stateOfOrigin, lgaOfOrigin: p.lgaOfOrigin,
        employmentType: p.employmentType, employer: p.employer, jobTitle: p.jobTitle, netMonthlySalaryKobo: p.netMonthlySalaryKobo,
        hasOrder: sql<boolean>`exists(select 1 from ${orders} where ${orders.userId} = ${p.userId})`,
        hasId: sql<boolean>`exists(select 1 from ${kycDocuments} where ${kycDocuments.userId} = ${p.userId}
          and ${inArray(kycDocuments.kind, [...ID_DOC_KINDS])} and ${kycDocuments.status} in ('accepted','pending'))`,
      }).from(p).innerJoin(users, eq(users.id, p.userId)).where(and(isNull(users.deactivatedAt),
        or(eq(p.verificationStatus, "verified"), and(eq(p.verificationStatus, "unverified"), isNull(p.submittedAt)))));
      const candidates: Candidate[] = profiles.filter(r => !excluded.has(r.id)).map(r => ({
        id: r.id, phone: r.phone, updatedAt: r.updatedAt, verifiedAt: r.verifiedAt, verified: r.status === "verified",
        hasOrder: r.hasOrder, step: missingProfileFields(r).length ? "profile" : r.hasId ? "submit" : "id",
      }));
      const { selected, ...summary } = planSms(now, candidates, entries);
      if (record && selected.length) {
        await tx.insert(auditLogs).values(selected.map(r => ({
          action: ACTION, targetType: "user", targetId: r.id, createdAt: now,
          metadata: { stage: r.stage, template: r.template, body: messages[r.template], cost: RATE },
        })));
      }
      const names = new Map(profiles.map(r => [r.id, r.fullName]));
      const phones = new Map(profiles.map(r => [r.id, r.phone]));
      const recipients = selected.map(r => ({
        id: r.id, template: r.template, suffix: r.suffix,
        phone: phones.get(r.id)!.replace(/[ +()-]/g, "").replace(/^0/, "234"),
        body: messages[r.template].replace("{firstName}", smsName(names.get(r.id) ?? null, messages[r.template])),
      }));
      return { recipients, ...summary, mode: "preview", cap: CAP, rate: RATE, templates: messages, defaults: templates, scheduledAt: now,
        rows: selected.map(({ id, suffix, template, stage, due }) => ({ suffix, template, stage, due,
          firstName: smsName(names.get(id) ?? null, messages[template]) })) };
    });
  }
}
