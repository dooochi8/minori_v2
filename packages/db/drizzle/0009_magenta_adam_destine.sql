CREATE TABLE `ai_attempts` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`attempt_number` integer NOT NULL,
	`provider_id` text NOT NULL,
	`model_id` text NOT NULL,
	`status` text NOT NULL,
	`provider_request_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_attempts_identifiers_nonempty" CHECK(length(trim("ai_attempts"."id")) > 0 AND length(trim("ai_attempts"."run_id")) > 0 AND length(trim("ai_attempts"."provider_id")) > 0 AND length(trim("ai_attempts"."model_id")) > 0 AND length(trim("ai_attempts"."created_at")) > 0 AND length(trim("ai_attempts"."updated_at")) > 0),
	CONSTRAINT "ai_attempts_number" CHECK(typeof("ai_attempts"."attempt_number") = 'integer' AND "ai_attempts"."attempt_number" >= 1 AND "ai_attempts"."attempt_number" <= 2),
	CONSTRAINT "ai_attempts_status" CHECK("ai_attempts"."status" IN ('queued', 'running', 'succeeded', 'failed', 'unknown'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_attempts_run_number_unique` ON `ai_attempts` (`run_id`,`attempt_number`);--> statement-breakpoint
CREATE TABLE `ai_dispatch_outbox` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`attempt_id` text NOT NULL,
	`dispatch_key` text NOT NULL,
	`status` text NOT NULL,
	`attempt_count` integer DEFAULT 0 NOT NULL,
	`lease_token` text,
	`lease_expires_at` text,
	`last_error_code` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`attempt_id`) REFERENCES `ai_attempts`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_dispatch_outbox_identifiers_nonempty" CHECK(length(trim("ai_dispatch_outbox"."id")) > 0 AND length(trim("ai_dispatch_outbox"."run_id")) > 0 AND length(trim("ai_dispatch_outbox"."attempt_id")) > 0 AND length(trim("ai_dispatch_outbox"."dispatch_key")) > 0 AND length(trim("ai_dispatch_outbox"."created_at")) > 0 AND length(trim("ai_dispatch_outbox"."updated_at")) > 0),
	CONSTRAINT "ai_dispatch_outbox_status" CHECK("ai_dispatch_outbox"."status" IN ('pending', 'leased', 'completed', 'unknown')),
	CONSTRAINT "ai_dispatch_outbox_attempt_count" CHECK(typeof("ai_dispatch_outbox"."attempt_count") = 'integer' AND "ai_dispatch_outbox"."attempt_count" >= 0),
	CONSTRAINT "ai_dispatch_outbox_lease_group" CHECK(("ai_dispatch_outbox"."status" IN ('pending', 'completed', 'unknown') AND "ai_dispatch_outbox"."lease_token" IS NULL AND "ai_dispatch_outbox"."lease_expires_at" IS NULL) OR ("ai_dispatch_outbox"."status" = 'leased' AND "ai_dispatch_outbox"."lease_token" IS NOT NULL AND length(trim("ai_dispatch_outbox"."lease_token")) > 0 AND "ai_dispatch_outbox"."lease_expires_at" IS NOT NULL AND length(trim("ai_dispatch_outbox"."lease_expires_at")) > 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_dispatch_outbox_key_unique` ON `ai_dispatch_outbox` (`dispatch_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `ai_dispatch_outbox_run_attempt_unique` ON `ai_dispatch_outbox` (`run_id`,`attempt_id`);--> statement-breakpoint
CREATE TABLE `ai_dispatch_transaction_guards` (
	`id` text PRIMARY KEY NOT NULL,
	`assertion` integer NOT NULL,
	CONSTRAINT "ai_dispatch_transaction_guards_assertion" CHECK("ai_dispatch_transaction_guards"."assertion" = 1)
);
--> statement-breakpoint
CREATE TABLE `ai_idempotency_records` (
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`operation` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`payload_fingerprint` text NOT NULL,
	`run_id` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`organization_id`, `user_id`, `operation`, `idempotency_key`),
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_idempotency_identifiers_nonempty" CHECK(length(trim("ai_idempotency_records"."organization_id")) > 0 AND length(trim("ai_idempotency_records"."user_id")) > 0 AND length(trim("ai_idempotency_records"."operation")) > 0 AND length(trim("ai_idempotency_records"."idempotency_key")) > 0 AND length(trim("ai_idempotency_records"."payload_fingerprint")) > 0 AND length(trim("ai_idempotency_records"."run_id")) > 0 AND length(trim("ai_idempotency_records"."created_at")) > 0)
);
--> statement-breakpoint
CREATE INDEX `ai_idempotency_scope_key_idx` ON `ai_idempotency_records` (`organization_id`,`operation`,`idempotency_key`);--> statement-breakpoint
CREATE TABLE `ai_run_events` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`type` text NOT NULL,
	`status` text NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_run_events_identifiers_nonempty" CHECK(length(trim("ai_run_events"."id")) > 0 AND length(trim("ai_run_events"."run_id")) > 0 AND length(trim("ai_run_events"."type")) > 0 AND length(trim("ai_run_events"."status")) > 0 AND length(trim("ai_run_events"."payload_json")) > 0 AND length(trim("ai_run_events"."created_at")) > 0),
	CONSTRAINT "ai_run_events_sequence" CHECK(typeof("ai_run_events"."sequence") = 'integer' AND "ai_run_events"."sequence" >= 1),
	CONSTRAINT "ai_run_events_type" CHECK("ai_run_events"."type" IN ('accepted', 'status', 'delta', 'artifact', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "ai_run_events_status" CHECK("ai_run_events"."status" IN ('queued', 'running', 'streaming', 'succeeded', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_run_events_run_sequence_unique` ON `ai_run_events` (`run_id`,`sequence`);--> statement-breakpoint
CREATE TABLE `ai_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`feature_id` text NOT NULL,
	`parent_run_id` text,
	`operation` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`payload_fingerprint` text NOT NULL,
	`status` text NOT NULL,
	`settlement_status` text NOT NULL,
	`result_reference` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	CONSTRAINT "ai_runs_identifiers_nonempty" CHECK(length(trim("ai_runs"."id")) > 0 AND length(trim("ai_runs"."organization_id")) > 0 AND length(trim("ai_runs"."user_id")) > 0 AND length(trim("ai_runs"."feature_id")) > 0 AND length(trim("ai_runs"."operation")) > 0 AND length(trim("ai_runs"."idempotency_key")) > 0 AND length(trim("ai_runs"."payload_fingerprint")) > 0 AND length(trim("ai_runs"."created_at")) > 0 AND length(trim("ai_runs"."updated_at")) > 0),
	CONSTRAINT "ai_runs_status" CHECK("ai_runs"."status" IN ('queued', 'running', 'streaming', 'succeeded', 'failed', 'cancelled')),
	CONSTRAINT "ai_runs_settlement_status" CHECK("ai_runs"."settlement_status" IN ('not_started', 'settled', 'reconciliation_pending')),
	CONSTRAINT "ai_runs_version" CHECK(typeof("ai_runs"."version") = 'integer' AND "ai_runs"."version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ai_runs_idempotency_unique` ON `ai_runs` (`organization_id`,`user_id`,`operation`,`idempotency_key`);--> statement-breakpoint
CREATE INDEX `ai_runs_organization_updated_idx` ON `ai_runs` (`organization_id`,`updated_at`);