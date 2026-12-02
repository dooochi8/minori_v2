CREATE TABLE `consent_records` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`purpose` text NOT NULL,
	`resource_scope` text NOT NULL,
	`consent_version` text NOT NULL,
	`recorded_at_ms` integer NOT NULL,
	`withdrawn_at_ms` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "consent_records_purpose" CHECK("consent_records"."purpose" IN ('terms_privacy', 'child_photo', 'recording', 'quality_improvement', 'support_view')),
	CONSTRAINT "consent_records_scope" CHECK(length("consent_records"."resource_scope") BETWEEN 1 AND 128),
	CONSTRAINT "consent_records_version" CHECK(length("consent_records"."consent_version") BETWEEN 1 AND 64),
	CONSTRAINT "consent_records_timestamps" CHECK(typeof("consent_records"."recorded_at_ms") = 'integer' AND "consent_records"."recorded_at_ms" >= 0 AND ("consent_records"."withdrawn_at_ms" IS NULL OR (typeof("consent_records"."withdrawn_at_ms") = 'integer' AND "consent_records"."withdrawn_at_ms" >= "consent_records"."recorded_at_ms")))
);
--> statement-breakpoint
CREATE INDEX `consent_records_user_idx` ON `consent_records` (`user_id`,`purpose`,`resource_scope`);--> statement-breakpoint
CREATE UNIQUE INDEX `consent_records_active_unique` ON `consent_records` (`user_id`,`purpose`,`resource_scope`,`consent_version`) WHERE "consent_records"."withdrawn_at_ms" IS NULL;--> statement-breakpoint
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
