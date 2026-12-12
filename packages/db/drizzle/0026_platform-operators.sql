CREATE TABLE `operator_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`operator_user_id` text NOT NULL,
	`action` text NOT NULL,
	`created_at_ms` integer NOT NULL,
	CONSTRAINT "operator_audit_logs_operator_user_id_nonempty" CHECK(length(trim("operator_audit_logs"."operator_user_id")) > 0),
	CONSTRAINT "operator_audit_logs_action" CHECK("operator_audit_logs"."action" IN ('ops.overview.view')),
	CONSTRAINT "operator_audit_logs_created_at_ms" CHECK(typeof("operator_audit_logs"."created_at_ms") = 'integer' AND "operator_audit_logs"."created_at_ms" >= 0)
);
--> statement-breakpoint
CREATE INDEX `operator_audit_logs_created_at_idx` ON `operator_audit_logs` (`created_at_ms`);--> statement-breakpoint
CREATE TABLE `platform_operators` (
	`user_id` text PRIMARY KEY NOT NULL,
	`created_at_ms` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "platform_operators_created_at_ms" CHECK(typeof("platform_operators"."created_at_ms") = 'integer' AND "platform_operators"."created_at_ms" >= 0)
);
--> statement-breakpoint
CREATE INDEX `ai_runs_created_at_idx` ON `ai_runs` (`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_created_at_idx` ON `audit_logs` (`created_at_ms`);