CREATE TABLE `__new_ai_run_results` (
	`run_id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`result_reference` text NOT NULL,
	`content` text NOT NULL,
	`retention_expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_run_results_identifiers" CHECK(length(trim("__new_ai_run_results"."run_id")) > 0 AND length(trim("__new_ai_run_results"."organization_id")) > 0 AND length(trim("__new_ai_run_results"."user_id")) > 0 AND length("__new_ai_run_results"."result_reference") BETWEEN 1 AND 256),
	CONSTRAINT "ai_run_results_content_size" CHECK(length(CAST("__new_ai_run_results"."content" AS BLOB)) <= 262144),
	CONSTRAINT "ai_run_results_retention" CHECK(length("__new_ai_run_results"."created_at") = 24 AND length("__new_ai_run_results"."retention_expires_at") = 24 AND "__new_ai_run_results"."retention_expires_at" > "__new_ai_run_results"."created_at")
);
--> statement-breakpoint
INSERT INTO `__new_ai_run_results`("run_id", "organization_id", "user_id", "result_reference", "content", "retention_expires_at", "created_at") SELECT "run_id", "organization_id", "user_id", "result_reference", "content", "retention_expires_at", "created_at" FROM `ai_run_results`;--> statement-breakpoint
DROP TABLE `ai_run_results`;--> statement-breakpoint
ALTER TABLE `__new_ai_run_results` RENAME TO `ai_run_results`;--> statement-breakpoint
CREATE INDEX `ai_run_results_organization_retention_idx` ON `ai_run_results` (`organization_id`,`retention_expires_at`);