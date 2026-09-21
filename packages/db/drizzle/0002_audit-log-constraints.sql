PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`actor_user_id` text,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`result` text,
	`created_at_ms` integer NOT NULL,
	CONSTRAINT "audit_logs_organization_id_nonempty" CHECK(length(trim("__new_audit_logs"."organization_id")) > 0),
	CONSTRAINT "audit_logs_action_nonempty" CHECK(length(trim("__new_audit_logs"."action")) > 0),
	CONSTRAINT "audit_logs_created_at_ms_nonnegative" CHECK(typeof("__new_audit_logs"."created_at_ms") = 'integer' AND "__new_audit_logs"."created_at_ms" >= 0),
	CONSTRAINT "audit_logs_target_pair" CHECK(("__new_audit_logs"."target_type" IS NULL AND "__new_audit_logs"."target_id" IS NULL) OR ("__new_audit_logs"."target_type" IS NOT NULL AND "__new_audit_logs"."target_id" IS NOT NULL AND length(trim("__new_audit_logs"."target_type")) > 0 AND length(trim("__new_audit_logs"."target_id")) > 0))
);
--> statement-breakpoint
INSERT INTO `__new_audit_logs`("id", "organization_id", "actor_user_id", "action", "target_type", "target_id", "result", "created_at_ms") SELECT "id", "organization_id", "actor_user_id", "action", "target_type", "target_id", "result", "created_at_ms" FROM `audit_logs`;--> statement-breakpoint
DROP TABLE `audit_logs`;--> statement-breakpoint
ALTER TABLE `__new_audit_logs` RENAME TO `audit_logs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `audit_logs_organization_created_at_idx` ON `audit_logs` (`organization_id`,`created_at_ms`);
