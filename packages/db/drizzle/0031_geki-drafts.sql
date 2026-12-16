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
	CONSTRAINT "drafts_feature" CHECK("__new_drafts"."feature_id" IN ('mail', 'seisaku', 'youroku', 'geki')),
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
	CONSTRAINT "shared_artifacts_feature" CHECK("__new_shared_artifacts"."feature_id" IN ('mail', 'seisaku', 'youroku', 'geki')),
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