CREATE TABLE `ai_run_results` (
	`run_id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`result_reference` text NOT NULL,
	`content` text NOT NULL,
	`retention_expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "ai_run_results_identifiers" CHECK(length(trim("ai_run_results"."run_id")) > 0 AND length(trim("ai_run_results"."organization_id")) > 0 AND length(trim("ai_run_results"."user_id")) > 0 AND length("ai_run_results"."result_reference") BETWEEN 1 AND 256),
	CONSTRAINT "ai_run_results_content_size" CHECK(length(CAST("ai_run_results"."content" AS BLOB)) <= 65536),
	CONSTRAINT "ai_run_results_retention" CHECK(length("ai_run_results"."created_at") = 24 AND length("ai_run_results"."retention_expires_at") = 24 AND "ai_run_results"."retention_expires_at" > "ai_run_results"."created_at")
);
--> statement-breakpoint
CREATE INDEX `ai_run_results_organization_retention_idx` ON `ai_run_results` (`organization_id`,`retention_expires_at`);--> statement-breakpoint
CREATE TABLE `tenant_invitation_deliveries` (
	`id` text PRIMARY KEY NOT NULL,
	`invitation_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`actor_user_id` text NOT NULL,
	`operation_id` text NOT NULL,
	`operation_kind` text NOT NULL,
	`token_version` integer NOT NULL,
	`status` text,
	`provider_id` text,
	`payload_hash` text NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`invitation_id`) REFERENCES `tenant_invitations`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`actor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tenant_invitation_deliveries_identifiers" CHECK(length(trim("tenant_invitation_deliveries"."id")) > 0 AND length(trim("tenant_invitation_deliveries"."invitation_id")) > 0 AND length(trim("tenant_invitation_deliveries"."organization_id")) > 0 AND length(trim("tenant_invitation_deliveries"."actor_user_id")) > 0 AND length("tenant_invitation_deliveries"."operation_id") BETWEEN 16 AND 128 AND length("tenant_invitation_deliveries"."payload_hash") = 64 AND "tenant_invitation_deliveries"."payload_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "tenant_invitation_deliveries_state" CHECK(("tenant_invitation_deliveries"."operation_kind" IN ('create', 'resend') AND "tenant_invitation_deliveries"."status" IS NOT NULL AND "tenant_invitation_deliveries"."status" IN ('queued', 'sent', 'failed', 'unknown')) OR ("tenant_invitation_deliveries"."operation_kind" IN ('accept', 'revoke') AND "tenant_invitation_deliveries"."status" IS NULL AND "tenant_invitation_deliveries"."provider_id" IS NULL)),
	CONSTRAINT "tenant_invitation_deliveries_numbers" CHECK(typeof("tenant_invitation_deliveries"."token_version") = 'integer' AND "tenant_invitation_deliveries"."token_version" >= 1 AND typeof("tenant_invitation_deliveries"."created_at_ms") = 'integer' AND "tenant_invitation_deliveries"."created_at_ms" >= 0 AND typeof("tenant_invitation_deliveries"."updated_at_ms") = 'integer' AND "tenant_invitation_deliveries"."updated_at_ms" >= "tenant_invitation_deliveries"."created_at_ms")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_invitation_deliveries_operation_unique` ON `tenant_invitation_deliveries` (`operation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_invitation_deliveries_version_unique` ON `tenant_invitation_deliveries` (`invitation_id`,`token_version`) WHERE "tenant_invitation_deliveries"."operation_kind" IN ('create', 'resend');--> statement-breakpoint
CREATE INDEX `tenant_invitation_deliveries_invitation_created_idx` ON `tenant_invitation_deliveries` (`invitation_id`,`created_at_ms`);--> statement-breakpoint
CREATE TABLE `tenant_invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`recipient_email` text NOT NULL,
	`role` text NOT NULL,
	`status` text NOT NULL,
	`token_hash` text NOT NULL,
	`token_version` integer NOT NULL,
	`expires_at_ms` integer NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	`inviter_id` text NOT NULL,
	`accepted_at_ms` integer,
	`revoked_at_ms` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`inviter_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "tenant_invitations_identifiers" CHECK(length(trim("tenant_invitations"."id")) > 0 AND length(trim("tenant_invitations"."organization_id")) > 0 AND length(trim("tenant_invitations"."inviter_id")) > 0 AND length("tenant_invitations"."recipient_email") BETWEEN 3 AND 254 AND "tenant_invitations"."recipient_email" = lower(trim("tenant_invitations"."recipient_email")) AND length("tenant_invitations"."token_hash") = 64 AND "tenant_invitations"."token_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "tenant_invitations_role" CHECK("tenant_invitations"."role" IN ('admin', 'member')),
	CONSTRAINT "tenant_invitations_state" CHECK(("tenant_invitations"."status" IN ('pending', 'expired') AND "tenant_invitations"."accepted_at_ms" IS NULL AND "tenant_invitations"."revoked_at_ms" IS NULL) OR ("tenant_invitations"."status" = 'accepted' AND typeof("tenant_invitations"."accepted_at_ms") = 'integer' AND "tenant_invitations"."accepted_at_ms" >= "tenant_invitations"."created_at_ms" AND "tenant_invitations"."revoked_at_ms" IS NULL) OR ("tenant_invitations"."status" = 'revoked' AND typeof("tenant_invitations"."revoked_at_ms") = 'integer' AND "tenant_invitations"."revoked_at_ms" >= "tenant_invitations"."created_at_ms" AND "tenant_invitations"."accepted_at_ms" IS NULL)),
	CONSTRAINT "tenant_invitations_numbers" CHECK(typeof("tenant_invitations"."token_version") = 'integer' AND "tenant_invitations"."token_version" >= 1 AND typeof("tenant_invitations"."created_at_ms") = 'integer' AND "tenant_invitations"."created_at_ms" >= 0 AND typeof("tenant_invitations"."updated_at_ms") = 'integer' AND "tenant_invitations"."updated_at_ms" >= "tenant_invitations"."created_at_ms" AND typeof("tenant_invitations"."expires_at_ms") = 'integer' AND "tenant_invitations"."expires_at_ms" > "tenant_invitations"."created_at_ms")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_invitations_token_unique` ON `tenant_invitations` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `tenant_invitations_pending_recipient_unique` ON `tenant_invitations` (`organization_id`,`recipient_email`) WHERE "tenant_invitations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `tenant_invitations_organization_status_idx` ON `tenant_invitations` (`organization_id`,`status`);