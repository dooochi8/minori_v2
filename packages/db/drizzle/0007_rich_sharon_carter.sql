CREATE TABLE `private_files` (
	`id` text PRIMARY KEY NOT NULL,
	`object_key` text NOT NULL,
	`organization_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`status` text NOT NULL,
	`extension` text NOT NULL,
	`content_type` text NOT NULL,
	`max_bytes` integer NOT NULL,
	`upload_expires_at_ms` integer NOT NULL,
	`retention_expires_at_ms` integer NOT NULL,
	`object_version` text,
	`object_etag` text,
	`size_bytes` integer,
	`sha256` text,
	`revision` integer DEFAULT 1 NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	`deleted_at_ms` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "private_files_identifiers_nonempty" CHECK(length(trim("private_files"."id")) > 0 AND length(trim("private_files"."object_key")) > 0 AND length(trim("private_files"."organization_id")) > 0 AND length(trim("private_files"."owner_user_id")) > 0),
	CONSTRAINT "private_files_status" CHECK("private_files"."status" IN ('pending', 'ready', 'rejected', 'deleted')),
	CONSTRAINT "private_files_png_contract" CHECK("private_files"."extension" = 'png' AND "private_files"."content_type" = 'image/png'),
	CONSTRAINT "private_files_numbers" CHECK(typeof("private_files"."max_bytes") = 'integer' AND "private_files"."max_bytes" > 0 AND "private_files"."max_bytes" <= 5242880 AND typeof("private_files"."upload_expires_at_ms") = 'integer' AND "private_files"."upload_expires_at_ms" >= 0 AND typeof("private_files"."retention_expires_at_ms") = 'integer' AND "private_files"."retention_expires_at_ms" > "private_files"."created_at_ms" AND typeof("private_files"."revision") = 'integer' AND "private_files"."revision" >= 1 AND typeof("private_files"."created_at_ms") = 'integer' AND "private_files"."created_at_ms" >= 0 AND typeof("private_files"."updated_at_ms") = 'integer' AND "private_files"."updated_at_ms" >= "private_files"."created_at_ms"),
	CONSTRAINT "private_files_verified_group" CHECK(("private_files"."status" IN ('pending', 'rejected') AND "private_files"."object_version" IS NULL AND "private_files"."object_etag" IS NULL AND "private_files"."size_bytes" IS NULL AND "private_files"."sha256" IS NULL) OR ("private_files"."status" IN ('ready', 'deleted') AND "private_files"."object_version" IS NOT NULL AND length(trim("private_files"."object_version")) > 0 AND "private_files"."object_etag" IS NOT NULL AND length(trim("private_files"."object_etag")) > 0 AND typeof("private_files"."size_bytes") = 'integer' AND "private_files"."size_bytes" > 0 AND "private_files"."size_bytes" <= "private_files"."max_bytes" AND "private_files"."sha256" IS NOT NULL AND length("private_files"."sha256") = 64 AND "private_files"."sha256" NOT GLOB '*[^0-9a-f]*')),
	CONSTRAINT "private_files_deleted_group" CHECK(("private_files"."status" = 'deleted' AND typeof("private_files"."deleted_at_ms") = 'integer' AND "private_files"."deleted_at_ms" >= "private_files"."created_at_ms") OR ("private_files"."status" <> 'deleted' AND "private_files"."deleted_at_ms" IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `private_files_object_key_unique` ON `private_files` (`object_key`);--> statement-breakpoint
CREATE INDEX `private_files_owner_status_idx` ON `private_files` (`organization_id`,`owner_user_id`,`status`);--> statement-breakpoint
CREATE INDEX `private_files_pending_expiry_idx` ON `private_files` (`status`,`upload_expires_at_ms`);
--> statement-breakpoint
CREATE TRIGGER `private_files_identity_immutable_before_update`
BEFORE UPDATE OF `id`, `object_key`, `organization_id`, `owner_user_id`, `extension`, `content_type`, `max_bytes`, `upload_expires_at_ms`, `created_at_ms` ON `private_files`
FOR EACH ROW
WHEN NEW.`id` <> OLD.`id`
	OR NEW.`object_key` <> OLD.`object_key`
	OR NEW.`organization_id` <> OLD.`organization_id`
	OR NEW.`owner_user_id` <> OLD.`owner_user_id`
	OR NEW.`extension` <> OLD.`extension`
	OR NEW.`content_type` <> OLD.`content_type`
	OR NEW.`max_bytes` <> OLD.`max_bytes`
	OR NEW.`upload_expires_at_ms` <> OLD.`upload_expires_at_ms`
	OR NEW.`created_at_ms` <> OLD.`created_at_ms`
BEGIN
	SELECT RAISE(ABORT, 'PRIVATE_FILE_IDENTITY_IMMUTABLE');
END;
--> statement-breakpoint
CREATE TRIGGER `private_files_state_transition_before_update`
BEFORE UPDATE OF `status` ON `private_files`
FOR EACH ROW
WHEN NEW.`status` <> OLD.`status`
	AND NOT (
		(OLD.`status` = 'pending' AND NEW.`status` IN ('ready', 'rejected'))
		OR (OLD.`status` = 'ready' AND NEW.`status` = 'deleted')
	)
BEGIN
	SELECT RAISE(ABORT, 'PRIVATE_FILE_STATE_TRANSITION_INVALID');
END;
--> statement-breakpoint
CREATE TRIGGER `private_files_verification_immutable_before_update`
BEFORE UPDATE OF `object_version`, `object_etag`, `size_bytes`, `sha256` ON `private_files`
FOR EACH ROW
WHEN OLD.`status` IN ('ready', 'deleted')
	AND (
		NEW.`object_version` IS NOT OLD.`object_version`
		OR NEW.`object_etag` IS NOT OLD.`object_etag`
		OR NEW.`size_bytes` IS NOT OLD.`size_bytes`
		OR NEW.`sha256` IS NOT OLD.`sha256`
	)
BEGIN
	SELECT RAISE(ABORT, 'PRIVATE_FILE_VERIFICATION_IMMUTABLE');
END;
