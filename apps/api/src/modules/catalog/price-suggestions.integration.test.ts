import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { priceObservations, products, staff } from "@farmermarket/db";
import { createTestDb, type TestDb } from "../../test/test-db";
import { CatalogService } from "./catalog.service";
import { PriceSuggestionsService, lagosToday } from "./price-suggestions.service";
import { priceObservationImportSchema, priceObservationSchema, priceSuggestionPoliciesSchema } from "./dto/price-suggestions.dto";

const today = "2026-12-22";

describe("price suggestions with actual PostgreSQL migrations", () => {
  let t: TestDb, catalog: CatalogService, service: PriceSuggestionsService, actor: string;
  const bua = async () => (await catalog.listAllProducts()).find(p => p.sku === "PL-2026-22")!; // BUA Rice 50kg
  beforeAll(async () => {
    t = await createTestDb(); catalog = new CatalogService(t.db); service = new PriceSuggestionsService(t.db, catalog);
    const [person] = await t.db.insert(staff).values({ email: "prices@test.com", passwordHash: "x", fullName: "Price Admin", role: "admin" }).returning();
    actor = person.id;
    await catalog.importPriceList("https://shop.example.com", actor);
  }, 30000);
  afterAll(async () => t?.close());

  it("seeds a default policy and lists every product, without suggestions until prices are recorded", async () => {
    expect((await service.policies()).default).toEqual({ minMarginPercent: 5, positionPercent: 100, maxAgeDays: 14, minSources: 2, roundToNaira: 50 });
    const rows = await service.list(today);
    expect(rows).toHaveLength(21);
    const rice = rows.find(r => r.sku === "PL-2026-22")!;
    expect(rice).toMatchObject({ name: "BUA Rice 50kg", priceNaira: 64104.7, costNaira: 57700, floorNaira: 61190.85,
      marketNaira: null, suggestedNaira: null, flags: ["no_market_data"], observations: [] });
  });

  it("records single prices and CSV rows, then suggests the market median", async () => {
    const product = await bua();
    await service.addObservation(priceObservationSchema.parse({ productId: product.id, sourceName: "OjaOba", sourceType: "online",
      sourceUrl: "https://shop.ojaoba.com/rice", priceNaira: 68000, observedOn: "2026-12-20" }), actor, today);
    const parsed = priceObservationImportSchema.parse({ rows: [
      { line: 2, sku: "PL-2026-22", sourceName: "Mile 12", sourceType: "market", location: "Lagos", priceNaira: 66120, observedOn: "2026-12-19" },
      { line: 3, sku: "PL-2026-22", sourceName: "TradeDepot", sourceType: "wholesale", priceNaira: 70500, observedOn: "2026-12-18" },
      { line: 4, sku: "PL-2026-22", sourceName: "Old shop", sourceType: "online", priceNaira: 99000, observedOn: "2026-10-01" },
    ] });
    expect(await service.importObservations(parsed, actor, today)).toEqual({ added: 3 });
    const rice = (await service.list(today)).find(r => r.productId === product.id)!;
    expect(rice).toMatchObject({ marketNaira: 68000, suggestedNaira: 68000, sourceCount: 3, changePercent: 6.1, currentVsMarketPercent: -5.7, flags: [] });
    expect(rice.observations).toHaveLength(4);
    expect(rice.observations.find(o => o.sourceName === "Old shop")?.fresh).toBe(false);
    expect(rice.observations[0].sourceName).toBe("OjaOba");
  });

  it("rejects a whole CSV when any row is wrong, and future dates", async () => {
    const before = (await t.db.select().from(priceObservations)).length;
    const bad = priceObservationImportSchema.parse({ rows: [
      { line: 2, sku: "PL-2026-22", sourceName: "Shop", sourceType: "online", priceNaira: 1, observedOn: "2026-12-20" },
      { line: 3, sku: "NOPE", sourceName: "Shop", sourceType: "online", priceNaira: 1, observedOn: "2026-12-20" },
      { line: 4, sku: "PL-2026-22", sourceName: "Shop", sourceType: "online", priceNaira: 1, observedOn: "2027-01-01" },
    ] });
    const error = await service.importObservations(bad, actor, today).catch(e => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect(error.getResponse().errors).toEqual(["Line 3: no active product has SKU NOPE", "Line 4: observed_on cannot be in the future"]);
    expect((await t.db.select().from(priceObservations)).length).toBe(before);
    const product = await bua();
    await expect(service.addObservation(priceObservationSchema.parse({ productId: product.id, sourceName: "X", sourceType: "online",
      priceNaira: 1, observedOn: "2026-12-23" }), actor, today)).rejects.toThrow("future");
    expect(priceObservationSchema.safeParse({ productId: product.id, sourceName: " ", sourceType: "shop", priceNaira: 1.001, observedOn: "22/12/2026", sourceUrl: "javascript:alert(1)" }).success).toBe(false);
  });

  it("uses per-category rules and keeps suggestions above the cost floor", async () => {
    const product = await bua();
    await service.savePolicies(priceSuggestionPoliciesSchema.parse({ default: (await service.policies()).default,
      categories: { [product.categoryId]: { minMarginPercent: 20, positionPercent: 97, maxAgeDays: 30, minSources: 2, roundToNaira: 100 } } }));
    const rice = (await service.list(today)).find(r => r.productId === product.id)!;
    // floor = 57,700 × 1.20 × 1.01 = 69,932.40 > 97% of 68,000
    expect(rice).toMatchObject({ floorNaira: 69932.4, targetNaira: 65960, suggestedNaira: 70000, flags: ["below_floor"] });
    await expect(service.savePolicies({ default: rice.policy, categories: { "00000000-0000-4000-8000-000000000000": rice.policy } })).rejects.toThrow("does not exist");
    await service.savePolicies({ default: rice.policy, categories: {} });
  });

  it("applies the reviewed suggestion as a manual price, refusing a stale one", async () => {
    const product = await bua();
    const current = (await service.list(today)).find(r => r.productId === product.id)!;
    await expect(service.apply(product.id, 68000, today)).rejects.toBeInstanceOf(ConflictException);
    expect(await service.apply(product.id, current.suggestedNaira!, today)).toEqual({ productId: product.id, priceNaira: current.suggestedNaira, pricingMode: "manual" });
    const [saved] = await t.db.select().from(products).where(eq(products.id, product.id));
    expect(saved).toMatchObject({ priceKobo: BigInt(current.suggestedNaira! * 100), pricingMode: "manual", discountPriceKobo: null, costPriceKobo: 5770000n });
    const spaghetti = (await catalog.listAllProducts()).find(p => p.sku === "PL-2026-07")!;
    await expect(service.apply(spaghetti.id, 9000, today)).rejects.toThrow("no suggestion");
  });

  it("deletes a mistaken price", async () => {
    const rice = (await service.list(today)).find(r => r.sku === "PL-2026-22")!;
    await service.deleteObservation(rice.observations[0].id);
    expect((await service.list(today)).find(r => r.sku === "PL-2026-22")!.observationCount).toBe(rice.observationCount - 1);
    await expect(service.deleteObservation(rice.observations[0].id)).rejects.toThrow("not found");
  });

  it("uses the Lagos calendar day", () => {
    expect(lagosToday(new Date("2026-12-21T23:30:00Z"))).toBe("2026-12-22");
  });
});
