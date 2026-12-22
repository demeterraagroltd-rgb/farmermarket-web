"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../../../../lib/auth";

type Breakdown = Array<{name:string; users:number; sessions:number}>;
type Feed = { state:string; metrics:Record<string,string | number>; breakdowns?:Record<string,Breakdown> };
type Report = {site:Feed; ga:Feed; ads:Feed; support:Feed; purchaseConfigured:boolean};

function Panel({title,feed,href,detail}:{title:string;feed:Feed;href?:string;detail:string}) {
  const ready = ["Receiving events","Website","Connected"].includes(feed.state);
  return <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-lg font-bold">{title}</h2>
      <span className={"rounded-full px-3 py-1 text-xs font-semibold "+(ready?"bg-emerald-50 text-emerald-800":"bg-amber-50 text-amber-900")}>{feed.state}</span>
    </div>
    <p className="mt-2 text-sm leading-5 text-slate-600">{detail}</p>
    <dl className="mt-4 grid grid-cols-2 gap-4">
      {Object.entries(feed.metrics).map(([key,value])=><div className="border-t border-slate-100 pt-2" key={key}>
        <dt className="text-xs text-slate-600">{key}</dt>
        <dd className="break-words text-lg font-bold">{typeof value==="number"?value.toLocaleString("en-NG"):value}</dd>
      </div>)}
    </dl>
    {href && <a className="mt-4 inline-block text-sm font-semibold text-emerald-800 underline" href={href} target="_blank" rel="noopener noreferrer">Open {title} ↗</a>}
  </section>;
}

function Top({title,rows}:{title:string;rows:Breakdown}) {
  const total = rows.reduce((sum,r)=>sum+r.users,0);
  return <div className="min-w-0">
    <h3 className="mb-2 font-semibold">{title}</h3>
    {!rows.length ? <p className="text-sm text-slate-600">No visits recorded yet.</p> :
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-slate-600"><th className="pb-1 font-medium">Name</th>
          <th className="pb-1 text-right font-medium">Users</th><th className="pb-1 text-right font-medium">Sessions</th></tr></thead>
        <tbody>{rows.map(r=><tr key={r.name} className="border-t border-slate-100">
          <td className="py-1.5 pr-2">
            <span className="block truncate" title={r.name}>{r.name}</span>
            <span className="mt-1 block h-1 rounded bg-emerald-600" style={{width:(total?100*r.users/total:0)+"%"}} />
          </td>
          <td className="py-1.5 text-right tabular-nums">{r.users.toLocaleString("en-NG")}</td>
          <td className="py-1.5 text-right tabular-nums">{r.sessions.toLocaleString("en-NG")}</td>
        </tr>)}</tbody>
      </table>}
  </div>;
}

function Visitors({feed}:{feed:Feed}) {
  return <section className="my-5 rounded-2xl border border-slate-200 bg-white p-5">
    <h2 className="text-lg font-bold">Where visitors come from · Last 30 days</h2>
    <p className="mt-2 text-sm leading-5 text-slate-600">Top 10 from Google Analytics for farmermarket.ng. Location is estimated from each visitor&apos;s IP address. Visitors who decline analytics are only partly counted.</p>
    {feed.breakdowns ? <div className="mt-4 grid gap-6 lg:grid-cols-3">
      {Object.entries(feed.breakdowns).map(([title,rows])=><Top key={title} title={title} rows={rows}/>)}
    </div> : <p className="mt-4 text-sm">Google Analytics: {feed.state}. Location and traffic-source data appears here once it is connected.</p>}
  </section>;
}

export function Channels(){
  const [report,setReport]=useState<Report>();
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let current=true;
    apiFetch("/v1/campaigns/channels",{cache:"no-store"}).then(async response=>{
      if(!response.ok) throw Error();
      const data=await response.json();
      if(current)setReport(data);
    }).catch(()=>{if(current)setFailed(true)});
    return ()=>{current=false};
  },[]);
  if(failed)return <p role="alert">Channel reporting is unavailable. Refresh to retry.</p>;
  if(!report)return <p role="status">Loading channel reports…</p>;
  return <>
    <div className="my-5 grid gap-4 xl:grid-cols-2">
      <Panel title="Storefront" feed={report.site} detail="Consenting browsers and verified submissions. Completed orders are orders marked delivered. Chat opens count browsers, including direct chat links."/>
      <Panel title="Facebook & Instagram" feed={report.ads} href="https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=228963031960349"
        detail={"Ad-attributed results across the account. "+(report.purchaseConfigured?"Purchase reporting configured.":"Browser purchase reporting requires a return visit. Server reporting needs a Conversions API token.")}/>
      <Panel title="Google Analytics" feed={report.ga} href="https://analytics.google.com/analytics/web/#/a405695158p551206665/realtime/overview"
        detail="Farmer Market web traffic and property-wide realtime activity. Requires a GA4 reporting account with read access."/>
      <Panel title="Tawk.to" feed={report.support} href="https://dashboard.tawk.to/"
        detail="Conversations and tickets received since webhook activation. Chat messages and visitor identities stay in Tawk.to."/>
    </div>
    <Visitors feed={report.ga}/>
    <h2 className="mb-2 text-xl font-bold">Campaigns and credit applications</h2>
  </>;
}
