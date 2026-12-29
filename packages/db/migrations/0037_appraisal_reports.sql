CREATE TABLE "appraisal_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"recommendation" text NOT NULL,
	"source" text NOT NULL,
	"report_date" date NOT NULL,
	"findings" text NOT NULL,
	"next_steps" text,
	"created_by_staff_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "appraisal_reports" ADD CONSTRAINT "appraisal_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appraisal_reports" ADD CONSTRAINT "appraisal_reports_created_by_staff_id_staff_id_fk" FOREIGN KEY ("created_by_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "appraisal_reports_user_idx" ON "appraisal_reports" USING btree ("user_id","created_at");
