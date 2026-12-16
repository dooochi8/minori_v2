CREATE TABLE `organization_feature_suspensions` (
	`organization_id` text NOT NULL,
	`feature_id` text NOT NULL,
	`reason` text NOT NULL,
	`suspended_by_user_id` text NOT NULL,
	`suspended_at_ms` integer NOT NULL,
	PRIMARY KEY(`organization_id`, `feature_id`),
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "organization_feature_suspensions_feature" CHECK("organization_feature_suspensions"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki')),
	CONSTRAINT "organization_feature_suspensions_reason" CHECK(length(trim("organization_feature_suspensions"."reason")) > 0 AND "organization_feature_suspensions"."reason" = trim("organization_feature_suspensions"."reason") AND length("organization_feature_suspensions"."reason") <= 500),
	CONSTRAINT "organization_feature_suspensions_suspended_by_nonempty" CHECK(length(trim("organization_feature_suspensions"."suspended_by_user_id")) > 0),
	CONSTRAINT "organization_feature_suspensions_suspended_at_ms" CHECK(typeof("organization_feature_suspensions"."suspended_at_ms") = 'integer' AND "organization_feature_suspensions"."suspended_at_ms" >= 0)
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_operator_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`operator_user_id` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`feature_id` text,
	`reason` text,
	`created_at_ms` integer NOT NULL,
	CONSTRAINT "operator_audit_logs_operator_user_id_nonempty" CHECK(length(trim("__new_operator_audit_logs"."operator_user_id")) > 0),
	CONSTRAINT "operator_audit_logs_action_target" CHECK(("__new_operator_audit_logs"."action" IN ('ops.overview.view', 'ops.organization_application.list') AND "__new_operator_audit_logs"."target_type" IS NULL AND "__new_operator_audit_logs"."target_id" IS NULL AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_application.approve', 'ops.organization_application.reject') AND "__new_operator_audit_logs"."target_type" = 'organization_application' AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NULL AND "__new_operator_audit_logs"."reason" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume') AND "__new_operator_audit_logs"."target_type" = 'organization_feature' AND "__new_operator_audit_logs"."target_id" IS NOT NULL AND length(trim("__new_operator_audit_logs"."target_id")) > 0 AND "__new_operator_audit_logs"."feature_id" IS NOT NULL AND "__new_operator_audit_logs"."reason" IS NOT NULL AND "__new_operator_audit_logs"."feature_id" IN ('mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki') AND length(trim("__new_operator_audit_logs"."reason")) > 0)),
	CONSTRAINT "operator_audit_logs_created_at_ms" CHECK(typeof("__new_operator_audit_logs"."created_at_ms") = 'integer' AND "__new_operator_audit_logs"."created_at_ms" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_operator_audit_logs`("id", "operator_user_id", "action", "target_type", "target_id", "feature_id", "reason", "created_at_ms") SELECT "id", "operator_user_id", "action", "target_type", "target_id", NULL, NULL, "created_at_ms" FROM `operator_audit_logs`;--> statement-breakpoint
DROP TABLE `operator_audit_logs`;--> statement-breakpoint
ALTER TABLE `__new_operator_audit_logs` RENAME TO `operator_audit_logs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `operator_audit_logs_created_at_idx` ON `operator_audit_logs` (`created_at_ms`);