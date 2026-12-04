CREATE TABLE "credit_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"financial_summary_id" uuid,
	"requested_by_staff_id" uuid,
	"policy_version" integer NOT NULL,
	"features" jsonb NOT NULL,
	"policy_decision" text NOT NULL,
	"policy_score" smallint NOT NULL,
	"policy_band" text NOT NULL,
	"policy_limit_kobo" bigint NOT NULL,
	"policy_result" jsonb NOT NULL,
	"ai_status" text NOT NULL,
	"ai_model" text,
	"ai_result" jsonb,
	"ai_error" text,
	"ai_latency_ms" integer,
	"final_decision" text NOT NULL,
	"final_limit_kobo" bigint NOT NULL,
	"final_monthly_repayment_kobo" bigint NOT NULL,
	"final_tier" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credit_assessments" ADD CONSTRAINT "credit_assessments_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_assessments" ADD CONSTRAINT "credit_assessments_financial_summary_id_financial_summaries_id_fk" FOREIGN KEY ("financial_summary_id") REFERENCES "public"."financial_summaries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_assessments" ADD CONSTRAINT "credit_assessments_requested_by_staff_id_staff_id_fk" FOREIGN KEY ("requested_by_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "credit_assessments_user_idx" ON "credit_assessments" USING btree ("user_id","created_at");