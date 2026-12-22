import { customerFetch, getCustomerSession } from "./customer";
import { choiceKey, visitKey } from "./measure";

export const pixelId = process.env.NEXT_PUBLIC_META_PIXEL_ID || "288152013049834";

type Pixel = {
  (...args: unknown[]): void;
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[][];
  loaded: boolean;
  version: string;
};

const events = new Map([
  ["visit", "PageView"], ["product", "ViewContent"], ["cart", "AddToCart"]
]);

// Public storefront only. Checkout uses the isolated shopping frame.
export function connectStorePixel() {
  const browser = window as Window & { fbq?: Pixel; _fbq?: Pixel };
  if (!browser.fbq) {
    const pixel: Pixel = Object.assign(function (...args: unknown[]) {
      if (pixel.callMethod) pixel.callMethod(...args);
      else pixel.queue.push(args);
    }, { queue: [] as unknown[][], loaded: true, version: "2.0" });
    browser.fbq = browser._fbq = pixel;
    pixel("set", "autoConfig", false, pixelId);
    pixel("init", pixelId);
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(script);
  } else {
    browser.fbq("consent", "grant");
  }
  const track = (event: Event) => {
    const name = events.get((event as CustomEvent<string>).detail);
    if (name) browser.fbq?.("trackSingle", pixelId, name);
  };
  let active = true;
  const checkSales = async () => {
    const visitor = JSON.parse(localStorage.getItem(visitKey) || "null");
    const session = getCustomerSession();
    if (!session || !visitor || visitor.expires <= Date.now() || !browser.fbq?.callMethod) return;
    const res = await customerFetch("/v1/campaigns/purchases",session.token,{
      method:"POST",body:JSON.stringify({visitor:visitor.visitor}),referrerPolicy:"no-referrer"
    });
    if (!res.ok) return;
    const sales: {eventId:string; value:number}[] = await res.json();
    for (const sale of sales) {
      if (!active || localStorage.getItem(choiceKey)!=="yes" || getCustomerSession()?.token!==session.token) return;
      const key = "fm.purchase."+sale.eventId;
      if (localStorage.getItem(key)) continue;
      browser.fbq?.("trackSingle", pixelId, "Purchase", {currency:"NGN",value:sale.value}, {eventID:sale.eventId});
      localStorage.setItem(key,"sent");
    }
  };
  const timer = window.setTimeout(()=>void checkSales().catch(()=>{}),3000);
  window.addEventListener("fm:shop", track);
  return () => {
    active = false;
    window.clearTimeout(timer);
    window.removeEventListener("fm:shop", track);
    browser.fbq?.("consent", "revoke");
  };
}
