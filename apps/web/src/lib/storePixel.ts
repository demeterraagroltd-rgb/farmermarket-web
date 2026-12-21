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
      if (pixel.callMethod) pixel.callMethod.apply(pixel, args);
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
  window.addEventListener("fm:shop", track);
  return () => {
    window.removeEventListener("fm:shop", track);
    browser.fbq?.("consent", "revoke");
  };
}
