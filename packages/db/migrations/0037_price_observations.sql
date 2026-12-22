CREATE TABLE "price_observations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "product_id" uuid NOT NULL REFERENCES "products"("id"),
  "source_name" text NOT NULL,
  "source_type" text NOT NULL,
  "source_url" text,
  "location" text DEFAULT '' NOT NULL,
  "price_kobo" bigint NOT NULL,
  "observed_on" date NOT NULL,
  "note" text DEFAULT '' NOT NULL,
  "recorded_by" uuid REFERENCES "staff"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "price_observation_positive" CHECK ("price_kobo" > 0),
  CONSTRAINT "price_observation_source_type" CHECK ("source_type" IN ('online', 'market', 'wholesale')),
  CONSTRAINT "price_observation_source_name" CHECK (length(trim("source_name")) > 0)
);
--> statement-breakpoint
CREATE INDEX "price_observations_product_day" ON "price_observations" ("product_id", "observed_on");
--> statement-breakpoint
INSERT INTO "config" ("key", "value") VALUES ('price_suggestion_policy', '{"default":{"minMarginPercent":5,"positionPercent":100,"maxAgeDays":14,"minSources":2,"roundToNaira":50},"categories":{}}'::jsonb) ON CONFLICT ("key") DO NOTHING;
