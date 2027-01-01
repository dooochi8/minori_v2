CREATE TABLE `__support_access_grant_resources_backup` AS SELECT `grant_id`, `resource_id` FROM `support_access_grant_resources`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_support_access_grants` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`grantor_user_id` text NOT NULL,
	`grantor_member_id` text NOT NULL,
	`operator_user_id` text NOT NULL,
	`consent_id` text NOT NULL,
	`resource_type` text NOT NULL,
	`reason` text,
	`idempotency_key` text NOT NULL,
	`granted_at_ms` integer NOT NULL,
	`expires_at_ms` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`grantor_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`operator_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`consent_id`) REFERENCES `consent_records`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "support_access_grants_identifiers" CHECK(length(trim("__new_support_access_grants"."id")) > 0 AND length(trim("__new_support_access_grants"."grantor_member_id")) > 0 AND length("__new_support_access_grants"."idempotency_key") BETWEEN 16 AND 128),
	CONSTRAINT "support_access_grants_resource_type" CHECK("__new_support_access_grants"."resource_type" IN ('ai_run', 'shared_artifact', 'organization_settings')),
	CONSTRAINT "support_access_grants_reason" CHECK("__new_support_access_grants"."reason" IS NULL OR (length(trim("__new_support_access_grants"."reason")) > 0 AND "__new_support_access_grants"."reason" = trim("__new_support_access_grants"."reason") AND length("__new_support_access_grants"."reason") <= 500)),
	CONSTRAINT "support_access_grants_period" CHECK(typeof("__new_support_access_grants"."granted_at_ms") = 'integer' AND "__new_support_access_grants"."granted_at_ms" >= 0 AND typeof("__new_support_access_grants"."expires_at_ms") = 'integer' AND "__new_support_access_grants"."expires_at_ms" > "__new_support_access_grants"."granted_at_ms" AND "__new_support_access_grants"."expires_at_ms" <= "__new_support_access_grants"."granted_at_ms" + 604800000)
);
--> statement-breakpoint
INSERT INTO `__new_support_access_grants`("id", "organization_id", "grantor_user_id", "grantor_member_id", "operator_user_id", "consent_id", "resource_type", "reason", "idempotency_key", "granted_at_ms", "expires_at_ms") SELECT "id", "organization_id", "grantor_user_id", "grantor_member_id", "operator_user_id", "consent_id", "resource_type", "reason", "idempotency_key", "granted_at_ms", "expires_at_ms" FROM `support_access_grants`;--> statement-breakpoint
DROP TABLE `support_access_grants`;--> statement-breakpoint
ALTER TABLE `__new_support_access_grants` RENAME TO `support_access_grants`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `support_access_grants_idempotency_unique` ON `support_access_grants` (`grantor_user_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `support_access_grants_consent_unique` ON `support_access_grants` (`consent_id`);--> statement-breakpoint
CREATE INDEX `support_access_grants_operator_expiry_idx` ON `support_access_grants` (`operator_user_id`,`expires_at_ms`);--> statement-breakpoint
CREATE INDEX `support_access_grants_organization_expiry_idx` ON `support_access_grants` (`organization_id`,`expires_at_ms`);--> statement-breakpoint
CREATE INDEX `support_access_grants_reason_expiry_idx` ON `support_access_grants` (`expires_at_ms`) WHERE "support_access_grants"."reason" IS NOT NULL;--> statement-breakpoint
DELETE FROM `support_access_grant_resources`;--> statement-breakpoint
INSERT INTO `support_access_grant_resources`("grant_id", "resource_id") SELECT "grant_id", "resource_id" FROM `__support_access_grant_resources_backup`;--> statement-breakpoint
DROP TABLE `__support_access_grant_resources_backup`;
