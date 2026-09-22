CREATE TABLE `membership_events` (
	`id` text PRIMARY KEY NOT NULL,
	`operation_id` text NOT NULL,
	`payload_hash` text NOT NULL,
	`organization_id` text NOT NULL,
	`subject_user_id` text NOT NULL,
	`actor_user_id` text,
	`member_id_snapshot` text NOT NULL,
	`event_type` text NOT NULL,
	`previous_status` text,
	`next_status` text NOT NULL,
	`previous_role` text,
	`next_role` text NOT NULL,
	`occurred_at_ms` integer NOT NULL,
	`recorded_at_ms` integer NOT NULL,
	CONSTRAINT "membership_events_identifiers_nonempty" CHECK(length(trim("membership_events"."id")) > 0 AND length(trim("membership_events"."operation_id")) > 0 AND length(trim("membership_events"."payload_hash")) > 0 AND length(trim("membership_events"."organization_id")) > 0 AND length(trim("membership_events"."subject_user_id")) > 0 AND length(trim("membership_events"."member_id_snapshot")) > 0),
	CONSTRAINT "membership_events_actor_nonempty" CHECK("membership_events"."actor_user_id" IS NULL OR length(trim("membership_events"."actor_user_id")) > 0),
	CONSTRAINT "membership_events_type" CHECK("membership_events"."event_type" IN ('joined', 'left', 'rejoined', 'role_changed')),
	CONSTRAINT "membership_events_statuses" CHECK(("membership_events"."previous_status" IS NULL OR "membership_events"."previous_status" IN ('active', 'left', 'suspended')) AND "membership_events"."next_status" IN ('active', 'left', 'suspended')),
	CONSTRAINT "membership_events_roles" CHECK(("membership_events"."previous_role" IS NULL OR "membership_events"."previous_role" IN ('owner', 'admin', 'member')) AND "membership_events"."next_role" IN ('owner', 'admin', 'member')),
	CONSTRAINT "membership_events_timestamps" CHECK(typeof("membership_events"."occurred_at_ms") = 'integer' AND "membership_events"."occurred_at_ms" >= 0 AND typeof("membership_events"."recorded_at_ms") = 'integer' AND "membership_events"."recorded_at_ms" >= "membership_events"."occurred_at_ms")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_events_operation_unique` ON `membership_events` (`operation_id`);--> statement-breakpoint
CREATE INDEX `membership_events_organization_occurred_idx` ON `membership_events` (`organization_id`,`occurred_at_ms`);--> statement-breakpoint
CREATE INDEX `membership_events_subject_occurred_idx` ON `membership_events` (`subject_user_id`,`occurred_at_ms`);--> statement-breakpoint
CREATE TABLE `membership_states` (
	`member_id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`status` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `member`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "membership_states_status" CHECK("membership_states"."status" IN ('active', 'suspended')),
	CONSTRAINT "membership_states_version" CHECK(typeof("membership_states"."version") = 'integer' AND "membership_states"."version" >= 1),
	CONSTRAINT "membership_states_timestamps" CHECK(typeof("membership_states"."created_at_ms") = 'integer' AND "membership_states"."created_at_ms" >= 0 AND typeof("membership_states"."updated_at_ms") = 'integer' AND "membership_states"."updated_at_ms" >= "membership_states"."created_at_ms")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `membership_states_organization_user_unique` ON `membership_states` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `membership_states_user_status_idx` ON `membership_states` (`user_id`,`status`);--> statement-breakpoint
CREATE INDEX `membership_states_organization_status_idx` ON `membership_states` (`organization_id`,`status`);--> statement-breakpoint
CREATE TABLE `organization_states` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "organization_states_status" CHECK("organization_states"."status" IN ('active', 'suspended', 'deleted')),
	CONSTRAINT "organization_states_version" CHECK(typeof("organization_states"."version") = 'integer' AND "organization_states"."version" >= 1),
	CONSTRAINT "organization_states_timestamps" CHECK(typeof("organization_states"."created_at_ms") = 'integer' AND "organization_states"."created_at_ms" >= 0 AND typeof("organization_states"."updated_at_ms") = 'integer' AND "organization_states"."updated_at_ms" >= "organization_states"."created_at_ms")
);
--> statement-breakpoint
CREATE TABLE `tenant_transaction_guards` (
	`id` text PRIMARY KEY NOT NULL,
	`assertion` integer NOT NULL,
	CONSTRAINT "tenant_transaction_guards_assertion" CHECK("tenant_transaction_guards"."assertion" = 1)
);
--> statement-breakpoint
CREATE TABLE `user_account_states` (
	`user_id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "user_account_states_status" CHECK("user_account_states"."status" IN ('active', 'suspended', 'deleted')),
	CONSTRAINT "user_account_states_version" CHECK(typeof("user_account_states"."version") = 'integer' AND "user_account_states"."version" >= 1),
	CONSTRAINT "user_account_states_timestamps" CHECK(typeof("user_account_states"."created_at_ms") = 'integer' AND "user_account_states"."created_at_ms" >= 0 AND typeof("user_account_states"."updated_at_ms") = 'integer' AND "user_account_states"."updated_at_ms" >= "user_account_states"."created_at_ms")
);
--> statement-breakpoint
CREATE TABLE `__membership_duplicate_guard` (
	`assertion` integer NOT NULL,
	CONSTRAINT "__membership_duplicate_guard_assertion" CHECK (`assertion` = 1)
);
--> statement-breakpoint
INSERT INTO `__membership_duplicate_guard` (`assertion`)
SELECT CASE WHEN EXISTS (
	SELECT 1
	FROM `member`
	GROUP BY `organization_id`, `user_id`
	HAVING COUNT(*) > 1
) THEN 0 ELSE 1 END;
--> statement-breakpoint
DROP TABLE `__membership_duplicate_guard`;
--> statement-breakpoint
CREATE TRIGGER `user_account_states_initialize_after_user_insert`
AFTER INSERT ON `user`
FOR EACH ROW
BEGIN
	INSERT INTO `user_account_states` (`user_id`, `status`, `version`, `created_at_ms`, `updated_at_ms`)
	VALUES (NEW.`id`, 'active', 1, NEW.`created_at`, NEW.`created_at`);
END;
--> statement-breakpoint
CREATE TRIGGER `membership_states_validate_member_before_insert`
BEFORE INSERT ON `membership_states`
FOR EACH ROW
WHEN NOT EXISTS (
	SELECT 1
	FROM `member`
	WHERE `id` = NEW.`member_id`
		AND `organization_id` = NEW.`organization_id`
		AND `user_id` = NEW.`user_id`
)
BEGIN
	SELECT RAISE(ABORT, 'MEMBERSHIP_STATE_MEMBER_MISMATCH');
END;
--> statement-breakpoint
CREATE TRIGGER `membership_states_identity_immutable_before_update`
BEFORE UPDATE OF `member_id`, `organization_id`, `user_id` ON `membership_states`
FOR EACH ROW
WHEN NEW.`member_id` <> OLD.`member_id`
	OR NEW.`organization_id` <> OLD.`organization_id`
	OR NEW.`user_id` <> OLD.`user_id`
BEGIN
	SELECT RAISE(ABORT, 'MEMBERSHIP_STATE_IDENTITY_IMMUTABLE');
END;
--> statement-breakpoint
CREATE TRIGGER `member_identity_consistent_before_update`
BEFORE UPDATE OF `organization_id`, `user_id` ON `member`
FOR EACH ROW
WHEN EXISTS (
	SELECT 1
	FROM `membership_states`
	WHERE `member_id` = OLD.`id`
		AND (`organization_id` <> NEW.`organization_id` OR `user_id` <> NEW.`user_id`)
)
BEGIN
	SELECT RAISE(ABORT, 'MEMBER_IDENTITY_STATE_MISMATCH');
END;
