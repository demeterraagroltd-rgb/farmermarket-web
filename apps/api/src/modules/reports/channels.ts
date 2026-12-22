import { createSign } from "node:crypto";

type Metrics = Record<string,string | number>;
export type Breakdown = Array<{name:string; users:number; sessions:number}>;
export type Feed = {state:string; metrics:Metrics; breakdowns?:Record<string,Breakdown>};
const missing:Feed = {state:"Not connected",metrics:{}};

type GoogleReport = {rows?:Array<{dimensionValues?:Array<{value:string}>;metricValues:Array<{value:string}>}>};
type Action = {action_type:string;value:string};
type AdsReport = {data:Array<{account_currency:string;spend:string;impressions:string;reach:string;clicks:string;actions?:Action[];action_values?:Action[]}>};
async function request<T>(url:string, init: RequestInit) {
  const res=await fetch(url,{...init,signal:AbortSignal.timeout(6000)});
  if(!res.ok) {
    // Keep the provider's own reason ("API not enabled", "permission denied"…)
    // so staff can see why. Provider error bodies carry no credentials.
    const body=await res.json().catch(()=>null) as {error?:string | {message?:string};error_description?:string} | null;
    const reason=typeof body?.error==="object" ? body.error.message : body?.error_description ?? body?.error;
    throw new Error(new URL(url).hostname+" "+res.status+(reason ? ": "+reason : ""));
  }
  return res.json() as Promise<T>;
}

/** Credentials never reach an error message: JSON.parse would quote the key. */
function serviceAccount(credentials:string):{client_email:string;private_key:string} {
  let parsed:{client_email?:string;private_key?:string};
  try { parsed=JSON.parse(credentials); } catch { throw new Error("GA4_SERVICE_ACCOUNT_JSON is not valid JSON"); }
  if(!parsed.client_email || !parsed.private_key) throw new Error("GA4_SERVICE_ACCOUNT_JSON has no client_email or private_key");
  return {client_email:parsed.client_email,private_key:parsed.private_key};
}

export async function google():Promise<Feed> {
  const credentials=process.env.GA4_SERVICE_ACCOUNT_JSON;
  if(!credentials) return missing;
  const {client_email,private_key}=serviceAccount(credentials);
  const encode=(value:object)=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat=Math.floor(Date.now()/1000);
  const aud="https://oauth2.googleapis.com/token";
  const jwt=encode({alg:"RS256",typ:"JWT"})+"."+encode({iss:client_email,scope:"https://www.googleapis.com/auth/analytics.readonly",aud,iat,exp:iat+3600});
  let signature:string;
  try { signature=createSign("RSA-SHA256").update(jwt).sign(private_key,"base64url"); }
  catch { throw new Error("private_key in GA4_SERVICE_ACCOUNT_JSON could not be read"); }
  const auth=await request<{access_token:string}>(aud,{method:"POST",body:new URLSearchParams({
    grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:jwt+"."+signature
  })});
  const run=(name:string,body:object)=>request<GoogleReport>("https://analyticsdata.googleapis.com/v1beta/properties/551206665:"+name,{
    method:"POST",headers:{Authorization:"Bearer "+auth.access_token,"Content-Type":"application/json"},
    body:JSON.stringify(body)
  });
  const scope={dateRanges:[{startDate:"29daysAgo",endDate:"today"}],
    dimensionFilter:{filter:{fieldName:"hostName",inListFilter:{values:["farmermarket.ng","www.farmermarket.ng"]}}}};
  // Top 10 by active users over the same 30 days and hosts as the totals.
  const top=(dimension:string)=>run("runReport",{...scope,dimensions:[{name:dimension}],
    metrics:[{name:"activeUsers"},{name:"sessions"}],orderBys:[{metric:{metricName:"activeUsers"},desc:true}],limit:10})
    .then(r=>(r.rows||[]).map(row=>({name:row.dimensionValues?.[0]?.value || "(not set)",
      users:Number(row.metricValues[0]?.value ?? 0),sessions:Number(row.metricValues[1]?.value ?? 0)})));
  const [report,live,countries,cities,sources]=await Promise.all([
    run("runReport",{...scope,
      metrics:["activeUsers","sessions","screenPageViews","eventCount","engagedSessions"].map(name=>({name}))}),
    run("runRealtimeReport",{metrics:[{name:"activeUsers"}]}),
    top("country"),top("city"),top("sessionSourceMedium")
  ]);
  const values=report.rows?.[0]?.metricValues || [];
  const metrics:Metrics={"Active now · property, 30 min":live.rows?.[0]?.metricValues?.[0]?.value ?? 0};
  ["Active users","Sessions","Page views","Events","Engaged sessions"].forEach((key,i)=>metrics[key]=values[i]?.value ?? 0);
  return {state:"Connected",metrics,breakdowns:{Countries:countries,Cities:cities,"Traffic sources":sources}};
}

export async function metaAds():Promise<Feed> {
  const token=process.env.META_ADS_READ_TOKEN;
  if(!token) return missing;
  const params=new URLSearchParams({date_preset:"last_30d",fields:"account_currency,spend,impressions,reach,clicks,actions,action_values"});
  const report=await request<AdsReport>("https://graph.facebook.com/v25.0/act_228963031960349/insights?"+params,{headers:{Authorization:"Bearer "+token}});
  const row=report.data?.[0];
  if(!row) return {state:"No activity",metrics:{}};
  const get=(key:string,field:"actions"|"action_values"="actions")=>row[field]?.find((a:{action_type:string})=>a.action_type==="offsite_conversion.fb_pixel_"+key)?.value ?? 0;
  return {state:"Connected",metrics:{
    Spend:row.account_currency+" "+row.spend,Impressions:row.impressions,Reach:row.reach,Clicks:row.clicks,
    "Product views":get("view_content"),"Cart adds":get("add_to_cart"),"Checkouts":get("initiate_checkout"),
    Purchases:get("purchase"),"Purchase value":row.account_currency+" "+get("purchase","action_values")
  }};
}
