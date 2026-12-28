CREATE TABLE `client_error_report_limits` (
	`reporter_hash` text PRIMARY KEY NOT NULL,
	`window_start_ms` integer NOT NULL,
	`request_count` integer NOT NULL,
	CONSTRAINT "client_error_report_limits_reporter_hash" CHECK(length("client_error_report_limits"."reporter_hash") = 64 AND "client_error_report_limits"."reporter_hash" NOT GLOB '*[^0-9a-f]*'),
	CONSTRAINT "client_error_report_limits_window_start_ms" CHECK(typeof("client_error_report_limits"."window_start_ms") = 'integer' AND "client_error_report_limits"."window_start_ms" >= 0),
	CONSTRAINT "client_error_report_limits_request_count" CHECK(typeof("client_error_report_limits"."request_count") = 'integer' AND "client_error_report_limits"."request_count" >= 1)
);
--> statement-breakpoint
CREATE INDEX `client_error_report_limits_window_start_idx` ON `client_error_report_limits` (`window_start_ms`);