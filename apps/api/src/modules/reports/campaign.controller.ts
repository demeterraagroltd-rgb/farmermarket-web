import { saleId } from "./purchase-reporter";
import { Body, Header, Headers, Controller, Get, Inject, Post, UseGuards } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";
import { CustomerJwtAuthGuard } from "../../common/guards/customer-jwt-auth.guard";
import { CurrentUser, type AuthenticatedUser } from "../../common/decorators/current-user.decorator";
import { JwtAuthGuard } from "../../common/guards/jwt-auth.guard";
import { RolesGuard } from "../../common/guards/roles.guard";
import { Roles } from "../../common/decorators/roles.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";

const attribution = z.object({
  visitor: z.string().uuid(),
  source: z.enum(["facebook","instagram","google","other"]),
  campaign: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
});
const step = attribution.extend({ event: z.enum(["visit","product","cart","checkout","apply","chat"]) });
const conversion = attribution.extend({ event: z.enum(["order","submission"]), order: z.string().uuid().optional(), browser: z.string().max(100).regex(/^fb\.\d+\.\d+\.\d+$/).optional() });

@Controller("campaigns")
export class CampaignController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Post()
  async step(@Body(new ZodValidationPipe(step)) data: z.infer<typeof step>) {
    await this.db.execute(sql`insert into campaign_events(visitor,source,campaign,event)
      values (${data.visitor},${data.source},${data.campaign},${data.event}) on conflict do nothing`);
  }

  @Post("conversion")
  @UseGuards(CustomerJwtAuthGuard)
  async conversion(@Headers("user-agent") agent: string, @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(conversion)) data: z.infer<typeof conversion>) {
    const verified = data.event === "order"
      ? sql`select id from orders where user_id=${user.userId} and id=${data.order ?? null}
          and placed_at > now()-interval '15 minutes'`
      : sql`select user_id from applicant_profiles where user_id=${user.userId}
          and submitted_at > now()-interval '15 minutes'`;
    const browser = process.env.META_CAPI_TOKEN && data.event === "order" && agent ? data.browser : null;
    await this.db.execute(sql`insert into campaign_events(visitor,source,campaign,event,reference,browser_id,browser_agent)
      select ${data.visitor}::uuid,${data.source},${data.campaign},${data.event},ref.id,${browser ?? null}::text,${browser ? agent.slice(0,512) : null}::text
      from (${verified}) as ref(id) on conflict do nothing`);
  }

  // Return only purchases that were opted in and have no server event queued.
  @Post("purchases")
  @Header("Cache-Control","private, no-store")
  @UseGuards(CustomerJwtAuthGuard)
  async purchases(@CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(z.object({visitor:z.string().uuid()}))) data:{visitor:string}) {
    const rows = await this.db.execute<{reference:string; subtotal:string}>(sql`
      select e.reference,o.subtotal_kobo as subtotal from campaign_events e
      join orders o on o.id=e.reference
      where e.visitor=${data.visitor} and e.event='order' and o.user_id=${user.userId}
      and e.browser_id is null and e.sent_at is null and e.attempts=0
      and o.status='delivered' and o.delivered_at between now()-interval '48 hours' and now()
      and e.recorded_at >= now()-interval '7 days'`);
    return Array.from(rows, row=>({eventId:saleId(row.reference),value:Number(row.subtotal)/100}));
  }

  @Post("withdraw")
  async withdraw(@Body(new ZodValidationPipe(z.object({visitor:z.string().uuid()}))) data:{visitor:string}) {
    await this.db.execute(sql`update campaign_events set browser_id=null,browser_agent=null,attempts=12
      where visitor=${data.visitor} and event='order' and sent_at is null`);
  }

  @Get()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles("super_admin","admin")
  async report() {
    return Array.from(await this.db.execute(sql`
      select source,campaign,count(distinct visitor)::int visitors,
        count(*) filter(where event='product')::int products,
        count(*) filter(where event='cart')::int carts,
        count(*) filter(where event='checkout')::int checkouts,
        count(*) filter(where event='apply')::int starts,
        count(*) filter(where event='submission')::int submissions,
        count(*) filter(where event='chat')::int chats,
        count(o.id)::int orders,
        count(distinct e.visitor) filter(where o.id is not null)::int buyers,
        count(*) filter(where o.status='delivered')::int delivered,
        count(distinct o.user_id) filter(where o.status='delivered' and not exists
          (select 1 from orders prior where prior.user_id=o.user_id and prior.status='delivered'
           and prior.placed_at<o.placed_at))::int acquired,
        coalesce(sum(o.total_kobo) filter(where o.status='delivered'),0)/100 as revenue
      from campaign_events e left join orders o on e.event='order' and o.id=e.reference
      where recorded_at >= now()-interval '30 days'
      group by source,campaign order by visitors desc limit 200`));
  }
}
