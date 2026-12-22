ALTER TABLE campaign_events ADD COLUMN browser_id text, ADD COLUMN browser_agent text,
  ADD COLUMN sent_at timestamptz, ADD COLUMN retry_at timestamptz, ADD COLUMN attempts integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE support_metrics (
  signature text PRIMARY KEY, event text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX support_metrics_time ON support_metrics(recorded_at);
