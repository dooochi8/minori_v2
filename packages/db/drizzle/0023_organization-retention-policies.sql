CREATE TABLE `organization_retention_policies` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`conversation_days` integer NOT NULL,
	`pending_days` integer,
	`pending_effective_at` text,
	`pending_requested_at` text,
	`pending_requested_by_user_id` text,
	`version` integer NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "organization_retention_policies_days" CHECK("organization_retention_policies"."conversation_days" IN (30, 90, 180, 365, 730)),
	CONSTRAINT "organization_retention_policies_version" CHECK(typeof("organization_retention_policies"."version") = 'integer' AND "organization_retention_policies"."version" >= 1 AND length("organization_retention_policies"."updated_at") = 24),
	CONSTRAINT "organization_retention_policies_pending" CHECK(("organization_retention_policies"."pending_days" IS NULL AND "organization_retention_policies"."pending_effective_at" IS NULL AND "organization_retention_policies"."pending_requested_at" IS NULL AND "organization_retention_policies"."pending_requested_by_user_id" IS NULL) OR ("organization_retention_policies"."pending_days" IN (30, 90, 180, 365, 730) AND "organization_retention_policies"."pending_days" <> "organization_retention_policies"."conversation_days" AND length("organization_retention_policies"."pending_effective_at") = 24 AND length("organization_retention_policies"."pending_requested_at") = 24 AND "organization_retention_policies"."pending_effective_at" > "organization_retention_policies"."pending_requested_at" AND length(trim("organization_retention_policies"."pending_requested_by_user_id")) > 0))
);
