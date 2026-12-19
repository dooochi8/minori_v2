CREATE TABLE `client_error_counts` (
	`day_start_ms` integer NOT NULL,
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`screen` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`day_start_ms`, `source`, `kind`, `screen`),
	CONSTRAINT "client_error_counts_day_start_ms" CHECK(typeof("client_error_counts"."day_start_ms") = 'integer' AND "client_error_counts"."day_start_ms" >= 0),
	CONSTRAINT "client_error_counts_source" CHECK("client_error_counts"."source" IN ('render', 'window_error', 'unhandled_rejection')),
	CONSTRAINT "client_error_counts_kind" CHECK(length("client_error_counts"."kind") BETWEEN 1 AND 32 AND "client_error_counts"."kind" NOT GLOB '*[^A-Za-z_]*'),
	CONSTRAINT "client_error_counts_screen" CHECK(length("client_error_counts"."screen") BETWEEN 1 AND 32 AND "client_error_counts"."screen" NOT GLOB '*[^a-z-]*'),
	CONSTRAINT "client_error_counts_count" CHECK(typeof("client_error_counts"."count") = 'integer' AND "client_error_counts"."count" >= 1)
);
