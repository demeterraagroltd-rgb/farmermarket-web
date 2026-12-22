import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { and, desc, eq, gte, inArray, ne } from "drizzle-orm";
import {
  DEFAULT_PRICE_SUGGESTION_POLICY, koboToNaira, nairaToKobo, policyForCategory, suggestPrice,
  type PriceSuggestionPolicies,
} from "@farmermarket/core";
import { categories, config, priceObservations, products, type Db } from "@farmermarket/db";
import { DB } from "../../db/db.module";
import { readCatalogPricing } from "./catalog-pricing";
import { CatalogService } from "./catalog.service";
import type { PriceObservationImportInput, PriceObservationInput, PriceSuggestionPoliciesInput } from "./dto/price-suggestions.dto";

export const PRICE_SUGGESTION_POLICY_KEY = "price_suggestion_policy";
const DEFAULT_POLICIES: PriceSuggestionPolicies = { default: DEFAULT_PRICE_SUGGESTION_POLICY, categories: {} };
/** How far back the page lists observations; policies may look back at most this far. */
const HISTORY_DAYS = 365;
const OBSERVATIONS_SHOWN = 10;

/** Today's calendar date in Nigeria, YYYY-MM-DD. */
export function lagosToday(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });
}

function daysBefore(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

const toNaira = (kobo: bigint | null) => (kobo === null ? null : koboToNaira(kobo));

@Injectable()
export class PriceSuggestionsService {
  constructor(@Inject(DB) private readonly db: Db, private readonly catalog: CatalogService) {}

  async policies(): Promise<PriceSuggestionPolicies> {
    const [row] = await this.db.select().from(config).where(eq(config.key, PRICE_SUGGESTION_POLICY_KEY));
    return (row?.value as PriceSuggestionPolicies | undefined) ?? DEFAULT_POLICIES;
  }

  async savePolicies(input: PriceSuggestionPoliciesInput) {
    const ids = Object.keys(input.categories);
    if (ids.length) {
      const found = await this.db.select({ id: categories.id }).from(categories).where(inArray(categories.id, ids));
      if (found.length !== ids.length) throw new BadRequestException("A category rule refers to a category that does not exist");
    }
    await this.db.insert(config).values({ key: PRICE_SUGGESTION_POLICY_KEY, value: input })
      .onConflictDoUpdate({ target: config.key, set: { value: input, updatedAt: new Date() } });
    return input;
  }

  /** Every non-archived product with its suggestion and recent competitor prices. */
  async list(today = lagosToday()) {
    const [rates, policies] = await Promise.all([readCatalogPricing(this.db), this.policies()]);
    const rows = await this.db.select({ product: products, categoryName: categories.name }).from(products)
      .innerJoin(categories, eq(products.categoryId, categories.id))
      .where(ne(products.status, "archived"))
      .orderBy(categories.name, products.name);
    const ids = rows.map(r => r.product.id);
    const history = ids.length ? await this.db.select().from(priceObservations)
      .where(and(inArray(priceObservations.productId, ids), gte(priceObservations.observedOn, daysBefore(today, HISTORY_DAYS))))
      .orderBy(desc(priceObservations.observedOn), desc(priceObservations.createdAt)) : [];
    const byProduct = new Map<string, typeof history>();
    for (const obs of history) byProduct.set(obs.productId, [...(byProduct.get(obs.productId) ?? []), obs]);

    return rows.map(({ product, categoryName }) => {
      const policy = policyForCategory(policies, product.categoryId);
      const observations = byProduct.get(product.id) ?? [];
      const s = this.suggest(product, observations, rates, policy, today);
      const oldest = daysBefore(today, policy.maxAgeDays);
      return {
        productId: product.id, name: product.name, sku: product.sku, unit: product.unit, status: product.status,
        categoryId: product.categoryId, category: categoryName, pricingMode: product.pricingMode,
        priceNaira: koboToNaira(product.priceKobo), discountPriceNaira: toNaira(product.discountPriceKobo),
        costNaira: toNaira(product.costPriceKobo),
        floorNaira: toNaira(s.floorKobo), marketNaira: toNaira(s.marketKobo), targetNaira: toNaira(s.targetKobo),
        suggestedNaira: toNaira(s.suggestedKobo), changePercent: s.changePercent, currentVsMarketPercent: s.currentVsMarketPercent,
        sourceCount: s.sourceCount, flags: s.flags, policy,
        observations: observations.slice(0, OBSERVATIONS_SHOWN).map(o => ({
          id: o.id, sourceName: o.sourceName, sourceType: o.sourceType, sourceUrl: o.sourceUrl, location: o.location,
          priceNaira: koboToNaira(o.priceKobo), observedOn: o.observedOn, note: o.note,
          fresh: o.observedOn >= oldest && o.observedOn <= today,
        })),
        observationCount: observations.length,
      };
    });
  }

  async addObservation(input: PriceObservationInput, staffId: string, today = lagosToday()) {
    if (input.observedOn > today) throw new BadRequestException("The date seen cannot be in the future");
    const [product] = await this.db.select({ id: products.id, status: products.status }).from(products).where(eq(products.id, input.productId));
    if (!product || product.status === "archived") throw new BadRequestException("Choose an active product");
    const [row] = await this.db.insert(priceObservations).values(this.observationValues(input, input.productId, staffId)).returning();
    return { id: row.id };
  }

  /** All-or-nothing: one bad row rejects the file, listing every problem. */
  async importObservations(input: PriceObservationImportInput, staffId: string, today = lagosToday()) {
    const skus = [...new Set(input.rows.map(r => r.sku))];
    const found = await this.db.select({ id: products.id, sku: products.sku, status: products.status }).from(products).where(inArray(products.sku, skus));
    const bySku = new Map(found.filter(p => p.status !== "archived").map(p => [p.sku!, p.id]));
    const errors: string[] = [];
    for (const row of input.rows) {
      if (!bySku.has(row.sku)) errors.push(`Line ${row.line}: no active product has SKU ${row.sku}`);
      if (row.observedOn > today) errors.push(`Line ${row.line}: observed_on cannot be in the future`);
    }
    if (errors.length) throw new BadRequestException({ message: "Nothing was imported. Fix these lines and upload again.", errors });
    await this.db.insert(priceObservations).values(input.rows.map(r => this.observationValues(r, bySku.get(r.sku)!, staffId)));
    return { added: input.rows.length };
  }

  async deleteObservation(id: string) {
    const [row] = await this.db.delete(priceObservations).where(eq(priceObservations.id, id)).returning({ id: priceObservations.id });
    if (!row) throw new NotFoundException("Price not found");
    return row;
  }

  /** Sets the product's selling price to the current suggestion. The caller
   * passes the price it showed staff; if the data changed since, nothing is
   * saved. The product becomes manually priced and any discount is cleared. */
  async apply(productId: string, expectedPriceNaira: number, today = lagosToday()) {
    const [product] = await this.db.select().from(products).where(eq(products.id, productId));
    if (!product || product.status === "archived") throw new NotFoundException("Product not found");
    const [rates, policies, observations] = await Promise.all([
      readCatalogPricing(this.db), this.policies(),
      this.db.select().from(priceObservations).where(eq(priceObservations.productId, productId)),
    ]);
    const s = this.suggest(product, observations, rates, policyForCategory(policies, product.categoryId), today);
    if (s.suggestedKobo === null) throw new BadRequestException("There is no suggestion for this product yet. Record competitor prices first.");
    if (s.suggestedKobo !== nairaToKobo(expectedPriceNaira)) {
      throw new ConflictException(`The suggestion is now ₦${koboToNaira(s.suggestedKobo).toLocaleString("en-NG")}. Reload and review it before applying.`);
    }
    const updated = await this.catalog.updateProduct(productId, {
      pricingMode: "manual", priceNaira: koboToNaira(s.suggestedKobo), discountPriceNaira: null,
    });
    return { productId, priceNaira: koboToNaira(updated.priceKobo), pricingMode: updated.pricingMode };
  }

  private suggest(product: typeof products.$inferSelect, observations: (typeof priceObservations.$inferSelect)[],
    rates: Awaited<ReturnType<typeof readCatalogPricing>>, policy: PriceSuggestionPolicies["default"], today: string) {
    return suggestPrice({
      costKobo: product.costPriceKobo, currentPriceKobo: product.discountPriceKobo ?? product.priceKobo, rates, policy, today,
      observations: observations.map(o => ({ sourceName: o.sourceName, priceKobo: o.priceKobo, observedOn: o.observedOn })),
    });
  }

  private observationValues(input: Omit<PriceObservationInput, "productId">, productId: string, staffId: string) {
    return {
      productId, sourceName: input.sourceName, sourceType: input.sourceType, sourceUrl: input.sourceUrl || null,
      location: input.location ?? "", priceKobo: nairaToKobo(input.priceNaira), observedOn: input.observedOn,
      note: input.note ?? "", recordedBy: staffId,
    };
  }
}
