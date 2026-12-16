CREATE TABLE `deletion_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`user_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`status` text NOT NULL,
	`requested_at_ms` integer NOT NULL,
	`purge_at_ms` integer NOT NULL,
	`cancelled_at_ms` integer,
	`purged_at_ms` integer,
	`last_purge_attempt_at_ms` integer,
	CONSTRAINT "deletion_jobs_last_purge_attempt" CHECK("deletion_jobs"."last_purge_attempt_at_ms" IS NULL OR (typeof("deletion_jobs"."last_purge_attempt_at_ms") = 'integer' AND "deletion_jobs"."last_purge_attempt_at_ms" >= "deletion_jobs"."purge_at_ms")),
	CONSTRAINT "deletion_jobs_identifiers" CHECK(length(trim("deletion_jobs"."id")) > 0 AND length(trim("deletion_jobs"."user_id")) > 0 AND length("deletion_jobs"."idempotency_key") BETWEEN 16 AND 128),
	CONSTRAINT "deletion_jobs_scope" CHECK("deletion_jobs"."scope" IN ('account')),
	CONSTRAINT "deletion_jobs_status" CHECK("deletion_jobs"."status" IN ('pending', 'cancelled', 'purged')),
	CONSTRAINT "deletion_jobs_window" CHECK(typeof("deletion_jobs"."requested_at_ms") = 'integer' AND "deletion_jobs"."requested_at_ms" >= 0 AND typeof("deletion_jobs"."purge_at_ms") = 'integer' AND "deletion_jobs"."purge_at_ms" > "deletion_jobs"."requested_at_ms"),
	CONSTRAINT "deletion_jobs_state" CHECK(("deletion_jobs"."status" = 'pending' AND "deletion_jobs"."cancelled_at_ms" IS NULL AND "deletion_jobs"."purged_at_ms" IS NULL) OR ("deletion_jobs"."status" = 'cancelled' AND typeof("deletion_jobs"."cancelled_at_ms") = 'integer' AND "deletion_jobs"."cancelled_at_ms" >= "deletion_jobs"."requested_at_ms" AND "deletion_jobs"."cancelled_at_ms" < "deletion_jobs"."purge_at_ms" AND "deletion_jobs"."purged_at_ms" IS NULL) OR ("deletion_jobs"."status" = 'purged' AND "deletion_jobs"."cancelled_at_ms" IS NULL AND typeof("deletion_jobs"."purged_at_ms") = 'integer' AND "deletion_jobs"."purged_at_ms" >= "deletion_jobs"."purge_at_ms"))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deletion_jobs_idempotency_unique` ON `deletion_jobs` (`user_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `deletion_jobs_pending_account_unique` ON `deletion_jobs` (`user_id`) WHERE "deletion_jobs"."scope" = 'account' AND "deletion_jobs"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `deletion_jobs_due_idx` ON `deletion_jobs` (`status`,`purge_at_ms`);--> statement-breakpoint
CREATE TABLE `deletion_tombstones` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text,
	`user_id` text NOT NULL,
	`resource_type` text NOT NULL,
	`resource_id` text NOT NULL,
	`cause` text NOT NULL,
	`requested_at` text NOT NULL,
	`cancellation_deadline` text,
	`purge_due_at` text NOT NULL,
	`d1_completed_at` text,
	`backup_expires_at` text,
	`job_id` text,
	FOREIGN KEY (`job_id`) REFERENCES `deletion_jobs`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "deletion_tombstones_kind" CHECK((
    "deletion_tombstones"."resource_type" = 'account' AND "deletion_tombstones"."cause" = 'user_request'
    AND "deletion_tombstones"."organization_id" IS NULL AND "deletion_tombstones"."job_id" IS NOT NULL
    AND "deletion_tombstones"."resource_id" = "deletion_tombstones"."user_id" AND "deletion_tombstones"."cancellation_deadline" IS NOT NULL
  ) OR (
    "deletion_tombstones"."resource_type" = 'ai_run_input' AND "deletion_tombstones"."cause" = 'retention_expired'
    AND "deletion_tombstones"."organization_id" IS NOT NULL AND "deletion_tombstones"."job_id" IS NULL AND "deletion_tombstones"."cancellation_deadline" IS NULL
  )),
	CONSTRAINT "deletion_tombstones_identity" CHECK(length(trim("deletion_tombstones"."id")) > 0 AND length(trim("deletion_tombstones"."user_id")) > 0 AND length(trim("deletion_tombstones"."resource_id")) > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `deletion_tombstones_resource_cause_unique` ON `deletion_tombstones` (`resource_type`,`resource_id`,`cause`);