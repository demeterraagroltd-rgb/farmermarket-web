"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import Link from "next/link";
import { choiceKey, measure, visitKey } from "../lib/measure";
import { connectStorePixel, pixelId } from "../lib/storePixel";
import { getCart } from "../lib/cart";

export function Campaigns() {
  const path = usePathname();
  const [choice, setChoice] = useState<string>();
  const [resume,setResume] = useState(false);
  const visible = ["/","/groceries","/credit","/cart","/apply","/checkout","/checkout/confirmation"].includes(path) || path.startsWith("/marketplace");
  useEffect(() => {
    if (!visible) return;
    try {
      setChoice(localStorage.getItem(choiceKey) || "ask");
      setResume(getCart().length > 0);
    } catch { setChoice("no"); }
  },[path,visible]);

  useEffect(() => {
    if (!visible || choice !== "yes") return;
    const storefront = ["/", "/groceries", "/cart", "/marketplace"].includes(path) || path.startsWith("/marketplace/");
    const disconnect = storefront ? connectStorePixel() : undefined;
    const pixel = path === "/checkout" ? pixelId : "";
    const ga = process.env.NEXT_PUBLIC_GA_ID || "";
    const frame = document.createElement("iframe");
    const queue: string[] = [];
    let ready = false;
    const send = (event:string) => {
      if (ready) frame.contentWindow?.postMessage(event,"*");
      else queue.push(event);
    };
    const track = (e:Event) => send((e as CustomEvent<string>).detail);
    if (!["/","/credit","/apply"].includes(path)) {
      frame.hidden = true;
      frame.sandbox.add("allow-scripts");
      frame.referrerPolicy = "no-referrer";
      frame.src = "/shop-events.html#" + new URLSearchParams({pixel,ga,gtm:"GTM-WNKSFCQC"});
      frame.onload = () => { ready = true; queue.forEach(send); };
      document.body.append(frame);
      window.addEventListener("fm:shop",track);
    }
    window.dispatchEvent(new Event("fm:accepted"));
    if (path !== "/checkout/confirmation") measure("visit");
    if (path.startsWith("/marketplace/")) measure("product");
    return () => { disconnect?.(); window.removeEventListener("fm:shop",track); frame.remove(); };
  },[choice,path,visible]);

  function choose(value:string) {
    try {
      localStorage.setItem(choiceKey,value);
      if (value !== "yes") {
        const previous = localStorage.getItem(visitKey);
        localStorage.removeItem(visitKey);
        if (previous) void fetch(process.env.NEXT_PUBLIC_API_URL+"/v1/campaigns/withdraw",{
          method:"POST", headers:{"Content-Type":"application/json"},keepalive:true,
          body:JSON.stringify({visitor:JSON.parse(previous).visitor})
        }).catch(()=>{});
      }
    } catch { value = "no"; }
    if (path === "/") {
      const mode = value === "yes" ? "granted" : "denied";
      (window as Window & {gtag?: (...args: unknown[]) => void}).gtag?.("consent","update",{
        analytics_storage:mode, ad_storage:mode, ad_user_data:mode, ad_personalization:mode
      });
    }
    setChoice(value);
  }

  if (!visible || !choice) return null;
  return <>
    {resume && ["/","/groceries","/marketplace"].includes(path) &&
      <Link className="block bg-emerald-900 p-3 text-center text-sm font-semibold text-white" href="/cart">Your basket is saved. Continue shopping from your cart →</Link>}
    {choice === "ask" ? <aside className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 bg-green-50 p-4 text-sm text-green-950">
      <p className="min-w-52 flex-1">Allow optional analytics? Google receives limited cookieless signals on the homepage by default. We remember campaign visits for seven days, measure orders and applications internally, and share shopping events with Meta and Google for ads and analytics. You can change this below.</p>
      <button className="rounded-lg border px-4 py-2" onClick={()=>choose("no")}>Decline</button>
      <button className="rounded-lg bg-green-900 px-4 py-2 text-white" onClick={()=>choose("yes")}>Allow</button>
    </aside> : <button className="block px-4 py-2 text-xs underline" onClick={()=>choose("ask")}>Analytics preferences</button>}
  </>;
}
