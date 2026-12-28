import { calculateCatalogPrice, type CatalogPricingRates } from "./catalog-pricing.js";

/**
 * Competitor-aware price suggestions (phase 1). Plain, explainable rules —
 * staff always approve the result; nothing here changes a price by itself.
 *
 *   floor     = cost × (1 + minimum margin), plus catalog insurance
 *   market    = median of the latest fresh price from each source
 *   target    = market × position
 *   suggested = target rounded to the nearest step, never below the floor
 */
export interface PriceSuggestionPolicy {
  /** Lowest acceptable margin over supplier cost, before insurance. */
  minMarginPercent: number;
  /** Where to sit against the market median: 100 = match, 97 = 3% cheaper. */
  positionPercent: number;
  /** Observations older than this are ignored. */
  maxAgeDays: number;
  /** Fewer distinct sources than this raises a warning. */
  minSources: number;
  /** Round suggestions to this many naira (e.g. 50 → ₦64,150). */
  roundToNaira: number;
}

export interface PriceSuggestionPolicies {
  default: PriceSuggestionPolicy;
  /** Per-category overrides, keyed by category id. */
  categories: Record<string, PriceSuggestionPolicy>;
}

export const DEFAULT_PRICE_SUGGESTION_POLICY: PriceSuggestionPolicy = {
  minMarginPercent: 5, positionPercent: 100, maxAgeDays: 14, minSources: 2, roundToNaira: 50,
};

export interface PriceObservationInput {
  sourceName: string;
  priceKobo: bigint;
  /** ISO date (YYYY-MM-DD) the price was seen. */
  observedOn: string;
}

export type PriceSuggestionFlag =
  | "no_cost"           // no supplier cost, so no floor can be checked
  | "no_market_data"    // no fresh competitor prices
  | "few_sources"       // fewer distinct sources than the policy asks for
  | "below_floor"       // matching the market would mean selling under the minimum margin
  | "large_change";     // suggestion moves the price by 10% or more

export interface PriceSuggestion {
  floorKobo: bigint | null;
  marketKobo: bigint | null;
  sourceCount: number;
  targetKobo: bigint | null;
  suggestedKobo: bigint | null;
  /** Suggested vs current price, in percent (one decimal). */
  changePercent: number | null;
  /** Current price vs market median, in percent (one decimal). */
  currentVsMarketPercent: number | null;
  flags: PriceSuggestionFlag[];
}

const DAY_MS = 86_400_000;
const LARGE_CHANGE_PERCENT = 10;

export function validatePriceSuggestionPolicy(policy: PriceSuggestionPolicy): PriceSuggestionPolicy {
  const twoDecimals = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;
  const ok = (n: number, min: number, max: number, integer = false) =>
    Number.isFinite(n) && n >= min && n <= max && (integer ? Number.isInteger(n) : twoDecimals(n));
  if (!ok(policy.minMarginPercent, 0, 1000)) throw new RangeError("Minimum margin must be 0–1000% with at most two decimals");
  if (!ok(policy.positionPercent, 50, 200)) throw new RangeError("Market position must be 50–200% with at most two decimals");
  if (!ok(policy.maxAgeDays, 1, 365, true)) throw new RangeError("Maximum age must be a whole number of days from 1 to 365");
  if (!ok(policy.minSources, 1, 20, true)) throw new RangeError("Minimum sources must be a whole number from 1 to 20");
  if (!ok(policy.roundToNaira, 1, 10_000, true)) throw new RangeError("Rounding step must be a whole number of naira from 1 to 10,000");
  return policy;
}

export function policyForCategory(policies: PriceSuggestionPolicies, categoryId: string): PriceSuggestionPolicy {
  return policies.categories[categoryId] ?? policies.default;
}

/** Median in kobo; an even count averages the middle pair, rounding half up. */
export function medianKobo(values: bigint[]): bigint | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid] + 1n) / 2n;
}

/** Latest observation per source (case-insensitive name) within the age limit.
 * One shop entered five times still counts once. */
export function freshLatestPerSource(observations: PriceObservationInput[], maxAgeDays: number, today: string): PriceObservationInput[] {
  const todayMs = Date.parse(`${today}T00:00:00Z`);
  const latest = new Map<string, PriceObservationInput>();
  for (const obs of observations) {
    const age = (todayMs - Date.parse(`${obs.observedOn}T00:00:00Z`)) / DAY_MS;
    if (!(age >= 0 && age <= maxAgeDays)) continue; // also drops future and invalid dates
    const key = obs.sourceName.trim().toLowerCase();
    const current = latest.get(key);
    if (!current || obs.observedOn > current.observedOn) latest.set(key, obs);
  }
  return [...latest.values()];
}

function percentChange(from: bigint, to: bigint): number {
  return Math.round((Number(to - from) / Number(from)) * 1000) / 10;
}

function roundToStep(kobo: bigint, stepKobo: bigint): bigint {
  return ((kobo + stepKobo / 2n) / stepKobo) * stepKobo;
}

function ceilToStep(kobo: bigint, stepKobo: bigint): bigint {
  return ((kobo + stepKobo - 1n) / stepKobo) * stepKobo;
}

