import { describe, expect, it } from "vitest";
import { DEFAULT_CATALOG_PRICING } from "./catalog-pricing.js";
import {
  DEFAULT_PRICE_SUGGESTION_POLICY as policy, freshLatestPerSource, medianKobo, parsePriceObservationCsv,
  policyForCategory, suggestPrice, validatePriceSuggestionPolicy,
} from "./price-suggestion.js";

const today = "2026-12-22";
const obs = (sourceName: string, naira: number, observedOn = "2026-12-20") => ({ sourceName, priceKobo: BigInt(naira * 100), observedOn });

describe("price suggestions", () => {
  it("matches the market median, rounded, above the cost floor (BUA 50kg example)", () => {
    const s = suggestPrice({ costKobo: 5_770_000n, currentPriceKobo: 6_410_470n, rates: DEFAULT_CATALOG_PRICING, policy, today,
      observations: [obs("OjaOba", 68_000), obs("Jumia", 70_500), obs("Mile 12", 66_120)] });
    // floor = 57,700 × 1.05 × 1.01 = 61,190.85
    expect(s.floorKobo).toBe(6_119_085n);
    expect(s.marketKobo).toBe(6_800_000n);
    expect(s.suggestedKobo).toBe(6_800_000n);
    expect(s.sourceCount).toBe(3);
    expect(s.changePercent).toBe(6.1);
    expect(s.currentVsMarketPercent).toBe(-5.7);
    expect(s.flags).toEqual([]);
  });

  it("never suggests below the floor and says so", () => {
    const s = suggestPrice({ costKobo: 6_500_000n, currentPriceKobo: 7_000_000n, rates: DEFAULT_CATALOG_PRICING, policy, today,
      observations: [obs("A", 60_000), obs("B", 61_000)] });
    expect(s.floorKobo).toBe(6_893_250n);
    expect(s.suggestedKobo).toBe(6_895_000n); // rounded up to the next ₦50
    expect(s.flags).toContain("below_floor");
  });

  it("applies market position and rounding step", () => {
    const s = suggestPrice({ costKobo: null, currentPriceKobo: 1_000_000n, rates: DEFAULT_CATALOG_PRICING, today,
      policy: { ...policy, positionPercent: 97, roundToNaira: 100 }, observations: [obs("A", 10_000), obs("B", 10_400)] });
    expect(s.marketKobo).toBe(1_020_000n);
    expect(s.targetKobo).toBe(989_400n);
    expect(s.suggestedKobo).toBe(990_000n);
    expect(s.flags).toEqual(["no_cost"]);
  });

  it("uses only the latest fresh price per source and flags thin or missing data", () => {
    const observations = [obs("OjaOba", 50_000, "2026-12-01"), obs("ojaoba ", 60_000, "2026-12-15"), obs("Old", 99_000, "2026-11-01"),
      obs("Future", 1, "2026-12-30")];
    expect(freshLatestPerSource(observations, 14, today)).toEqual([observations[1]]);
    const s = suggestPrice({ costKobo: 100n, currentPriceKobo: 6_000_000n, rates: DEFAULT_CATALOG_PRICING, policy, today, observations });
    expect(s.marketKobo).toBe(6_000_000n);
    expect(s.flags).toEqual(["few_sources"]);
    const none = suggestPrice({ costKobo: 100n, currentPriceKobo: 100n, rates: DEFAULT_CATALOG_PRICING, policy, today, observations: [] });
    expect(none).toMatchObject({ marketKobo: null, suggestedKobo: null, changePercent: null, flags: ["no_market_data"] });
  });

  it("flags large moves", () => {
    const s = suggestPrice({ costKobo: null, currentPriceKobo: 1_000_000n, rates: DEFAULT_CATALOG_PRICING, policy, today,
      observations: [obs("A", 12_000), obs("B", 12_000)] });
    expect(s.flags).toEqual(["no_cost", "large_change"]);
  });

  it("computes medians in exact kobo", () => {
    expect(medianKobo([])).toBeNull();
    expect(medianKobo([3n, 1n, 2n])).toBe(2n);
    expect(medianKobo([1n, 2n])).toBe(2n);
    expect(medianKobo([10n, 20n, 30n, 41n])).toBe(25n);
  });

  it("validates policies and falls back to the default policy", () => {
    expect(() => validatePriceSuggestionPolicy(policy)).not.toThrow();
    for (const bad of [{ minMarginPercent: -1 }, { positionPercent: 49 }, { maxAgeDays: 1.5 }, { minSources: 0 }, { roundToNaira: 0 }, { minMarginPercent: 1.234 }]) {
      expect(() => validatePriceSuggestionPolicy({ ...policy, ...bad })).toThrow();
    }
    const rice = { ...policy, positionPercent: 98 };
    expect(policyForCategory({ default: policy, categories: { rice } }, "rice")).toBe(rice);
    expect(policyForCategory({ default: policy, categories: { rice } }, "oil")).toBe(policy);
  });
});

describe("price observation CSV", () => {
  it("parses quoted cells, naira symbols and blank lines, and reports bad lines", () => {
    const csv = "\uFEFFsku,source_name,source_type,price_naira,observed_on,source_url,location,note\r\n" +
      'PL-2026-22,OjaOba,online,"₦68,000",2026-12-20,https://x.test,,"50kg, ""foreign"""\r\n' +
      "\r\n" +
      "PL-2026-22,Mile 12,MARKET,66120,2026-12-19,,Lagos,\n" +
      "PL-2026-23,,shop,-5,20-12-2026\n";
    const { rows, errors } = parsePriceObservationCsv(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ line: 2, sku: "PL-2026-22", priceNaira: 68000, note: '50kg, "foreign"', sourceType: "online" });
    expect(rows[1]).toMatchObject({ line: 4, sourceType: "market", location: "Lagos" });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Line 5: source_name is empty; source_type must be/);
  });

  it("rejects files without the required columns", () => {
    expect(parsePriceObservationCsv("sku,price\nA,1").errors[0]).toMatch(/Missing column/);
    expect(parsePriceObservationCsv("").errors).toEqual(["The file is empty"]);
  });
});
