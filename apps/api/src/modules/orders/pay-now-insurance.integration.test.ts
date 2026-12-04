import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "@farmermarket/db";
import { createTestDb, type TestDb } from "../../test/test-db";
import { OrdersService } from "./orders.service";
import { CatalogService } from "../catalog/catalog.service";
import { BundlesService } from "../catalog/bundles.service";
import { payNowProductPrice } from "../catalog/catalog-pricing";
import { payNowBundlePrice } from "../catalog/bundle-pricing";

describe("Pay Now insurance exclusion with real SQL", () => {
  let test: TestDb; let db: s.Db; let service: OrdersService; let catalog: CatalogService; let bundleCatalog: BundlesService;
  let insured: string; let manual: string; let bundleId: string; let cashPlan: string; let creditPlan: string; let userId: string; let warehouseId: string;
  beforeAll(async () => {
    test = await createTestDb(); db = test.db;
    await db.update(s.config).set({ value: { markupPercent: 20, insurancePercent: 10 } }).where(eq(s.config.key, "catalog_pricing"));
    const [category] = await db.insert(s.categories).values({ name: "Test" }).returning();
    const [brand] = await db.insert(s.brands).values({ name: "Test" }).returning();
    const base = { categoryId: category.id, brandId: brand.id, unit: "bag", imageUrl: "test", stockQuantity: 100, status: "published" };
    [{ id: insured }] = await db.insert(s.products).values({ ...base, name: "Percentage priced", pricingMode: "percentage", costPriceKobo: 10000n, priceKobo: 13200n }).returning();
    [{ id: manual }] = await db.insert(s.products).values({ ...base, name: "Manual", priceKobo: 5000n, discountPriceKobo: 4500n }).returning();
    [{ id: warehouseId }] = await db.insert(s.pickupCenters).values({ name: "Test", address: "Test" }).returning();
    await db.insert(s.warehouseStocks).values([{ productId: insured, warehouseId, available: 100 }, { productId: manual, warehouseId, available: 100 }]);
    [{ id: userId }] = await db.insert(s.users).values({ phone: "08000000001" }).returning();
    [{ id: cashPlan }] = await db.insert(s.bnplPlans).values({ name: "Pay Now", durationMonths: 0 }).returning();
    [{ id: creditPlan }] = await db.insert(s.bnplPlans).values({ name: "Pay in one day", durationMonths: 0, durationDays: 1 }).returning();
    [{ id: bundleId }] = await db.insert(s.bundles).values({ name: "Mixed", slug: "mixed-test", imageUrl: "test", active: true, bundlePriceKobo: 15930n }).returning();
    await db.insert(s.bundleItems).values([{ bundleId, productId: insured, quantity: 1 }, { bundleId, productId: manual, quantity: 1 }]);
    service = new OrdersService(db, {} as never, { assertTxnPin: vi.fn().mockResolvedValue(undefined) } as never,
      { assertSubmitted: vi.fn().mockResolvedValue(undefined) } as never, { send: vi.fn().mockResolvedValue(undefined) } as never);
    catalog = new CatalogService(db); bundleCatalog = new BundlesService(db);
  }, 60000);
  afterAll(async () => test?.close());
  const input = (bnplPlanId: string, items = [{ productId: insured, quantity: 2 }, { productId: manual, quantity: 1 }]) => ({ bnplPlanId, items, pickupCenterId: warehouseId, pickupDate: new Date(), txnPin: "1234" });

  it("publishes both prices without exposing supplier costs", async () => {
    const rows = await catalog.listPublishedProducts();
    expect(rows.find(row => row.id === insured)).toMatchObject({ price: 132, payNowPrice: 120 });
    expect(rows.find(row => row.id === manual)).toMatchObject({ price: 50, discountPrice: 45, payNowPrice: 45 });
    expect(rows.find(row => row.id === insured)).not.toHaveProperty("costPriceKobo");
    expect((await bundleCatalog.findBySlug("mixed-test")).payNowPrice).toBe(148.5);
  });
  it("excludes insurance for Pay Now, including fee recalculation and saved line prices", async () => {
    const order = await service.create(userId, { ...input(cashPlan), expectedSubtotalNaira: 285 });
    expect(order).toMatchObject({ subtotal: 285, serviceFee: 8.55, total: 793.55 });
    expect(order.items.find(row => row.productId === insured)?.unitPrice).toBe(120);
    expect((await db.select().from(s.products).where(eq(s.products.id, insured)))[0].priceKobo).toBe(13200n);
    const credit = await service.create(userId, { ...input(creditPlan), expectedSubtotalNaira: 309 });
    expect(credit).toMatchObject({ subtotal: 309, serviceFee: 9.27, total: 818.27 });
    expect(credit.items.find(row => row.productId === insured)?.unitPrice).toBe(132);
  });
  it("preserves the bundle discount proportion and uses the same cash price in preview and ordering", async () => {
    const order = await service.create(userId, { ...input(cashPlan), items: [{ bundleId, quantity: 2 }], expectedSubtotalNaira: 297 });
    expect(order.subtotal).toBe(297);
    expect(order.items[0]).toMatchObject({ unitPrice: 148.5 });
    expect(order.items[0].components.find(row => row.productId === insured)?.unitPrice).toBe(120);
    const credit = await service.create(userId, { ...input(creditPlan), items: [{ bundleId, quantity: 2 }], expectedSubtotalNaira: 318.6 });
    expect(credit.items[0].unitPrice).toBe(159.3);
  });
  it("rejects a stale insured subtotal for Pay Now and rolls back stock reservations", async () => {
    const [before] = await db.select().from(s.products).where(eq(s.products.id, insured));
    await expect(service.create(userId, { ...input(cashPlan), expectedSubtotalNaira: 309 })).rejects.toThrow("prices have changed");
    const [after] = await db.select().from(s.products).where(eq(s.products.id, insured));
    expect(after.stockQuantity).toBe(before.stockQuantity);
  });
  it("handles zero insurance, legacy discounts and one-kobo rounding without removing markup", async () => {
    const [product] = await db.select().from(s.products).where(eq(s.products.id, insured));
    expect(payNowProductPrice(product, { markupPercent: 20, insurancePercent: 0 })).toBe(13200n);
    expect(payNowProductPrice({ ...product, discountPriceKobo: 6600n }, { markupPercent: 20, insurancePercent: 10 })).toBe(6000n);
    expect(payNowProductPrice({ ...product, discountPriceKobo: 1n }, { markupPercent: 20, insurancePercent: 1000 })).toBe(1n);
    const [bundle] = await db.select().from(s.bundles).where(eq(s.bundles.id, bundleId));
    expect(payNowBundlePrice({ ...bundle, bundlePriceKobo: 1n }, [{ product, quantity: 1 }], { markupPercent: 20, insurancePercent: 1000 })).toBe(1n);
  });
});
