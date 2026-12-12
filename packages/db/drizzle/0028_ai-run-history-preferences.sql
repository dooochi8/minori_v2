CREATE TABLE `ai_run_history_preferences` (
	`run_id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`title` text,
	`pinned_at` text,
	`archived_at` text,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_run_history_preferences_identifiers_nonempty" CHECK(length(trim("ai_run_history_preferences"."run_id")) > 0 AND length(trim("ai_run_history_preferences"."organization_id")) > 0 AND length(trim("ai_run_history_preferences"."user_id")) > 0),
	CONSTRAINT "ai_run_history_preferences_title" CHECK("ai_run_history_preferences"."title" IS NULL OR (length(trim("ai_run_history_preferences"."title")) > 0 AND length("ai_run_history_preferences"."title") <= 80 AND "ai_run_history_preferences"."title" = trim("ai_run_history_preferences"."title"))),
	CONSTRAINT "ai_run_history_preferences_instants" CHECK(length("ai_run_history_preferences"."updated_at") = 24 AND ("ai_run_history_preferences"."pinned_at" IS NULL OR length("ai_run_history_preferences"."pinned_at") = 24) AND ("ai_run_history_preferences"."archived_at" IS NULL OR length("ai_run_history_preferences"."archived_at") = 24))
);
--> statement-breakpoint
CREATE INDEX `ai_run_history_preferences_owner_idx` ON `ai_run_history_preferences` (`organization_id`,`user_id`);