CREATE TABLE `ai_run_inputs` (
	`run_id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`input_json` text NOT NULL,
	`retention_expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_run_inputs_identifiers_nonempty" CHECK(length(trim("ai_run_inputs"."run_id")) > 0 AND length(trim("ai_run_inputs"."organization_id")) > 0 AND length(trim("ai_run_inputs"."user_id")) > 0 AND length(trim("ai_run_inputs"."input_json")) > 0 AND length(trim("ai_run_inputs"."retention_expires_at")) > 0 AND length(trim("ai_run_inputs"."created_at")) > 0)
);
--> statement-breakpoint
CREATE INDEX `ai_run_inputs_organization_retention_idx` ON `ai_run_inputs` (`organization_id`,`retention_expires_at`);