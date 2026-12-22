import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";

type Sale = { reference:string; completed:number; subtotal:string; browser_id:string; browser_agent:string };

export function saleId(reference:string) {
  return createHash("sha256").update("fm-sale-" + reference).digest("hex");
}

export function purchase(sale: Sale) {
  return {
    event_name: "Purchase",
    event_id: saleId(sale.reference),
    event_time: Number(sale.completed),
    event_source_url: "https://www.farmermarket.ng/checkout",
    action_source: "website",
    user_data: { fbp: sale.browser_id, client_user_agent: sale.browser_agent },
    custom_data: { currency:"NGN", value:Number(sale.subtotal)/100 }
  };
}

@Injectable()
export class PurchaseReporter implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(@Inject(DB) private readonly db:Db) {}

  onModuleInit() {
    if (!process.env.META_CAPI_TOKEN) return;
    this.timer = setInterval(() => void this.flush(), 60000);
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  async flush() {
    const token = process.env.META_CAPI_TOKEN;
    if (!token || this.busy) return;
    this.busy = true;
    try {
      await this.db.execute(sql`update campaign_events set browser_id=null,browser_agent=null
        where browser_id is not null and recorded_at < now()-interval '30 days'`);
      // Lease a small batch so concurrent workers cannot report the same sale.
      const batch = await this.db.execute<Sale>(sql`
        with ready as (
          select e.reference, floor(extract(epoch from o.delivered_at)) as completed, o.subtotal_kobo as subtotal
          from campaign_events e join orders o on o.id=e.reference
          where e.event='order' and e.browser_id is not null and e.sent_at is null
          and o.status='delivered' and o.delivered_at between now()-interval '6 days' and now()
          and (e.retry_at is null or e.retry_at<=now()) and e.attempts<12
          order by o.delivered_at limit 10 for update of e skip locked
        )
        update campaign_events e set retry_at=now()+interval '15 minutes',attempts=attempts+1
        from ready r where e.reference=r.reference and e.event='order'
        returning e.reference, e.browser_id, e.browser_agent, r.completed, r.subtotal`);
      for (const row of batch) {
        const response = await fetch("https://graph.facebook.com/v25.0/288152013049834/events", {
          method:"POST", headers: {Authorization:"Bearer "+token,"Content-Type":"application/json"},
          body: JSON.stringify({data:[purchase(row)]}), signal:AbortSignal.timeout(8000)
        }).catch(()=>null);
        if (!response?.ok || (await response.json() as {events_received?:number}).events_received !== 1) continue;
        await this.db.execute(sql`update campaign_events set sent_at=now(),browser_id=null,browser_agent=null
          where event='order' and reference=${row.reference}`);
      }
    } catch { Logger.warn("Unable to finish purchase reporting", "PurchaseReporter"); }
    finally { this.busy=false; }
  }
}
