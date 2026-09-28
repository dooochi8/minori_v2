CREATE TABLE `file_initialize_idempotency_records` (
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`operation` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`payload_fingerprint` text NOT NULL,
	`file_id` text NOT NULL,
	`status` text NOT NULL,
	`claim_token` text,
	`claim_expires_at_ms` integer,
	`response_upload_url` text,
	`response_expires_at` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `user_id`, `operation`, `idempotency_key`),
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "file_initialize_idempotency_identifiers" CHECK(length(trim("file_initialize_idempotency_records"."organization_id")) > 0 AND length(trim("file_initialize_idempotency_records"."user_id")) > 0 AND "file_initialize_idempotency_records"."operation" = 'initialize' AND length("file_initialize_idempotency_records"."idempotency_key") BETWEEN 1 AND 128 AND length(trim("file_initialize_idempotency_records"."file_id")) > 0 AND length("file_initialize_idempotency_records"."payload_fingerprint") = 64 AND "file_initialize_idempotency_records"."payload_fingerprint" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "file_initialize_idempotency_state" CHECK(("file_initialize_idempotency_records"."status" = 'claimed' AND "file_initialize_idempotency_records"."claim_token" IS NOT NULL AND length(trim("file_initialize_idempotency_records"."claim_token")) > 0 AND typeof("file_initialize_idempotency_records"."claim_expires_at_ms") = 'integer' AND "file_initialize_idempotency_records"."claim_expires_at_ms" >= 0 AND "file_initialize_idempotency_records"."response_upload_url" IS NULL AND "file_initialize_idempotency_records"."response_expires_at" IS NULL) OR ("file_initialize_idempotency_records"."status" = 'committed' AND "file_initialize_idempotency_records"."claim_token" IS NULL AND "file_initialize_idempotency_records"."claim_expires_at_ms" IS NULL AND "file_initialize_idempotency_records"."response_upload_url" IS NOT NULL AND length("file_initialize_idempotency_records"."response_upload_url") BETWEEN 1 AND 4096 AND "file_initialize_idempotency_records"."response_expires_at" IS NOT NULL AND length("file_initialize_idempotency_records"."response_expires_at") = 24)),
	CONSTRAINT "file_initialize_idempotency_numbers" CHECK(typeof("file_initialize_idempotency_records"."revision") = 'integer' AND "file_initialize_idempotency_records"."revision" >= 1 AND typeof("file_initialize_idempotency_records"."created_at_ms") = 'integer' AND "file_initialize_idempotency_records"."created_at_ms" >= 0 AND typeof("file_initialize_idempotency_records"."updated_at_ms") = 'integer' AND "file_initialize_idempotency_records"."updated_at_ms" >= "file_initialize_idempotency_records"."created_at_ms")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `file_initialize_idempotency_file_unique` ON `file_initialize_idempotency_records` (`file_id`);--> statement-breakpoint
CREATE INDEX `file_initialize_idempotency_lease_idx` ON `file_initialize_idempotency_records` (`status`,`claim_expires_at_ms`);