export function suggestPrice(input: {
  costKobo: bigint | null;
  currentPriceKobo: bigint;
  rates: CatalogPricingRates;
  policy: PriceSuggestionPolicy;
  observations: PriceObservationInput[];
  /** ISO date (YYYY-MM-DD). */
  today: string;
}): PriceSuggestion {
  const { costKobo, currentPriceKobo, rates, policy } = input;
  const flags: PriceSuggestionFlag[] = [];
  const step = BigInt(policy.roundToNaira) * 100n;

  const floorKobo = costKobo && costKobo > 0n
    ? calculateCatalogPrice(costKobo, { markupPercent: policy.minMarginPercent, insurancePercent: rates.insurancePercent }).priceKobo
    : null;
  if (floorKobo === null) flags.push("no_cost");

  const fresh = freshLatestPerSource(input.observations, policy.maxAgeDays, input.today);
  const marketKobo = medianKobo(fresh.map((o) => o.priceKobo));
  if (marketKobo === null) flags.push("no_market_data");
  else if (fresh.length < policy.minSources) flags.push("few_sources");

  let targetKobo: bigint | null = null;
  let suggestedKobo: bigint | null = null;
  if (marketKobo !== null) {
    const positionBp = BigInt(Math.round(policy.positionPercent * 100));
    targetKobo = (marketKobo * positionBp + 5000n) / 10000n;
    suggestedKobo = roundToStep(targetKobo, step);
    if (floorKobo !== null && suggestedKobo < floorKobo) {
      flags.push("below_floor");
      suggestedKobo = ceilToStep(floorKobo, step);
    }
    if (suggestedKobo <= 0n) suggestedKobo = step;
  }

  const changePercent = suggestedKobo !== null ? percentChange(currentPriceKobo, suggestedKobo) : null;
  if (changePercent !== null && Math.abs(changePercent) >= LARGE_CHANGE_PERCENT) flags.push("large_change");

  return {
    floorKobo, marketKobo, sourceCount: fresh.length, targetKobo, suggestedKobo, changePercent,
    currentVsMarketPercent: marketKobo !== null ? percentChange(marketKobo, currentPriceKobo) : null,
    flags,
  };
}

export const PRICE_OBSERVATION_SOURCE_TYPES = ["online", "market", "wholesale"] as const;
export type PriceObservationSourceType = (typeof PRICE_OBSERVATION_SOURCE_TYPES)[number];

export interface PriceObservationCsvRow {
  line: number;
  sku: string;
  sourceName: string;
  sourceType: string;
  priceNaira: number;
  observedOn: string;
  sourceUrl: string;
  location: string;
  note: string;
}

export const PRICE_OBSERVATION_CSV_HEADER = "sku,source_name,source_type,price_naira,observed_on,source_url,location,note";

/** Parse a small CSV (RFC 4180 quoting) of competitor prices. Returns rows and
 * per-line errors; the server re-validates everything before saving. */
export function parsePriceObservationCsv(text: string): { rows: PriceObservationCsvRow[]; errors: string[] } {
  const records = parseCsv(text.replace(/^\uFEFF/, ""));
  const errors: string[] = [];
  const rows: PriceObservationCsvRow[] = [];
  if (!records.length) return { rows, errors: ["The file is empty"] };
  const header = records[0].cells.map((h) => h.trim().toLowerCase());
  const required = ["sku", "source_name", "source_type", "price_naira", "observed_on"];
  const missing = required.filter((h) => !header.includes(h));
  if (missing.length) return { rows, errors: [`Missing column(s): ${missing.join(", ")}. Expected: ${PRICE_OBSERVATION_CSV_HEADER}`] };
  const col = (cells: string[], name: string) => (header.includes(name) ? (cells[header.indexOf(name)] ?? "").trim() : "");
  for (const { line, cells } of records.slice(1)) {
    if (cells.every((c) => !c.trim())) continue;
    const price = Number(col(cells, "price_naira").replace(/[₦,\s]/g, ""));
    const row: PriceObservationCsvRow = {
      line, sku: col(cells, "sku"), sourceName: col(cells, "source_name"), sourceType: col(cells, "source_type").toLowerCase(),
      priceNaira: price, observedOn: col(cells, "observed_on"), sourceUrl: col(cells, "source_url"),
      location: col(cells, "location"), note: col(cells, "note"),
    };
    const problems: string[] = [];
    if (!row.sku) problems.push("sku is empty");
    if (!row.sourceName) problems.push("source_name is empty");
    if (!(PRICE_OBSERVATION_SOURCE_TYPES as readonly string[]).includes(row.sourceType)) problems.push(`source_type must be ${PRICE_OBSERVATION_SOURCE_TYPES.join(", ")}`);
    if (!Number.isFinite(price) || price <= 0) problems.push("price_naira must be a positive number");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.observedOn) || Number.isNaN(Date.parse(`${row.observedOn}T00:00:00Z`))) problems.push("observed_on must be YYYY-MM-DD");
    if (problems.length) errors.push(`Line ${line}: ${problems.join("; ")}`);
    else rows.push(row);
  }
  if (!rows.length && !errors.length) errors.push("The file has no price rows");
  return { rows, errors };
}

function parseCsv(text: string): { line: number; cells: string[] }[] {
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, start = 1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else { if (ch === "\n") line++; cell += ch; }
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { cells.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      cells.push(cell); out.push({ line: start, cells }); cells = []; cell = ""; line++; start = line;
    } else cell += ch;
  }
  if (cell || cells.length) { cells.push(cell); out.push({ line: start, cells }); }
  return out;
}
