import "reflect-metadata";
import { describe,it,expect,vi,afterEach } from "vitest";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import type { Db } from "@farmermarket/db";
import { PurchaseReporter } from "./purchase-reporter";
import { ChannelsController } from "./channels.controller";
import { CampaignController } from "./campaign.controller";
import { google } from "./channels";

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
describe("channel reporting",()=>{
  it("deduplicates signed support events and sends only delivered purchases",async()=>{
    const pg=new PGlite();
    try {
      for(const migration of ["0035_campaign_events","0036_channel_reports"])
        await pg.exec(readFileSync("../../packages/db/migrations/"+migration+".sql","utf8"));
      await pg.exec(`create table orders(id uuid, user_id uuid, placed_at timestamptz, delivered_at timestamptz, status text, subtotal_kobo bigint,total_kobo bigint);
        insert into orders select gen_random_uuid(),gen_random_uuid(),now(),now(),s,875000,900000 from unnest(array['pending_approval','cancelled','delivered']) as s;`);
      const driver=drizzle(pg);
      const db={execute:async (stmt:Parameters<typeof driver.execute>[0])=>(await driver.execute(stmt)).rows} as unknown as Db;
      vi.stubEnv("META_CAPI_TOKEN","test");
      vi.stubEnv("META_ADS_READ_TOKEN","");
      vi.stubEnv("GA4_SERVICE_ACCOUNT_JSON","");
      vi.stubEnv("TAWK_WEBHOOK_SECRET","test");
      const fetchMock=vi.fn(async (_url:string,_init:RequestInit)=>new Response(JSON.stringify({events_received:1})));
      vi.stubGlobal("fetch",fetchMock);
      const channels=new ChannelsController(db);
      const body={rawBody:Buffer.from('{"event":"chat:start"}')};
      await expect(channels.support(body,"invalid")).rejects.toThrow();
      const signature=createHmac("sha1","test").update(body.rawBody).digest("hex");
      await channels.support(body,signature);
      await channels.support(body,signature);
      const campaign=new CampaignController(db);
      const orders=await pg.query<{id:string;user_id:string}>("select id,user_id from orders");
      for(const row of orders.rows) {
        await campaign.conversion("test-browser",{userId:row.user_id} as never,{event:"order",order:row.id,browser:"fb.1.12345.12345",source:"facebook",campaign:"sample",visitor:row.user_id});
      }
      const who={userId:orders.rows[2].user_id} as never;
      const input={visitor:orders.rows[2].user_id};
      await expect(campaign.purchases(who,input)).resolves.toEqual([]);
      const reporter=new PurchaseReporter(db);
      await reporter.flush();
      await reporter.flush();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const event=JSON.parse(String(fetchMock.mock.calls[0][1].body)).data[0];
      expect(event.event_name).toBe("Purchase");
      expect(event.custom_data).toEqual({currency:"NGN",value:8750});
      const report=await channels.channels();
      expect(report.support.metrics["Chats started"]).toBe(1);
      expect(report.site.metrics["Meta server purchases accepted"]).toBe(1);
      expect(report.site.metrics["Orders placed"]).toBe(3);
      await pg.exec("update campaign_events set sent_at=null,attempts=0,browser_id=null");
      await expect(campaign.purchases(who,input)).resolves.toMatchObject([{value:8750}]);
      await expect(campaign.purchases({userId:orders.rows[1].user_id} as never,input)).resolves.toEqual([]);
      await campaign.withdraw(input);
      await expect(campaign.purchases(who,input)).resolves.toEqual([]);
    } finally {await pg.close()}
  },30000);

  it("says why Google Analytics failed, without ever quoting the key",async()=>{
    const {privateKey}=generateKeyPairSync("rsa",{modulusLength:2048});
    const key=privateKey.export({type:"pkcs8",format:"pem"}).toString();
    vi.stubEnv("GA4_SERVICE_ACCOUNT_JSON",JSON.stringify({client_email:"sa@x.iam.gserviceaccount.com",private_key:key}));
    vi.stubGlobal("fetch",vi.fn(async (url:string)=>url.includes("oauth2")
      ? new Response(JSON.stringify({access_token:"t"}))
      : new Response(JSON.stringify({error:{message:"Google Analytics Data API has not been used in project 1 before or it is disabled."}}),{status:403})));
    await expect(google()).rejects.toThrow(/analyticsdata\.googleapis\.com 403: Google Analytics Data API has not been used/);

    vi.stubEnv("GA4_SERVICE_ACCOUNT_JSON",'{"private_key":"-----BEGIN SECRET-----abc');
    const err=await google().catch((e:Error)=>e);
    expect(String(err)).toMatch(/not valid JSON/);
    expect(String(err)).not.toContain("SECRET");
  });
});
