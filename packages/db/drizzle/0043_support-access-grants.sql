CREATE TABLE `support_access_grant_resources` (
	`grant_id` text NOT NULL,
	`resource_id` text NOT NULL,
	PRIMARY KEY(`grant_id`, `resource_id`),
	FOREIGN KEY (`grant_id`) REFERENCES `support_access_grants`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "support_access_grant_resources_id" CHECK(length("support_access_grant_resources"."resource_id") BETWEEN 1 AND 128)
);
--> statement-breakpoint
CREATE TABLE `support_access_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`grantor_user_id` text NOT NULL,
	`grantor_member_id` text NOT NULL,
	`operator_user_id` text NOT NULL,
	`consent_id` text NOT NULL,
	`resource_type` text NOT NULL,
	`reason` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`granted_at_ms` integer NOT NULL,
	`expires_at_ms` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`grantor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`operator_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`consent_id`) REFERENCES `consent_records`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "support_access_grants_identifiers" CHECK(length(trim("support_access_grants"."id")) > 0 AND length(trim("support_access_grants"."grantor_member_id")) > 0 AND length("support_access_grants"."idempotency_key") BETWEEN 16 AND 128),
	CONSTRAINT "support_access_grants_resource_type" CHECK("support_access_grants"."resource_type" IN ('ai_run', 'shared_artifact', 'organization_settings')),
	CONSTRAINT "support_access_grants_reason" CHECK(length(trim("support_access_grants"."reason")) > 0 AND "support_access_grants"."reason" = trim("support_access_grants"."reason") AND length("support_access_grants"."reason") <= 500),
	CONSTRAINT "support_access_grants_period" CHECK(typeof("support_access_grants"."granted_at_ms") = 'integer' AND "support_access_grants"."granted_at_ms" >= 0 AND typeof("support_access_grants"."expires_at_ms") = 'integer' AND "support_access_grants"."expires_at_ms" > "support_access_grants"."granted_at_ms" AND "support_access_grants"."expires_at_ms" <= "support_access_grants"."granted_at_ms" + 604800000)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `support_access_grants_idempotency_unique` ON `support_access_grants` (`grantor_user_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `support_access_grants_consent_unique` ON `support_access_grants` (`consent_id`);--> statement-breakpoint
CREATE INDEX `support_access_grants_operator_expiry_idx` ON `support_access_grants` (`operator_user_id`,`expires_at_ms`);--> statement-breakpoint
CREATE INDEX `support_access_grants_organization_expiry_idx` ON `support_access_grants` (`organization_id`,`expires_at_ms`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_operator_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`operator_user_id` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`feature_id` text,
	`reason` text,
	`quota_grant_id` text,
	`quota_user_credits` integer,
	`quota_expires_at_ms` integer,
	`support_grant_id` text,
	`created_at_ms` integer NOT NULL,
	CONSTRAINT "operator_audit_logs_operator_user_id_nonempty" CHECK(length(trim("__new_operator_audit_logs"."operator_user_id")) > 0),
	CONSTRAINT "operator_audit_logs_action_target" CHECK(("__new_operator_audit_logs"."action" IN ('ops.overview.view', 'ops.organization_application.list', 'ops.support_access_grant.list') AND "__new_operator_audit_logs"."target_type" IS NULL AND "__new_operator_audit_logs"."target_id" IS NULL AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_application.approve', 'ops.organization_application.reject') AND "__new_operator_audit_logs"."target_type" = 'organization_application' AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" = 'ops.support_access_grant.view' AND "__new_operator_audit_logs"."target_type" IS NOT NULL AND "__new_operator_audit_logs"."target_type" IN ('ai_run', 'shared_artifact', 'organization_settings') AND "__new_operator_audit_logs"."target_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume', 'ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND "__new_operator_audit_logs"."target_type" = 'organization_feature' AND "__new_operator_audit_logs"."target_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NOT NULL AND "__new_operator_audit_logs"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba') AND "__new_operator_audit_logs"."reason" IS NOT NULL AND length(trim("__new_operator_audit_logs"."reason")) > 0 AND "__new_operator_audit_logs"."reason" = trim("__new_operator_audit_logs"."reason") AND length("__new_operator_audit_logs"."reason") <= 500 AND (("__new_operator_audit_logs"."action" IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume') AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND "__new_operator_audit_logs"."quota_grant_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."quota_grant_id")) > 0 AND "__new_operator_audit_logs"."quota_user_credits" IS NOT NULL AND typeof("__new_operator_audit_logs"."quota_user_credits") = 'integer' AND "__new_operator_audit_logs"."quota_user_credits" BETWEEN 1 AND 1000 AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NOT NULL AND typeof("__new_operator_audit_logs"."quota_expires_at_ms") = 'integer' AND "__new_operator_audit_logs"."quota_expires_at_ms" > 0)))),
	CONSTRAINT "operator_audit_logs_support_grant" CHECK(("__new_operator_audit_logs"."support_grant_id" IS NOT NULL) = ("__new_operator_audit_logs"."action" = 'ops.support_access_grant.view') AND ("__new_operator_audit_logs"."support_grant_id" IS NULL OR length(trim("__new_operator_audit_logs"."support_grant_id")) > 0)),
	CONSTRAINT "operator_audit_logs_created_at_ms" CHECK(typeof("__new_operator_audit_logs"."created_at_ms") = 'integer' AND "__new_operator_audit_logs"."created_at_ms" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_operator_audit_logs`("id", "operator_user_id", "action", "target_type", "target_id", "feature_id", "reason", "quota_grant_id", "quota_user_credits", "quota_expires_at_ms", "created_at_ms") SELECT "id", "operator_user_id", "action", "target_type", "target_id", "feature_id", "reason", "quota_grant_id", "quota_user_credits", "quota_expires_at_ms", "created_at_ms" FROM `operator_audit_logs`;--> statement-breakpoint
DROP TABLE `operator_audit_logs`;--> statement-breakpoint
ALTER TABLE `__new_operator_audit_logs` RENAME TO `operator_audit_logs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `operator_audit_logs_created_at_idx` ON `operator_audit_logs` (`created_at_ms`);