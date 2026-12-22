import { getCustomerSession } from "./customer";

export const choiceKey = "fm.measure";
export const visitKey = "fm.attribution";
type Step = "visit" | "product" | "cart" | "checkout" | "apply" | "order" | "submission" | "chat";

export function measure(event: Step, order?: string, token?: string) {
  try {
    if (localStorage.getItem(choiceKey) !== "yes") return;
    const saved = localStorage.getItem(visitKey);
    const previous = saved && JSON.parse(saved);
    const params = new URLSearchParams(location.search);
    const site = params.get("utm_source")?.toLowerCase();
    const campaign = params.get("utm_campaign") || "";
    const active = previous?.expires > Date.now();
    const data = active && !site ? previous : {
      visitor: active ? previous.visitor : crypto.randomUUID(),
      source: site === "ig" || site === "instagram" ? "instagram" :
        site === "fb" || site === "facebook" ? "facebook" : site === "google" || params.has("gclid") ? "google" : "other",
      campaign: /^[\w-]{1,64}$/.test(campaign) ? campaign : "untagged",
      expires: Date.now() + 7 * 86400000
    };
    localStorage.setItem(visitKey, JSON.stringify(data));
    const conversion = event === "submission" || event === "order";
    const headers = new Headers({"Content-Type":"application/json"});
    if (conversion) headers.set("Authorization","Bearer " + (token || getCustomerSession()?.token));
    const browser = event === "order" ? document.cookie.match(/(?:^|;\s*)_fbp=(fb\.\d+\.\d+\.\d+)(?:;|$)/)?.[1] : undefined;
    void fetch(process.env.NEXT_PUBLIC_API_URL + "/v1/campaigns" + (conversion ? "/conversion" : ""), {
      method:"POST", headers, keepalive:true, referrerPolicy:"no-referrer",
      body:JSON.stringify({...data,event,order,browser})
    }).catch(() => {});
    if (event !== "chat" && event !== "submission" && event !== "apply" && location.pathname !== "/apply" && location.pathname !== "/credit") {
      window.dispatchEvent(new CustomEvent("fm:shop",{detail:event}));
    }
    return true;
  } catch { /* Storage and analytics failures must never interrupt checkout. */ }
}
