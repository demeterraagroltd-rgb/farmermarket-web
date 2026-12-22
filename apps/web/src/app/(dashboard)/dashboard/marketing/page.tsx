"use client";

import { useEffect, useState } from "react";
import { Channels } from "./Channels";
import { apiFetch } from "../../../../lib/auth";

type Row = { source:string; campaign:string; visitors:number; products:number; carts:number; chats:number; checkouts:number; starts:number; submissions:number; orders:number; buyers:number; delivered:number; acquired:number; revenue:string };
const money = (value:number) => value.toLocaleString("en-NG",{style:"currency",currency:"NGN"});
const percent = (a:number,b:number) => b ? (100*a/b).toFixed(1)+"%" : "—";

function Campaign({row:r}:{row:Row}) {
  const [spend,setSpend] = useState("");
  const revenue = Number(r.revenue);
  const metrics = {
    Visitors:r.visitors,"Chat opened":r.chats ?? 0,"Product viewers":r.products,"Added to cart":r.carts,
    "Cart rate":percent(r.carts,r.visitors),"Reached checkout":r.checkouts,
    "Placed orders":r.orders,"Visitor to order":percent(r.buyers,r.visitors),
    "Applications started":r.starts,Submitted:r.submissions,
    "Delivered orders":r.delivered,"Delivered value":money(revenue),"New buyers":r.acquired,
    "Acquisition cost":Number(spend)>0 && r.acquired ? money(Number(spend)/r.acquired) : "—",
    ROAS:Number(spend)>0 ? (revenue/Number(spend)).toFixed(2)+"×" : "—"
  };
  return <section className="my-5 rounded-2xl border border-gray-200 bg-white p-5">
    <h2 className="break-all text-lg font-bold">{r.source} · {r.campaign}</h2>
    <label className="my-4 block text-sm">30-day spend (₦)
      <input type="number" min="0" placeholder="Enter spend" className="ml-2 w-36 rounded border p-2" value={spend} onChange={e=>setSpend(e.target.value)} />
    </label>
    <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">{Object.entries(metrics).map(([key,value])=>
      <div key={key}><dt className="text-sm text-slate-600">{key}</dt><dd className="break-words text-xl font-semibold">{value}</dd></div>)}</dl>
  </section>;
}

export default function Marketing() {
  const [rows,setRows] = useState<Row[]>();
  const [error,setError] = useState<number>();
  useEffect(()=>{
    apiFetch("/v1/campaigns",{cache:"no-store"}).then(async res=>{
      if(!res.ok) { setError(res.status); return; }
      setRows(await res.json());
    }).catch(()=>setError(500));
  },[]);
  if(error===401 || error===403) return <main className="p-6">
    <h1 className="text-xl font-bold">Marketing reports</h1>
    {error===401 ? <p className="mt-3">Your staff session is missing or expired. <a className="font-semibold text-emerald-800 underline" href="/login">Sign in as staff</a> and open Marketing.</p>
      : <p className="mt-3">This report requires an admin or super admin account.</p>}
  </main>;
  return <main className="p-5 text-slate-900">
    <h1 className="text-2xl font-bold">Marketing · Last 30 days</h1>
    <button className="my-3 rounded-lg border bg-white px-4 py-2 text-sm font-semibold" onClick={()=>location.reload()}>Refresh reports</button>
    {(rows || error) && <Channels />}
    <p className="mt-2 max-w-3xl text-sm">Consenting browsers only. Each tagged visit gets seven days of credit until another tagged visit. Delivered value includes order fees. Spend stays on this screen and clears on refresh.</p>
    {error ? <p role="alert">Campaign data unavailable. Check access and API deployment.</p> :
      !rows ? <p>Loading…</p> : !rows.length ? <p className="py-6">No campaign events yet.</p> :
      rows.map(r=><Campaign key={r.source+":"+r.campaign} row={r}/>)}
  </main>;
}
