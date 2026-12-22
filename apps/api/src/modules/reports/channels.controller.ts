import { Controller, Get, Header, Headers, Inject, Logger, Post, Req, UnauthorizedException, UseGuards } from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";
import { Roles } from "../../common/decorators/roles.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { google, metaAds, type Feed } from "./channels";

@Controller("campaigns")
export class ChannelsController {
  private readonly log=new Logger("Channels");
  constructor(@Inject(DB) private readonly db:Db) {}

  @Post("support")
  async support(@Req() req:{rawBody?:Buffer}, @Headers("x-tawk-signature") signature:string) {
    const secret=process.env.TAWK_WEBHOOK_SECRET;
    if(!secret || !req.rawBody || !/^[0-9a-f]{40}$/.test(signature ?? "")) throw new UnauthorizedException();
    const digest=createHmac("sha1",secret).update(req.rawBody).digest();
    if(!timingSafeEqual(digest,Buffer.from(signature,"hex"))) throw new UnauthorizedException();
    const {event}=JSON.parse(req.rawBody.toString());
    if(!["chat:start","chat:end","ticket:create"].includes(event)) return;
    await this.db.execute(sql`insert into support_metrics(signature,event) values(${signature},${event}) on conflict do nothing`);
  }

  @Get("channels")
  @Header("Cache-Control","private, no-store")
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("admin","super_admin")
  async channels() {
    const failed=(feed:string)=>(e:unknown):Feed=>{
      const reason=(e instanceof Error ? e.message : String(e)).slice(0,200);
      this.log.warn(feed+" report failed: "+reason);
      return {state:"Connection error — "+reason,metrics:{}};
    };
    const [ga,ads,[site],[support]]=await Promise.all([
      google().catch(failed("Google Analytics")),metaAds().catch(failed("Meta Ads")),
      this.db.execute(sql`select count(distinct visitor)::int as "Browsers",
        count(distinct visitor) filter(where source in ('facebook','instagram'))::int as "Meta referrals",
        count(distinct visitor) filter(where source='google')::int as "Google referrals",
        count(distinct visitor) filter(where event='chat')::int as "Chat opened",
        count(distinct visitor) filter(where event='cart')::int as "Added to cart",
        count(distinct visitor) filter(where event='checkout')::int as "Reached checkout",
        count(*) filter(where event='submission')::int as "Credit submissions",
        count(*) filter(where event='order')::int as "Orders placed",
        count(*) filter(where o.status='delivered')::int as "Completed orders",
        count(sent_at)::int as "Meta server purchases accepted",
        count(*) filter(where o.status='delivered' and browser_id is not null and sent_at is null)::int as "Awaiting Meta receipt"
        from campaign_events e left join orders o on e.event='order' and e.reference=o.id
        where recorded_at>=now()-interval '30 days'`),
      this.db.execute(sql`select count(*) filter(where event='chat:start')::int as "Chats started",
        count(*) filter(where event='chat:end')::int as "Chats ended",
        count(*) filter(where event='ticket:create')::int as "New tickets"
        from support_metrics where recorded_at>=now()-interval '30 days'`)
    ]);
    return {site:{state:"Website",metrics:site},ga,ads,
      purchaseConfigured:Boolean(process.env.META_CAPI_TOKEN),
      support:{state:process.env.TAWK_WEBHOOK_SECRET ? (Object.values(support).some(Number) ? "Receiving events" : "Awaiting events") : "Not connected",
        metrics:process.env.TAWK_WEBHOOK_SECRET ? support : {}}};
  }
}
