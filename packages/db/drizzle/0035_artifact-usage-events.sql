CREATE TABLE `artifact_usage_events` (
	`organization_id` text NOT NULL,
	`artifact_id` text NOT NULL,
	`event` text NOT NULL,
	`feature_id` text NOT NULL,
	`occurred_at_ms` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `artifact_id`, `event`),
	CONSTRAINT "artifact_usage_events_event" CHECK("artifact_usage_events"."event" IN ('generated', 'copy', 'save', 'share')),
	CONSTRAINT "artifact_usage_events_identifiers" CHECK(length(trim("artifact_usage_events"."organization_id")) > 0 AND length("artifact_usage_events"."artifact_id") BETWEEN 1 AND 256 AND length(trim("artifact_usage_events"."feature_id")) > 0),
	CONSTRAINT "artifact_usage_events_occurred_at_ms" CHECK(typeof("artifact_usage_events"."occurred_at_ms") = 'integer' AND "artifact_usage_events"."occurred_at_ms" >= 0)
);
--> statement-breakpoint
CREATE INDEX `artifact_usage_events_event_occurred_idx` ON `artifact_usage_events` (`event`,`occurred_at_ms`);--> statement-breakpoint
ALTER TABLE `organization_states` ADD `is_test` integer DEFAULT 0 NOT NULL CONSTRAINT "organization_states_is_test" CHECK(typeof("is_test") = 'integer' AND "is_test" IN (0, 1));
