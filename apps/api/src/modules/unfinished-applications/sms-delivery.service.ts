import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { auditLogs, type Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";
import { SMS_SENDER, type SmsSender } from "../integrations/sms/sms.types";
import { BulkSmsNigeriaSender } from "../integrations/sms/bulksmsnigeria.sms";
import { SmsPreviewService } from "./sms-preview.service";
import { CAP, RATE, lagosMonth, singlePage } from "./sms-preview";

// One approved slot on the existing Render API only. No recurring live batches.
const RENDER_SLOT = "2026-12-26T08:15:00Z";
function workerSlot() {
  if (process.env.NODE_ENV === "test" || process.env.SMS_APPROVED_WORKER === "false") return NaN;
  if (process.env.RENDER_EXTERNAL_HOSTNAME === "farmermarket-api-nsjd.onrender.com") return Date.parse(RENDER_SLOT);
  return process.env.SMS_APPROVED_WORKER === "true" ? Date.parse(process.env.SMS_APPROVED_SLOT ?? "") : NaN;
}

const ACTION = "application.sms_dispatch";
type Recipient = Awaited<ReturnType<SmsPreviewService["evaluate"]>>["recipients"][number];
type State = "scheduled" | "unconfirmed" | "accepted" | "pending" | "delivered" | "failed" | "skipped" | "cancelled";
type Item = {
  key: string; fingerprint: string; suffix: string; template: string; at: number;
  state: State; messageId?: string; costKobo?: number | null; checkedAt?: number; attemptedAt?: number;
  version: number;
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const fingerprint = (r: Recipient) => digest(JSON.stringify([r.id, r.phone, r.template, r.body]));
const reserved = (r: Item) => ["cancelled", "skipped"].includes(r.state) ? 0 : Math.max(RATE, r.costKobo ?? RATE);

@Injectable()
export class SmsDeliveryService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private wake?: NodeJS.Timeout;
  private busy = false;
  private lastRefresh = 0;
  constructor(@Inject(DB) private db: Db, private preview: SmsPreviewService,
    @Inject(SMS_SENDER) private provider: SmsSender) {}

  // The worker cannot create approvals. Only an explicitly staged batch can run.
  onModuleInit() {
    const slot = workerSlot();
    if (!Number.isFinite(slot) || Date.now() >= slot + 86400000) return;
    const tick = async () => {
      if (this.busy) return;

      if (!Number.isFinite(slot) || Date.now() < slot || Date.now() >= slot + 86400000) return;
      this.busy = true;
      try {
        await this.dispatch(slot);
        if (Date.now() - this.lastRefresh > 300000) {
          this.lastRefresh = Date.now();
          await this.report(true, true);
        }
      }
      catch { Logger.error("SMS worker could not complete its check", "SmsDelivery"); }
      finally { this.busy = false; }
    };
    Logger.log("Approved SMS worker armed for " + new Date(slot).toISOString(), "SmsDelivery");
    if (slot > Date.now() && slot - Date.now() < 2147483647) {
      this.wake = setTimeout(tick, slot - Date.now());
      this.wake.unref();
    }
    this.timer = setInterval(tick, 30000);
    this.timer.unref();
    void tick();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  private async ledger(db: Pick<Db, "select">) {
    const rows = await db.select({ meta: auditLogs.metadata }).from(auditLogs).where(eq(auditLogs.action, ACTION));
    const latest = new Map<string, Item>();
    for (const row of rows) {
      const item = row.meta as Item;
      if ((latest.get(item.key)?.version ?? -1) < item.version) latest.set(item.key, item);
    }
    return [...latest.values()];
  }

  private async change(build: (items: Item[]) => Item[]) {
    return this.db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('application.sms_dispatch'))`);
      const updates = build(await this.ledger(tx));
      if (updates.length) await tx.insert(auditLogs).values(updates.map(item => ({
        action: ACTION, targetType: "sms", targetId: item.key, metadata: item,
      })));
      return updates;
    });
  }

  // Internal provisioning only, never exposed as an HTTP endpoint.
  async schedule(at: Date, recipients: Recipient[]) {
    if (+at <= Date.now() || !Number.isFinite(+at) || !recipients.length ||
      new Set(recipients.map(r => r.phone)).size !== recipients.length ||
      recipients.some(r => !["first", "verified", "id", "submit", "final"].includes(r.template)
        || !singlePage(r.body) || !/^234[789]\d{9}$/.test(r.phone))) throw new Error("Invalid batch");
    const month = lagosMonth(at);
    return this.change(items => {
      const batch: Item[] = recipients.map(r => ({
        key: digest(r.id + ":" + (r.template === "id" || r.template === "submit" ? "first" : r.template)),
        fingerprint: fingerprint(r), suffix: r.suffix, template: r.template, at: +at, state: "scheduled", version: 0,
      }));
      if (batch.some(r => items.some(i => i.key === r.key))) throw new Error("Already scheduled");
      if ([...items, ...batch].filter(i => lagosMonth(new Date(i.at)) === month)
        .reduce((sum, i) => sum + reserved(i), 0) > CAP) throw new Error("Budget exceeded");
      return batch;
    });
  }

  async readiness() {
    const slot = workerSlot();
    const report = await this.report();
    const scheduled = (await this.ledger(this.db)).filter(r => r.at === slot && r.state === "scheduled");
    const ready = scheduled.length ? (await this.preview.evaluate(false, new Date(slot))).recipients : [];
    const matches = new Set(ready.map(fingerprint));
    return { enabled: report.enabled, slot: Number.isFinite(slot) ? new Date(slot) : null,
      scheduled: scheduled.length, eligible: scheduled.filter(r => matches.has(r.fingerprint)).length };
  }

  async cancel() {
    await this.change(items => items.filter(i => i.state === "scheduled")
      .map(i => ({ ...i, state: "cancelled", version: i.version + 1 })));
    return this.report();
  }

  private async update(item: Item, patch: Partial<Item>) {
    return this.change(items => items.some(i => i.key === item.key && i.version === item.version)
      ? [{ ...item, ...patch, version: item.version + 1 }] : []);
  }

  async dispatch(slot?: number) {
    if (!(this.provider instanceof BulkSmsNigeriaSender)) return;
    const items = await this.ledger(this.db);
    for (const item of items) {
      const now = Date.now();
      if (slot !== undefined && item.at !== slot) continue;
      if (item.state !== "scheduled" || now < item.at) continue;
      if (now - item.at > 3600000) { await this.update(item, { state: "skipped" }); continue; }
      const current = (await this.preview.evaluate(false, new Date(now))).recipients
        .find(r => fingerprint(r) === item.fingerprint);
      if (!current) { await this.update(item, { state: "skipped" }); continue; }
      // Commit before paid I/O. Unknown outcomes stay reserved and cannot be retried.
      const [claim] = await this.change(all => {
        if (!all.some(r => r.key === item.key && r.state === "scheduled")) return [];
        const used = all.filter(r => lagosMonth(new Date(r.at)) === lagosMonth(new Date(now)))
          .reduce((sum, r) => sum + reserved(r), 0);
        return [{ ...item, state: used > CAP ? "skipped" : "unconfirmed", attemptedAt: now, version: 1 }];
      });
      if (!claim || claim.state !== "unconfirmed") continue;
      try {
        const receipt = await this.provider.sendTracked(current.phone, current.body);
        await this.update(claim, { ...receipt, state: "accepted" });
      } catch { Logger.warn("SMS acceptance unconfirmed. No retry.", "SmsDelivery"); }
    }
  }

  async report(refresh = false, recentOnly = false) {
    let errors = 0;
    if (refresh && this.provider instanceof BulkSmsNigeriaSender) {
      const sender = this.provider;
      const pending = (await this.ledger(this.db)).filter(r => (!recentOnly || Date.now() - r.at < 86400000) && r.messageId && ["accepted","pending"].includes(r.state));
      for (let i = 0; i < pending.length; i += 4) {
        await Promise.all(pending.slice(i, i + 4).map(async r => {
          try { await this.update(r, { state: await sender.delivery(r.messageId!), checkedAt: Date.now() }); }
          catch { errors++; }
        }));
      }
    }
    const rows = (await this.ledger(this.db)).map(({ key, fingerprint, version, ...row }) => row);
    return { rows, errors, actualKobo: rows.reduce((sum, r) => sum + (r.costKobo ?? 0), 0),
      missing: rows.filter(r => r.attemptedAt && r.costKobo == null).length,
      enabled: !!this.timer && Date.now() < workerSlot() + 86400000 && this.provider instanceof BulkSmsNigeriaSender };
  }
}
