CREATE TABLE `artifact_versions` (
	`draft_id` text NOT NULL,
	`version` integer NOT NULL,
	`text` text NOT NULL,
	`saved_by` text NOT NULL,
	`saved_at` text NOT NULL,
	PRIMARY KEY(`draft_id`, `version`),
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "artifact_versions_version" CHECK(typeof("artifact_versions"."version") = 'integer' AND "artifact_versions"."version" >= 1),
	CONSTRAINT "artifact_versions_text_size" CHECK(length(CAST("artifact_versions"."text" AS BLOB)) <= 262144)
);
--> statement-breakpoint
CREATE TABLE `content_idempotency_records` (
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`payload_fingerprint` text NOT NULL,
	`response_json` text NOT NULL,
	`response_status` integer NOT NULL,
	`created_at` text NOT NULL,
	`retention_expires_at` text NOT NULL,
	PRIMARY KEY(`organization_id`, `user_id`, `idempotency_key`),
	CONSTRAINT "content_idempotency_key" CHECK(length("content_idempotency_records"."idempotency_key") BETWEEN 16 AND 128),
	CONSTRAINT "content_idempotency_fingerprint" CHECK(length("content_idempotency_records"."payload_fingerprint") = 64),
	CONSTRAINT "content_idempotency_response" CHECK("content_idempotency_records"."response_status" IN (200, 201) AND json_valid("content_idempotency_records"."response_json") AND json_type("content_idempotency_records"."response_json", '$.text') IS NULL AND json_type("content_idempotency_records"."response_json", '$.content') IS NULL),
	CONSTRAINT "content_idempotency_retention" CHECK("content_idempotency_records"."retention_expires_at" > "content_idempotency_records"."created_at")
);
--> statement-breakpoint
CREATE TABLE `content_transaction_guards` (
	`id` text PRIMARY KEY NOT NULL,
	`assertion` integer NOT NULL,
	CONSTRAINT "content_transaction_guards_assertion" CHECK("content_transaction_guards"."assertion" = 1)
);
--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`artifact_id` text NOT NULL,
	`feature_id` text NOT NULL,
	`revision` integer DEFAULT 1 NOT NULL,
	`last_version` integer DEFAULT 0 NOT NULL,
	`text` text NOT NULL,
	`retention_expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "drafts_feature" CHECK("drafts"."feature_id" IN ('mail', 'seisaku', 'youroku')),
	CONSTRAINT "drafts_revision" CHECK(typeof("drafts"."revision") = 'integer' AND "drafts"."revision" >= 1 AND typeof("drafts"."last_version") = 'integer' AND "drafts"."last_version" >= 0),
	CONSTRAINT "drafts_text_size" CHECK(length(CAST("drafts"."text" AS BLOB)) <= 262144),
	CONSTRAINT "drafts_retention" CHECK("drafts"."retention_expires_at" > "drafts"."created_at" AND "drafts"."updated_at" >= "drafts"."created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_run_unique` ON `drafts` (`run_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_owner_artifact_unique` ON `drafts` (`organization_id`,`user_id`,`artifact_id`);--> statement-breakpoint
CREATE TABLE `shared_artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`author_user_id` text,
	`author_member_id` text NOT NULL,
	`feature_id` text NOT NULL,
	`visibility` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`text` text NOT NULL,
	`created_at` text NOT NULL,
	`retention_expires_at` text NOT NULL,
	`revoked_at` text,
	`delete_after` text,
	FOREIGN KEY (`author_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "shared_artifacts_feature" CHECK("shared_artifacts"."feature_id" IN ('mail', 'seisaku', 'youroku')),
	CONSTRAINT "shared_artifacts_visibility" CHECK("shared_artifacts"."visibility" IN ('organization', 'administrators')),
	CONSTRAINT "shared_artifacts_status" CHECK("shared_artifacts"."status" IN ('active', 'revoked', 'deleted')),
	CONSTRAINT "shared_artifacts_text_size" CHECK(length(CAST("shared_artifacts"."text" AS BLOB)) <= 262144),
	CONSTRAINT "shared_artifacts_retention" CHECK("shared_artifacts"."retention_expires_at" > "shared_artifacts"."created_at"),
	CONSTRAINT "shared_artifacts_revocation" CHECK(("shared_artifacts"."status" = 'active' AND "shared_artifacts"."revoked_at" IS NULL AND "shared_artifacts"."delete_after" IS NULL) OR ("shared_artifacts"."status" IN ('revoked', 'deleted') AND "shared_artifacts"."revoked_at" IS NOT NULL AND "shared_artifacts"."delete_after" > "shared_artifacts"."revoked_at"))
);
--> statement-breakpoint
CREATE INDEX `shared_artifacts_organization_created_idx` ON `shared_artifacts` (`organization_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `shared_artifacts_retention_idx` ON `shared_artifacts` (`retention_expires_at`,`id`);