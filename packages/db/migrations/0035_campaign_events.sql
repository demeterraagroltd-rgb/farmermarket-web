CREATE TABLE campaign_events (
  visitor uuid NOT NULL,
  source text NOT NULL,
  campaign text NOT NULL,
  event text NOT NULL,
  reference uuid,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(event, reference)
);
--> statement-breakpoint
CREATE INDEX campaign_events_time ON campaign_events(recorded_at);
--> statement-breakpoint
CREATE UNIQUE INDEX campaign_steps ON campaign_events(visitor,source,campaign,event)
WHERE reference IS NULL;
