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
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_organization_states` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`is_test` integer DEFAULT 0 NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "organization_states_status" CHECK("__new_organization_states"."status" IN ('active', 'suspended', 'deleted')),
	CONSTRAINT "organization_states_is_test" CHECK(typeof("__new_organization_states"."is_test") = 'integer' AND "__new_organization_states"."is_test" IN (0, 1)),
	CONSTRAINT "organization_states_version" CHECK(typeof("__new_organization_states"."version") = 'integer' AND "__new_organization_states"."version" >= 1),
	CONSTRAINT "organization_states_timestamps" CHECK(typeof("__new_organization_states"."created_at_ms") = 'integer' AND "__new_organization_states"."created_at_ms" >= 0 AND typeof("__new_organization_states"."updated_at_ms") = 'integer' AND "__new_organization_states"."updated_at_ms" >= "__new_organization_states"."created_at_ms")
);
--> statement-breakpoint
INSERT INTO `__new_organization_states`("organization_id", "status", "is_test", "version", "created_at_ms", "updated_at_ms") SELECT "organization_id", "status", 0, "version", "created_at_ms", "updated_at_ms" FROM `organization_states`;--> statement-breakpoint
DROP TABLE `organization_states`;--> statement-breakpoint
ALTER TABLE `__new_organization_states` RENAME TO `organization_states`;--> statement-breakpoint
PRAGMA foreign_keys=ON;