CREATE TABLE `organization_quota_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`feature_id` text NOT NULL,
	`user_credits` integer NOT NULL,
	`reason` text NOT NULL,
	`granted_by_user_id` text NOT NULL,
	`granted_at_ms` integer NOT NULL,
	`expires_at_ms` integer NOT NULL,
	`revoked_by_user_id` text,
	`revoked_at_ms` integer,
	`revocation_reason` text,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "organization_quota_grants_id_nonempty" CHECK(length(trim("organization_quota_grants"."id")) > 0),
	CONSTRAINT "organization_quota_grants_feature" CHECK("organization_quota_grants"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki')),
	CONSTRAINT "organization_quota_grants_user_credits" CHECK(typeof("organization_quota_grants"."user_credits") = 'integer' AND "organization_quota_grants"."user_credits" BETWEEN 1 AND 1000),
	CONSTRAINT "organization_quota_grants_reason" CHECK(length(trim("organization_quota_grants"."reason")) > 0 AND "organization_quota_grants"."reason" = trim("organization_quota_grants"."reason") AND length("organization_quota_grants"."reason") <= 500),
	CONSTRAINT "organization_quota_grants_granted_by_nonempty" CHECK(length(trim("organization_quota_grants"."granted_by_user_id")) > 0),
	CONSTRAINT "organization_quota_grants_period" CHECK(typeof("organization_quota_grants"."granted_at_ms") = 'integer' AND "organization_quota_grants"."granted_at_ms" >= 0 AND typeof("organization_quota_grants"."expires_at_ms") = 'integer' AND "organization_quota_grants"."expires_at_ms" > "organization_quota_grants"."granted_at_ms"),
	CONSTRAINT "organization_quota_grants_revocation" CHECK(("organization_quota_grants"."revoked_by_user_id" IS NULL AND "organization_quota_grants"."revoked_at_ms" IS NULL AND "organization_quota_grants"."revocation_reason" IS NULL) OR ("organization_quota_grants"."revoked_by_user_id" IS NOT NULL AND length(trim("organization_quota_grants"."revoked_by_user_id")) > 0 AND "organization_quota_grants"."revoked_at_ms" IS NOT NULL AND typeof("organization_quota_grants"."revoked_at_ms") = 'integer' AND "organization_quota_grants"."revoked_at_ms" >= "organization_quota_grants"."granted_at_ms" AND "organization_quota_grants"."revoked_at_ms" < "organization_quota_grants"."expires_at_ms" AND "organization_quota_grants"."revocation_reason" IS NOT NULL AND length(trim("organization_quota_grants"."revocation_reason")) > 0 AND "organization_quota_grants"."revocation_reason" = trim("organization_quota_grants"."revocation_reason") AND length("organization_quota_grants"."revocation_reason") <= 500))
);
--> statement-breakpoint
CREATE INDEX `organization_quota_grants_scope_expiry_idx` ON `organization_quota_grants` (`organization_id`,`feature_id`,`expires_at_ms`);--> statement-breakpoint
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
	`created_at_ms` integer NOT NULL,
	CONSTRAINT "operator_audit_logs_operator_user_id_nonempty" CHECK(length(trim("__new_operator_audit_logs"."operator_user_id")) > 0),
	CONSTRAINT "operator_audit_logs_action_target" CHECK(("__new_operator_audit_logs"."action" IN ('ops.overview.view', 'ops.organization_application.list') AND "__new_operator_audit_logs"."target_type" IS NULL AND "__new_operator_audit_logs"."target_id" IS NULL AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_application.approve', 'ops.organization_application.reject') AND "__new_operator_audit_logs"."target_type" = 'organization_application' AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume', 'ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND "__new_operator_audit_logs"."target_type" = 'organization_feature' AND "__new_operator_audit_logs"."target_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NOT NULL AND "__new_operator_audit_logs"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki') AND "__new_operator_audit_logs"."reason" IS NOT NULL AND length(trim("__new_operator_audit_logs"."reason")) > 0 AND "__new_operator_audit_logs"."reason" = trim("__new_operator_audit_logs"."reason") AND length("__new_operator_audit_logs"."reason") <= 500 AND (("__new_operator_audit_logs"."action" IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume') AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND "__new_operator_audit_logs"."quota_grant_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."quota_grant_id")) > 0 AND "__new_operator_audit_logs"."quota_user_credits" IS NOT NULL AND typeof("__new_operator_audit_logs"."quota_user_credits") = 'integer' AND "__new_operator_audit_logs"."quota_user_credits" BETWEEN 1 AND 1000 AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NOT NULL AND typeof("__new_operator_audit_logs"."quota_expires_at_ms") = 'integer' AND "__new_operator_audit_logs"."quota_expires_at_ms" > 0)))),
	CONSTRAINT "operator_audit_logs_created_at_ms" CHECK(typeof("__new_operator_audit_logs"."created_at_ms") = 'integer' AND "__new_operator_audit_logs"."created_at_ms" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_operator_audit_logs`("id", "operator_user_id", "action", "target_type", "target_id", "feature_id", "reason", "created_at_ms") SELECT "id", "operator_user_id", "action", "target_type", "target_id", "feature_id", "reason", "created_at_ms" FROM `operator_audit_logs`;--> statement-breakpoint
DROP TABLE `operator_audit_logs`;--> statement-breakpoint
ALTER TABLE `__new_operator_audit_logs` RENAME TO `operator_audit_logs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `operator_audit_logs_created_at_idx` ON `operator_audit_logs` (`created_at_ms`);