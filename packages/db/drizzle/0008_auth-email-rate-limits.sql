CREATE TABLE `auth_rate_limit_counters` (
	`dimension` text NOT NULL,
	`key_hash` text NOT NULL,
	`window_start_ms` integer NOT NULL,
	`request_count` integer NOT NULL,
	PRIMARY KEY(`dimension`, `key_hash`),
	CONSTRAINT "auth_rate_limit_counters_dimension" CHECK("auth_rate_limit_counters"."dimension" IN ('email', 'source')),
	CONSTRAINT "auth_rate_limit_counters_key_hash" CHECK(length("auth_rate_limit_counters"."key_hash") = 64),
	CONSTRAINT "auth_rate_limit_counters_window_start_ms" CHECK(typeof("auth_rate_limit_counters"."window_start_ms") = 'integer' AND "auth_rate_limit_counters"."window_start_ms" >= 0),
	CONSTRAINT "auth_rate_limit_counters_request_count" CHECK(typeof("auth_rate_limit_counters"."request_count") = 'integer' AND "auth_rate_limit_counters"."request_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX `auth_rate_limit_counters_window_start_idx` ON `auth_rate_limit_counters` (`window_start_ms`);
