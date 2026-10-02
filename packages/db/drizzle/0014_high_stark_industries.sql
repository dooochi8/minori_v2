CREATE TABLE `private_file_deletion_receipts` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`owner_user_id` text NOT NULL,
	`object_key` text NOT NULL,
	`retention_expires_at_ms` integer NOT NULL,
	`file_revision` integer NOT NULL,
	`status` text NOT NULL,
	`requested_at_ms` integer NOT NULL,
	`purge_at_ms` integer NOT NULL,
	`cancelled_at_ms` integer,
	`purged_at_ms` integer,
	`revision` integer DEFAULT 1 NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`owner_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "private_file_deletion_receipts_identifiers" CHECK(length(trim("private_file_deletion_receipts"."id")) > 0 AND length(trim("private_file_deletion_receipts"."file_id")) > 0 AND length(trim("private_file_deletion_receipts"."organization_id")) > 0 AND length(trim("private_file_deletion_receipts"."owner_user_id")) > 0 AND length(trim("private_file_deletion_receipts"."object_key")) > 0),
	CONSTRAINT "private_file_deletion_receipts_status" CHECK("private_file_deletion_receipts"."status" IN ('requested', 'purging', 'purge_failed', 'cancelled', 'purged')),
	CONSTRAINT "private_file_deletion_receipts_state" CHECK(((("private_file_deletion_receipts"."status" IN ('requested', 'purging', 'purge_failed')) AND "private_file_deletion_receipts"."cancelled_at_ms" IS NULL AND "private_file_deletion_receipts"."purged_at_ms" IS NULL) OR ("private_file_deletion_receipts"."status" = 'cancelled' AND typeof("private_file_deletion_receipts"."cancelled_at_ms") = 'integer' AND "private_file_deletion_receipts"."cancelled_at_ms" >= "private_file_deletion_receipts"."requested_at_ms" AND "private_file_deletion_receipts"."purged_at_ms" IS NULL) OR ("private_file_deletion_receipts"."status" = 'purged' AND "private_file_deletion_receipts"."cancelled_at_ms" IS NULL AND typeof("private_file_deletion_receipts"."purged_at_ms") = 'integer' AND "private_file_deletion_receipts"."purged_at_ms" >= "private_file_deletion_receipts"."requested_at_ms"))),
	CONSTRAINT "private_file_deletion_receipts_numbers" CHECK(typeof("private_file_deletion_receipts"."retention_expires_at_ms") = 'integer' AND "private_file_deletion_receipts"."retention_expires_at_ms" >= 0 AND typeof("private_file_deletion_receipts"."file_revision") = 'integer' AND "private_file_deletion_receipts"."file_revision" >= 1 AND typeof("private_file_deletion_receipts"."requested_at_ms") = 'integer' AND "private_file_deletion_receipts"."requested_at_ms" >= 0 AND "private_file_deletion_receipts"."retention_expires_at_ms" > "private_file_deletion_receipts"."requested_at_ms" AND typeof("private_file_deletion_receipts"."purge_at_ms") = 'integer' AND "private_file_deletion_receipts"."purge_at_ms" > "private_file_deletion_receipts"."requested_at_ms" AND "private_file_deletion_receipts"."purge_at_ms" <= "private_file_deletion_receipts"."retention_expires_at_ms" AND typeof("private_file_deletion_receipts"."revision") = 'integer' AND "private_file_deletion_receipts"."revision" >= 1 AND typeof("private_file_deletion_receipts"."updated_at_ms") = 'integer' AND "private_file_deletion_receipts"."updated_at_ms" >= "private_file_deletion_receipts"."requested_at_ms")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `private_file_deletion_receipts_file_unique` ON `private_file_deletion_receipts` (`file_id`);--> statement-breakpoint
CREATE INDEX `private_file_deletion_receipts_due_idx` ON `private_file_deletion_receipts` (`status`,`purge_at_ms`);--> statement-breakpoint
CREATE TABLE `private_file_lifecycle_guards` (
	`id` text PRIMARY KEY NOT NULL,
	`file_id` text NOT NULL,
	`deletion_receipt_id` text NOT NULL,
	`operation` text NOT NULL,
	`assertion` integer NOT NULL,
	FOREIGN KEY (`deletion_receipt_id`) REFERENCES `private_file_deletion_receipts`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "private_file_lifecycle_guards_identifiers" CHECK(length(trim("private_file_lifecycle_guards"."id")) > 0 AND length(trim("private_file_lifecycle_guards"."file_id")) > 0 AND length(trim("private_file_lifecycle_guards"."deletion_receipt_id")) > 0),
	CONSTRAINT "private_file_lifecycle_guards_operation" CHECK("private_file_lifecycle_guards"."operation" IN ('delete', 'cancel', 'purge')),
	CONSTRAINT "private_file_lifecycle_guards_assertion" CHECK("private_file_lifecycle_guards"."assertion" = 1)
);
--> statement-breakpoint
DROP TRIGGER IF EXISTS `private_files_state_transition_before_update`;
--> statement-breakpoint
CREATE TRIGGER `private_files_state_transition_before_update`
BEFORE UPDATE OF `status` ON `private_files`
FOR EACH ROW
WHEN NEW.`status` <> OLD.`status`
	AND NOT (
		(OLD.`status` = 'pending' AND NEW.`status` IN ('ready', 'rejected'))
		OR (OLD.`status` = 'ready' AND NEW.`status` = 'deleted')
		OR (
			OLD.`status` = 'deleted' AND NEW.`status` = 'ready'
			AND EXISTS (
				SELECT 1
				FROM `private_file_lifecycle_guards` AS guard
				JOIN `private_file_deletion_receipts` AS receipt
				  ON receipt.`id` = guard.`deletion_receipt_id`
				WHERE guard.`file_id` = OLD.`id`
				  AND guard.`operation` = 'cancel'
				  AND guard.`assertion` = 1
				  AND receipt.`file_id` = OLD.`id`
				  AND receipt.`status` = 'requested'
			)
		)
	)
BEGIN
	SELECT RAISE(ABORT, 'PRIVATE_FILE_STATE_TRANSITION_INVALID');
END;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `private_files_deletion_receipt_id_reuse_before_insert`;
--> statement-breakpoint
CREATE TRIGGER `private_files_deletion_receipt_id_reuse_before_insert`
BEFORE INSERT ON `private_files`
FOR EACH ROW
WHEN EXISTS (
	SELECT 1
	FROM `private_file_deletion_receipts` AS receipt
	WHERE receipt.`file_id` = NEW.`id`
)
BEGIN
	SELECT RAISE(ABORT, 'PRIVATE_FILE_DELETION_RECEIPT_ID_REUSE');
END;
