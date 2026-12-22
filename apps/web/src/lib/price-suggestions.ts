import type { PriceSuggestionFlag, PriceSuggestionPolicy, PriceSuggestionPolicies } from "@farmermarket/core";

export type { PriceSuggestionPolicy, PriceSuggestionPolicies };

export interface PriceObservation {
  id: string; sourceName: string; sourceType: "online" | "market" | "wholesale"; sourceUrl: string | null;
  location: string; priceNaira: number; observedOn: string; note: string; fresh: boolean;
}

export interface PriceSuggestionRow {
  productId: string; name: string; sku: string | null; unit: string; status: string; categoryId: string; category: string;
  pricingMode: "manual" | "percentage"; priceNaira: number; discountPriceNaira: number | null; costNaira: number | null;
  floorNaira: number | null; marketNaira: number | null; targetNaira: number | null; suggestedNaira: number | null;
  changePercent: number | null; currentVsMarketPercent: number | null; sourceCount: number; flags: PriceSuggestionFlag[];
  policy: PriceSuggestionPolicy; observations: PriceObservation[]; observationCount: number;
}

export const FLAG_TEXT: Record<PriceSuggestionFlag, { label: string; help: string; tone: "warning" | "error" | "info" | "neutral" }> = {
  no_market_data: { label: "No recent prices", help: "Record competitor prices to get a suggestion.", tone: "neutral" },
  few_sources: { label: "Few sources", help: "Fewer sources than the rule asks for. Treat the suggestion with care.", tone: "warning" },
  below_floor: { label: "Market below our minimum", help: "Matching the market would go under the minimum margin. The suggestion is held at the minimum; consider a better supplier price.", tone: "error" },
  large_change: { label: "Big change", help: "The suggestion moves the price by 10% or more.", tone: "warning" },
  no_cost: { label: "No cost", help: "Without a supplier cost the minimum margin cannot be checked.", tone: "info" },
};

export const SOURCE_TYPE_LABEL = { online: "Online shop", market: "Open market", wholesale: "Wholesale / B2B app" } as const;

/** Read a Nest error body into one readable string. */
export async function readApiError(res: Response, fallback: string): Promise<string> {
  try {
    const body = await res.json();
    const errors: string[] = Array.isArray(body.errors) ? body.errors : [];
    const message = Array.isArray(body.message) ? body.message.join("; ") : typeof body.message === "string" ? body.message : fallback;
    return [message, ...errors].join("\n");
  } catch { return fallback; }
}

export function formatPercent(value: number | null): string {
  if (value === null) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}
