CREATE TABLE `organization_cost_lines` (
	`organization_id` text PRIMARY KEY NOT NULL,
	`warning_jpy` integer NOT NULL,
	`stop_jpy` integer NOT NULL,
	`version` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "organization_cost_lines_amounts" CHECK(typeof("organization_cost_lines"."warning_jpy") = 'integer' AND typeof("organization_cost_lines"."stop_jpy") = 'integer' AND "organization_cost_lines"."warning_jpy" >= 1 AND "organization_cost_lines"."warning_jpy" <= "organization_cost_lines"."stop_jpy" AND "organization_cost_lines"."stop_jpy" <= 100000),
	CONSTRAINT "organization_cost_lines_version" CHECK(typeof("organization_cost_lines"."version") = 'integer' AND "organization_cost_lines"."version" >= 1),
	CONSTRAINT "organization_cost_lines_updated_at_ms" CHECK(typeof("organization_cost_lines"."updated_at_ms") = 'integer' AND "organization_cost_lines"."updated_at_ms" >= 0)
);
