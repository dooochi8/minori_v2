CREATE TABLE `organization_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`applicant_user_id` text NOT NULL,
	`idempotency_key` text NOT NULL,
	`payload_hash` text NOT NULL,
	`organization_name` text NOT NULL,
	`prefecture` text NOT NULL,
	`applicant_role` text NOT NULL,
	`contact_email` text NOT NULL,
	`status` text NOT NULL,
	`rejection_reason` text,
	`organization_id` text,
	`decided_by_user_id` text,
	`decided_at_ms` integer,
	`created_at_ms` integer NOT NULL,
	FOREIGN KEY (`applicant_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "organization_applications_text_nonempty" CHECK(length(trim("organization_applications"."organization_name")) > 0 AND length(trim("organization_applications"."prefecture")) > 0 AND length(trim("organization_applications"."applicant_role")) > 0 AND length(trim("organization_applications"."contact_email")) > 0 AND length("organization_applications"."payload_hash") = 64),
	CONSTRAINT "organization_applications_decision" CHECK(("organization_applications"."status" = 'pending' AND "organization_applications"."organization_id" IS NULL AND "organization_applications"."rejection_reason" IS NULL AND "organization_applications"."decided_by_user_id" IS NULL AND "organization_applications"."decided_at_ms" IS NULL)
      OR ("organization_applications"."status" = 'approved' AND "organization_applications"."organization_id" IS NOT NULL AND "organization_applications"."rejection_reason" IS NULL AND "organization_applications"."decided_by_user_id" IS NOT NULL AND "organization_applications"."decided_at_ms" IS NOT NULL)
      OR ("organization_applications"."status" = 'rejected' AND length(trim("organization_applications"."rejection_reason")) > 0 AND "organization_applications"."organization_id" IS NULL AND "organization_applications"."decided_by_user_id" IS NOT NULL AND "organization_applications"."decided_at_ms" IS NOT NULL)),
	CONSTRAINT "organization_applications_created_at_ms" CHECK(typeof("organization_applications"."created_at_ms") = 'integer' AND "organization_applications"."created_at_ms" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `organization_applications_applicant_key_unique` ON `organization_applications` (`applicant_user_id`,`idempotency_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `organization_applications_one_pending_unique` ON `organization_applications` (`applicant_user_id`) WHERE "organization_applications"."status" = 'pending';--> statement-breakpoint
CREATE INDEX `organization_applications_applicant_created_idx` ON `organization_applications` (`applicant_user_id`,`created_at_ms`);--> statement-breakpoint
CREATE INDEX `organization_applications_status_created_idx` ON `organization_applications` (`status`,`created_at_ms`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_operator_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`operator_user_id` text NOT NULL,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`created_at_ms` integer NOT NULL,
	CONSTRAINT "operator_audit_logs_operator_user_id_nonempty" CHECK(length(trim("__new_operator_audit_logs"."operator_user_id")) > 0),
	CONSTRAINT "operator_audit_logs_action_target" CHECK(("__new_operator_audit_logs"."action" IN ('ops.overview.view', 'ops.organization_application.list') AND "__new_operator_audit_logs"."target_type" IS NULL AND "__new_operator_audit_logs"."target_id" IS NULL) OR ("__new_operator_audit_logs"."action" IN ('ops.organization_application.approve', 'ops.organization_application.reject') AND "__new_operator_audit_logs"."target_type" = 'organization_application' AND length(trim("__new_operator_audit_logs"."target_id")) > 0)),
	CONSTRAINT "operator_audit_logs_created_at_ms" CHECK(typeof("__new_operator_audit_logs"."created_at_ms") = 'integer' AND "__new_operator_audit_logs"."created_at_ms" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_operator_audit_logs`("id", "operator_user_id", "action", "target_type", "target_id", "created_at_ms") SELECT "id", "operator_user_id", "action", NULL, NULL, "created_at_ms" FROM `operator_audit_logs`;--> statement-breakpoint
DROP TABLE `operator_audit_logs`;--> statement-breakpoint
ALTER TABLE `__new_operator_audit_logs` RENAME TO `operator_audit_logs`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `operator_audit_logs_created_at_idx` ON `operator_audit_logs` (`created_at_ms`);