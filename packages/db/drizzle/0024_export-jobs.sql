CREATE TABLE `export_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`member_id` text NOT NULL,
	`membership_state_version` integer NOT NULL,
	`scope` text NOT NULL,
	`format` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`payload_fingerprint` text NOT NULL,
	`created_at` text NOT NULL,
	`expires_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "export_jobs_scope" CHECK("export_jobs"."scope" IN ('own_history', 'organization_management')),
	CONSTRAINT "export_jobs_format" CHECK("export_jobs"."format" IN ('json', 'markdown')),
	CONSTRAINT "export_jobs_identifiers" CHECK(length(trim("export_jobs"."member_id")) > 0 AND "export_jobs"."membership_state_version" >= 0 AND length("export_jobs"."idempotency_key") BETWEEN 16 AND 128 AND length("export_jobs"."payload_fingerprint") = 64),
	CONSTRAINT "export_jobs_expiry" CHECK(length("export_jobs"."created_at") = 24 AND length("export_jobs"."expires_at") = 24 AND "export_jobs"."expires_at" > "export_jobs"."created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `export_jobs_idempotency_unique` ON `export_jobs` (`user_id`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `export_jobs_user_expires_idx` ON `export_jobs` (`user_id`,`expires_at`);