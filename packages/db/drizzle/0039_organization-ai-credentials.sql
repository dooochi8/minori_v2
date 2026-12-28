CREATE TABLE `ai_key_attempt_limits` (
	`scope` text NOT NULL,
	`subject_hash` text NOT NULL,
	`window_start_ms` integer NOT NULL,
	`attempt_count` integer NOT NULL,
	PRIMARY KEY(`scope`, `subject_hash`),
	CONSTRAINT "ai_key_attempt_limits_scope" CHECK("ai_key_attempt_limits"."scope" IN ('password', 'confirmation')),
	CONSTRAINT "ai_key_attempt_limits_subject_hash" CHECK(length("ai_key_attempt_limits"."subject_hash") = 64 AND "ai_key_attempt_limits"."subject_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "ai_key_attempt_limits_window_start_ms" CHECK(typeof("ai_key_attempt_limits"."window_start_ms") = 'integer' AND "ai_key_attempt_limits"."window_start_ms" >= 0),
	CONSTRAINT "ai_key_attempt_limits_attempt_count" CHECK(typeof("ai_key_attempt_limits"."attempt_count") = 'integer' AND "ai_key_attempt_limits"."attempt_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX `ai_key_attempt_limits_window_start_idx` ON `ai_key_attempt_limits` (`window_start_ms`);--> statement-breakpoint
CREATE TABLE `organization_ai_credentials` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`provider` text NOT NULL,
	`ciphertext` text NOT NULL,
	`iv` text NOT NULL,
	`key_version` integer NOT NULL,
	`status` text NOT NULL,
	`state_version` integer NOT NULL,
	`registered_by_user_id` text,
	`registered_at_ms` integer NOT NULL,
	`confirmed_at_ms` integer NOT NULL,
	`paid_key_confirmed_at_ms` integer,
	`last_failure_kind` text,
	`last_failure_at_ms` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`registered_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "organization_ai_credentials_id_nonempty" CHECK(length(trim("organization_ai_credentials"."id")) > 0),
	CONSTRAINT "organization_ai_credentials_provider" CHECK("organization_ai_credentials"."provider" IN ('anthropic', 'google')),
	CONSTRAINT "organization_ai_credentials_ciphertext" CHECK(length("organization_ai_credentials"."ciphertext") >= 24 AND "organization_ai_credentials"."ciphertext" NOT GLOB '*[^A-Za-z0-9+/=]*'),
	CONSTRAINT "organization_ai_credentials_iv" CHECK(length("organization_ai_credentials"."iv") = 16 AND "organization_ai_credentials"."iv" NOT GLOB '*[^A-Za-z0-9+/]*'),
	CONSTRAINT "organization_ai_credentials_key_version" CHECK(typeof("organization_ai_credentials"."key_version") = 'integer' AND "organization_ai_credentials"."key_version" >= 1),
	CONSTRAINT "organization_ai_credentials_status" CHECK("organization_ai_credentials"."status" IN ('usable', 'needs_check')),
	CONSTRAINT "organization_ai_credentials_state_version" CHECK(typeof("organization_ai_credentials"."state_version") = 'integer' AND "organization_ai_credentials"."state_version" >= 1),
	CONSTRAINT "organization_ai_credentials_times" CHECK(typeof("organization_ai_credentials"."registered_at_ms") = 'integer' AND "organization_ai_credentials"."registered_at_ms" >= 0 AND typeof("organization_ai_credentials"."confirmed_at_ms") = 'integer' AND "organization_ai_credentials"."confirmed_at_ms" >= "organization_ai_credentials"."registered_at_ms"),
	CONSTRAINT "organization_ai_credentials_paid_key" CHECK(("organization_ai_credentials"."provider" = 'google' AND "organization_ai_credentials"."paid_key_confirmed_at_ms" IS NOT NULL AND typeof("organization_ai_credentials"."paid_key_confirmed_at_ms") = 'integer' AND "organization_ai_credentials"."paid_key_confirmed_at_ms" >= 0) OR ("organization_ai_credentials"."provider" = 'anthropic' AND "organization_ai_credentials"."paid_key_confirmed_at_ms" IS NULL)),
	CONSTRAINT "organization_ai_credentials_last_failure" CHECK(("organization_ai_credentials"."last_failure_kind" IS NULL AND "organization_ai_credentials"."last_failure_at_ms" IS NULL) OR ("organization_ai_credentials"."last_failure_kind" IS NOT NULL AND "organization_ai_credentials"."last_failure_kind" IN ('key_rejected', 'permission_denied', 'model_unavailable', 'billing_blocked') AND "organization_ai_credentials"."last_failure_at_ms" IS NOT NULL AND typeof("organization_ai_credentials"."last_failure_at_ms") = 'integer' AND "organization_ai_credentials"."last_failure_at_ms" >= 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_ai_credentials_organization_provider_unique` ON `organization_ai_credentials` (`organization_id`,`provider`);--> statement-breakpoint
CREATE INDEX `organization_ai_credentials_key_version_idx` ON `organization_ai_credentials` (`key_version`);--> statement-breakpoint
CREATE INDEX `organization_ai_credentials_registered_by_idx` ON `organization_ai_credentials` (`registered_by_user_id`);