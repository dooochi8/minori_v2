CREATE TABLE `__feedback_submissions_backup` AS SELECT `id`, `user_id`, `organization_id`, `run_id`, `rating`, `consent_id`, `snapshot_content`, `snapshot_expires_at_ms`, `created_at_ms`, `updated_at_ms` FROM `feedback_submissions`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_consent_records` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`purpose` text NOT NULL,
	`resource_scope` text NOT NULL,
	`consent_version` text NOT NULL,
	`recorded_at_ms` integer NOT NULL,
	`withdrawn_at_ms` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "consent_records_purpose" CHECK("__new_consent_records"."purpose" IN ('terms_privacy', 'child_photo', 'recording', 'quality_improvement', 'support_view', 'external_ai')),
	CONSTRAINT "consent_records_scope" CHECK(length("__new_consent_records"."resource_scope") BETWEEN 1 AND 128),
	CONSTRAINT "consent_records_version" CHECK(length("__new_consent_records"."consent_version") BETWEEN 1 AND 64),
	CONSTRAINT "consent_records_timestamps" CHECK(typeof("__new_consent_records"."recorded_at_ms") = 'integer' AND "__new_consent_records"."recorded_at_ms" >= 0 AND ("__new_consent_records"."withdrawn_at_ms" IS NULL OR (typeof("__new_consent_records"."withdrawn_at_ms") = 'integer' AND "__new_consent_records"."withdrawn_at_ms" >= "__new_consent_records"."recorded_at_ms")))
);
--> statement-breakpoint
INSERT INTO `__new_consent_records`("id", "user_id", "purpose", "resource_scope", "consent_version", "recorded_at_ms", "withdrawn_at_ms") SELECT "id", "user_id", "purpose", "resource_scope", "consent_version", "recorded_at_ms", "withdrawn_at_ms" FROM `consent_records`;--> statement-breakpoint
DROP TABLE `consent_records`;--> statement-breakpoint
ALTER TABLE `__new_consent_records` RENAME TO `consent_records`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `consent_records_user_idx` ON `consent_records` (`user_id`,`purpose`,`resource_scope`);--> statement-breakpoint
CREATE UNIQUE INDEX `consent_records_active_unique` ON `consent_records` (`user_id`,`purpose`,`resource_scope`,`consent_version`) WHERE "consent_records"."withdrawn_at_ms" IS NULL;--> statement-breakpoint
DELETE FROM `feedback_submissions`;--> statement-breakpoint
INSERT INTO `feedback_submissions`("id", "user_id", "organization_id", "run_id", "rating", "consent_id", "snapshot_content", "snapshot_expires_at_ms", "created_at_ms", "updated_at_ms") SELECT "id", "user_id", "organization_id", "run_id", "rating", "consent_id", "snapshot_content", "snapshot_expires_at_ms", "created_at_ms", "updated_at_ms" FROM `__feedback_submissions_backup`;--> statement-breakpoint
DROP TABLE `__feedback_submissions_backup`;--> statement-breakpoint
CREATE TRIGGER `consent_records_append_only_before_update`
BEFORE UPDATE ON `consent_records`
FOR EACH ROW
WHEN OLD.`withdrawn_at_ms` IS NOT NULL
	OR NEW.`withdrawn_at_ms` IS NULL
	OR NEW.`id` IS NOT OLD.`id`
	OR NEW.`user_id` IS NOT OLD.`user_id`
	OR NEW.`purpose` IS NOT OLD.`purpose`
	OR NEW.`resource_scope` IS NOT OLD.`resource_scope`
	OR NEW.`consent_version` IS NOT OLD.`consent_version`
	OR NEW.`recorded_at_ms` IS NOT OLD.`recorded_at_ms`
BEGIN
	SELECT RAISE(ABORT, 'CONSENT_RECORD_APPEND_ONLY');
END;
--> statement-breakpoint
CREATE TRIGGER `consent_records_append_only_before_delete`
BEFORE DELETE ON `consent_records`
FOR EACH ROW
WHEN EXISTS (SELECT 1 FROM `user` WHERE `id` = OLD.`user_id`)
BEGIN
	SELECT RAISE(ABORT, 'CONSENT_RECORD_APPEND_ONLY');
END;
