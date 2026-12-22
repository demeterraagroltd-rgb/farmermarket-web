import { bigint, check, date, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { staff } from "./identity.js";
import { products } from "./catalog.js";

// Competitor selling prices staff have seen for the same pack as one of our
// products (online shop, open market or wholesale app). They feed price
// suggestions only; they never change a product price by themselves.
// Supplier costs are not recorded here — they belong on the product.
export const priceObservations = pgTable(
  "price_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id").notNull().references(() => products.id),
    sourceName: text("source_name").notNull(),
    sourceType: text("source_type").notNull(), // 'online' | 'market' | 'wholesale'
    sourceUrl: text("source_url"),
    location: text("location").notNull().default(""),
    priceKobo: bigint("price_kobo", { mode: "bigint" }).notNull(),
    observedOn: date("observed_on").notNull(),
    note: text("note").notNull().default(""),
    recordedBy: uuid("recorded_by").references(() => staff.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("price_observation_positive", sql`${table.priceKobo} > 0`),
    check("price_observation_source_type", sql`${table.sourceType} IN ('online', 'market', 'wholesale')`),
    check("price_observation_source_name", sql`length(trim(${table.sourceName})) > 0`),
    index("price_observations_product_day").on(table.productId, table.observedOn),
  ],
);
