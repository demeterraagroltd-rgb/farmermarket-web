import { z } from "zod";
import { PRICE_OBSERVATION_SOURCE_TYPES } from "@farmermarket/core";

const twoDecimals = (value: number) => Math.abs(value * 100 - Math.round(value * 100)) < 0.000001;
const naira = z.number().positive().max(1_000_000_000).refine(twoDecimals, "Use at most two decimal places (kobo)");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").refine(v => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), "Invalid date");
const webUrl = z.string().trim().max(2000).url().refine(v => /^https?:\/\//i.test(v), "Use an http(s) link");

const observationFields = {
  sourceName: z.string().trim().min(1, "Enter where the price was seen").max(100),
  sourceType: z.enum(PRICE_OBSERVATION_SOURCE_TYPES),
  sourceUrl: z.union([webUrl, z.literal("")]).nullable().optional(),
  location: z.string().trim().max(100).optional(),
  priceNaira: naira,
  observedOn: isoDate,
  note: z.string().trim().max(500).optional(),
};

export const priceObservationSchema = z.object({ productId: z.string().uuid(), ...observationFields }).strict();
export type PriceObservationInput = z.infer<typeof priceObservationSchema>;

export const priceObservationImportSchema = z.object({
  rows: z.array(z.object({ line: z.number().int().positive(), sku: z.string().trim().min(1).max(100), ...observationFields }).strict()).min(1).max(1000),
}).strict();
export type PriceObservationImportInput = z.infer<typeof priceObservationImportSchema>;

const percent = (min: number, max: number) => z.number().min(min).max(max).refine(twoDecimals, "Use at most two decimal places");
export const priceSuggestionPolicySchema = z.object({
  minMarginPercent: percent(0, 1000),
  positionPercent: percent(50, 200),
  maxAgeDays: z.number().int().min(1).max(365),
  minSources: z.number().int().min(1).max(20),
  roundToNaira: z.number().int().min(1).max(10_000),
}).strict();

export const priceSuggestionPoliciesSchema = z.object({
  default: priceSuggestionPolicySchema,
  categories: z.record(z.string().uuid(), priceSuggestionPolicySchema),
}).strict();
export type PriceSuggestionPoliciesInput = z.infer<typeof priceSuggestionPoliciesSchema>;

export const applyPriceSuggestionSchema = z.object({ expectedPriceNaira: naira }).strict();
