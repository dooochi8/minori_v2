CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`actor_user_id` text,
	`action` text NOT NULL,
	`created_at_ms` integer NOT NULL,
	CONSTRAINT "audit_logs_organization_id_nonempty" CHECK(length(trim("audit_logs"."organization_id")) > 0),
	CONSTRAINT "audit_logs_action_nonempty" CHECK(length(trim("audit_logs"."action")) > 0),
	CONSTRAINT "audit_logs_created_at_ms_nonnegative" CHECK("audit_logs"."created_at_ms" >= 0)
);
