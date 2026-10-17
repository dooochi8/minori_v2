CREATE TABLE `ai_generated_image_staging` (
	`run_id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`object_key` text NOT NULL,
	`sha256` text NOT NULL,
	`byte_length` integer NOT NULL,
	`retention_expires_at` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "ai_generated_image_staging_status" CHECK("ai_generated_image_staging"."status" IN ('staging', 'published', 'purging', 'purged')),
	CONSTRAINT "ai_generated_image_staging_metadata" CHECK(length(trim("ai_generated_image_staging"."run_id")) > 0 AND length(trim("ai_generated_image_staging"."organization_id")) > 0 AND length(trim("ai_generated_image_staging"."user_id")) > 0 AND length(trim("ai_generated_image_staging"."object_key")) > 0 AND length("ai_generated_image_staging"."sha256") = 64 AND "ai_generated_image_staging"."sha256" NOT GLOB '*[^0-9a-f]*' AND typeof("ai_generated_image_staging"."byte_length") = 'integer' AND "ai_generated_image_staging"."byte_length" BETWEEN 1 AND 5242880 AND "ai_generated_image_staging"."retention_expires_at" > "ai_generated_image_staging"."created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_generated_image_staging_key_unique` ON `ai_generated_image_staging` (`object_key`);--> statement-breakpoint
CREATE INDEX `ai_generated_image_staging_cleanup_idx` ON `ai_generated_image_staging` (`retention_expires_at`,`run_id`);--> statement-breakpoint
ALTER TABLE `ai_idempotency_records` ADD `regeneration_request_fingerprint` text;