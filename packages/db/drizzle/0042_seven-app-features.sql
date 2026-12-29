CREATE TABLE `__artifact_versions_backup` AS SELECT `draft_id`, `version`, `text`, `saved_by`, `saved_at` FROM `artifact_versions`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_drafts` (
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
	CONSTRAINT "drafts_feature" CHECK("__new_drafts"."feature_id" IN ('mail', 'seisaku', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba')),
	CONSTRAINT "drafts_revision" CHECK(typeof("__new_drafts"."revision") = 'integer' AND "__new_drafts"."revision" >= 1 AND typeof("__new_drafts"."last_version") = 'integer' AND "__new_drafts"."last_version" >= 0),
	CONSTRAINT "drafts_text_size" CHECK(length(CAST("__new_drafts"."text" AS BLOB)) <= 262144),
	CONSTRAINT "drafts_retention" CHECK("__new_drafts"."retention_expires_at" > "__new_drafts"."created_at" AND "__new_drafts"."updated_at" >= "__new_drafts"."created_at")
);
--> statement-breakpoint
INSERT INTO `__new_drafts`("id", "run_id", "organization_id", "user_id", "artifact_id", "feature_id", "revision", "last_version", "text", "retention_expires_at", "created_at", "updated_at") SELECT "id", "run_id", "organization_id", "user_id", "artifact_id", "feature_id", "revision", "last_version", "text", "retention_expires_at", "created_at", "updated_at" FROM `drafts`;--> statement-breakpoint
DROP TABLE `drafts`;--> statement-breakpoint
ALTER TABLE `__new_drafts` RENAME TO `drafts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_run_unique` ON `drafts` (`run_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `drafts_owner_artifact_unique` ON `drafts` (`organization_id`,`user_id`,`artifact_id`);--> statement-breakpoint
DELETE FROM `artifact_versions`;--> statement-breakpoint
INSERT INTO `artifact_versions`("draft_id", "version", "text", "saved_by", "saved_at") SELECT "draft_id", "version", "text", "saved_by", "saved_at" FROM `__artifact_versions_backup`;--> statement-breakpoint
DROP TABLE `__artifact_versions_backup`;--> statement-breakpoint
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
	CONSTRAINT "operator_audit_logs_action_target" CHECK(("__new_operator_audit_logs"."action" IN ('ops.overview.view', 'ops.organization_application.list') AND "__new_operator_audit_logs"."target_type" IS NULL AND "__new_operator_audit_logs"."target_id" IS NULL AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_application.approve', 'ops.organization_application.reject') AND "__new_operator_audit_logs"."target_type" = 'organization_application' AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume', 'ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND "__new_operator_audit_logs"."target_type" = 'organization_feature' AND "__new_operator_audit_logs"."target_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NOT NULL AND "__new_operator_audit_logs"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba') AND "__new_operator_audit_logs"."reason" IS NOT NULL AND length(trim("__new_operator_audit_logs"."reason")) > 0 AND "__new_operator_audit_logs"."reason" = trim("__new_operator_audit_logs"."reason") AND length("__new_operator_audit_logs"."reason") <= 500 AND (("__new_operator_audit_logs"."action" IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume') AND "__new_operator_audit_logs"."quota_grant_id" IS NULL AND "__new_operator_audit_logs"."quota_user_credits" IS NULL AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND "__new_operator_audit_logs"."quota_grant_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."quota_grant_id")) > 0 AND "__new_operator_audit_logs"."quota_user_credits" IS NOT NULL AND typeof("__new_operator_audit_logs"."quota_user_credits") = 'integer' AND "__new_operator_audit_logs"."quota_user_credits" BETWEEN 1 AND 1000 AND "__new_operator_audit_logs"."quota_expires_at_ms" IS NOT NULL AND typeof("__new_operator_audit_logs"."quota_expires_at_ms") = 'integer' AND "__new_operator_audit_logs"."quota_expires_at_ms" > 0)))),
	CONSTRAINT "operator_audit_logs_created_at_ms" CHECK(typeof("__new_operator_audit_logs"."created_at_ms") = 'integer' AND "__new_operator_audit_logs"."created_at_ms" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_operator_audit_logs`("id", "operator_user_id", "action", "target_type", "target_id", "feature_id", "reason", "quota_grant_id", "quota_user_credits", "quota_expires_at_ms", "created_at_ms") SELECT "id", "operator_user_id", "action", "target_type", "target_id", "feature_id", "reason", "quota_grant_id", "quota_user_credits", "quota_expires_at_ms", "created_at_ms" FROM `operator_audit_logs`;--> statement-breakpoint
DROP TABLE `operator_audit_logs`;--> statement-breakpoint
ALTER TABLE `__new_operator_audit_logs` RENAME TO `operator_audit_logs`;--> statement-breakpoint
CREATE INDEX `operator_audit_logs_created_at_idx` ON `operator_audit_logs` (`created_at_ms`);--> statement-breakpoint
CREATE TABLE `__new_organization_feature_suspensions` (
	`organization_id` text NOT NULL,
	`feature_id` text NOT NULL,
	`reason` text NOT NULL,
	`suspended_by_user_id` text NOT NULL,
	`suspended_at_ms` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `feature_id`),
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "organization_feature_suspensions_feature" CHECK("__new_organization_feature_suspensions"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba')),
	CONSTRAINT "organization_feature_suspensions_reason" CHECK(length(trim("__new_organization_feature_suspensions"."reason")) > 0 AND "__new_organization_feature_suspensions"."reason" = trim("__new_organization_feature_suspensions"."reason") AND length("__new_organization_feature_suspensions"."reason") <= 500),
	CONSTRAINT "organization_feature_suspensions_suspended_by_nonempty" CHECK(length(trim("__new_organization_feature_suspensions"."suspended_by_user_id")) > 0),
	CONSTRAINT "organization_feature_suspensions_suspended_at_ms" CHECK(typeof("__new_organization_feature_suspensions"."suspended_at_ms") = 'integer' AND "__new_organization_feature_suspensions"."suspended_at_ms" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_organization_feature_suspensions`("organization_id", "feature_id", "reason", "suspended_by_user_id", "suspended_at_ms") SELECT "organization_id", "feature_id", "reason", "suspended_by_user_id", "suspended_at_ms" FROM `organization_feature_suspensions`;--> statement-breakpoint
DROP TABLE `organization_feature_suspensions`;--> statement-breakpoint
ALTER TABLE `__new_organization_feature_suspensions` RENAME TO `organization_feature_suspensions`;--> statement-breakpoint
CREATE TABLE `__new_organization_quota_grants` (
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
	CONSTRAINT "organization_quota_grants_id_nonempty" CHECK(length(trim("__new_organization_quota_grants"."id")) > 0),
	CONSTRAINT "organization_quota_grants_feature" CHECK("__new_organization_quota_grants"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba')),
	CONSTRAINT "organization_quota_grants_user_credits" CHECK(typeof("__new_organization_quota_grants"."user_credits") = 'integer' AND "__new_organization_quota_grants"."user_credits" BETWEEN 1 AND 1000),
	CONSTRAINT "organization_quota_grants_reason" CHECK(length(trim("__new_organization_quota_grants"."reason")) > 0 AND "__new_organization_quota_grants"."reason" = trim("__new_organization_quota_grants"."reason") AND length("__new_organization_quota_grants"."reason") <= 500),
	CONSTRAINT "organization_quota_grants_granted_by_nonempty" CHECK(length(trim("__new_organization_quota_grants"."granted_by_user_id")) > 0),
	CONSTRAINT "organization_quota_grants_period" CHECK(typeof("__new_organization_quota_grants"."granted_at_ms") = 'integer' AND "__new_organization_quota_grants"."granted_at_ms" >= 0 AND typeof("__new_organization_quota_grants"."expires_at_ms") = 'integer' AND "__new_organization_quota_grants"."expires_at_ms" > "__new_organization_quota_grants"."granted_at_ms"),
	CONSTRAINT "organization_quota_grants_revocation" CHECK(("__new_organization_quota_grants"."revoked_by_user_id" IS NULL AND "__new_organization_quota_grants"."revoked_at_ms" IS NULL AND "__new_organization_quota_grants"."revocation_reason" IS NULL) OR ("__new_organization_quota_grants"."revoked_by_user_id" IS NOT NULL AND length(trim("__new_organization_quota_grants"."revoked_by_user_id")) > 0 AND "__new_organization_quota_grants"."revoked_at_ms" IS NOT NULL AND typeof("__new_organization_quota_grants"."revoked_at_ms") = 'integer' AND "__new_organization_quota_grants"."revoked_at_ms" >= "__new_organization_quota_grants"."granted_at_ms" AND "__new_organization_quota_grants"."revoked_at_ms" < "__new_organization_quota_grants"."expires_at_ms" AND "__new_organization_quota_grants"."revocation_reason" IS NOT NULL AND length(trim("__new_organization_quota_grants"."revocation_reason")) > 0 AND "__new_organization_quota_grants"."revocation_reason" = trim("__new_organization_quota_grants"."revocation_reason") AND length("__new_organization_quota_grants"."revocation_reason") <= 500))
);
--> statement-breakpoint
INSERT INTO `__new_organization_quota_grants`("id", "organization_id", "feature_id", "user_credits", "reason", "granted_by_user_id", "granted_at_ms", "expires_at_ms", "revoked_by_user_id", "revoked_at_ms", "revocation_reason") SELECT "id", "organization_id", "feature_id", "user_credits", "reason", "granted_by_user_id", "granted_at_ms", "expires_at_ms", "revoked_by_user_id", "revoked_at_ms", "revocation_reason" FROM `organization_quota_grants`;--> statement-breakpoint
DROP TABLE `organization_quota_grants`;--> statement-breakpoint
ALTER TABLE `__new_organization_quota_grants` RENAME TO `organization_quota_grants`;--> statement-breakpoint
CREATE INDEX `organization_quota_grants_scope_expiry_idx` ON `organization_quota_grants` (`organization_id`,`feature_id`,`expires_at_ms`);--> statement-breakpoint
CREATE TABLE `__new_shared_artifacts` (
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
	CONSTRAINT "shared_artifacts_feature" CHECK("__new_shared_artifacts"."feature_id" IN ('mail', 'seisaku', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba')),
	CONSTRAINT "shared_artifacts_visibility" CHECK("__new_shared_artifacts"."visibility" IN ('organization', 'administrators')),
	CONSTRAINT "shared_artifacts_status" CHECK("__new_shared_artifacts"."status" IN ('active', 'revoked', 'deleted')),
	CONSTRAINT "shared_artifacts_text_size" CHECK(length(CAST("__new_shared_artifacts"."text" AS BLOB)) <= 262144),
	CONSTRAINT "shared_artifacts_retention" CHECK("__new_shared_artifacts"."retention_expires_at" > "__new_shared_artifacts"."created_at"),
	CONSTRAINT "shared_artifacts_revocation" CHECK(("__new_shared_artifacts"."status" = 'active' AND "__new_shared_artifacts"."revoked_at" IS NULL AND "__new_shared_artifacts"."delete_after" IS NULL) OR ("__new_shared_artifacts"."status" IN ('revoked', 'deleted') AND "__new_shared_artifacts"."revoked_at" IS NOT NULL AND "__new_shared_artifacts"."delete_after" > "__new_shared_artifacts"."revoked_at"))
);
--> statement-breakpoint
INSERT INTO `__new_shared_artifacts`("id", "organization_id", "author_user_id", "author_member_id", "feature_id", "visibility", "status", "text", "created_at", "retention_expires_at", "revoked_at", "delete_after") SELECT "id", "organization_id", "author_user_id", "author_member_id", "feature_id", "visibility", "status", "text", "created_at", "retention_expires_at", "revoked_at", "delete_after" FROM `shared_artifacts`;--> statement-breakpoint
DROP TABLE `shared_artifacts`;--> statement-breakpoint
ALTER TABLE `__new_shared_artifacts` RENAME TO `shared_artifacts`;--> statement-breakpoint
CREATE INDEX `shared_artifacts_organization_created_idx` ON `shared_artifacts` (`organization_id`,`created_at`,`id`);--> statement-breakpoint
CREATE INDEX `shared_artifacts_retention_idx` ON `shared_artifacts` (`retention_expires_at`,`id`);