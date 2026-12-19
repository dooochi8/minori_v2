CREATE TABLE `client_error_counts` (
	`day_start_ms` integer NOT NULL,
	`source` text NOT NULL,
	`kind` text NOT NULL,
	`screen` text NOT NULL,
	`count` integer NOT NULL,
	PRIMARY KEY(`day_start_ms`, `source`, `kind`, `screen`),
	CONSTRAINT "client_error_counts_day_start_ms" CHECK(typeof("client_error_counts"."day_start_ms") = 'integer' AND "client_error_counts"."day_start_ms" >= 0),
	CONSTRAINT "client_error_counts_source" CHECK("client_error_counts"."source" IN ('render', 'window_error', 'unhandled_rejection')),
	CONSTRAINT "client_error_counts_kind" CHECK("client_error_counts"."kind" IN ('Error', 'TypeError', 'RangeError', 'ReferenceError', 'SyntaxError', 'URIError', 'EvalError', 'AggregateError', 'AbortError', 'QuotaExceededError', 'NotAllowedError', 'SecurityError', 'InvalidStateError', 'NetworkError', 'module_load', 'route_response', 'non_error', 'other')),
	CONSTRAINT "client_error_counts_screen" CHECK("client_error_counts"."screen" IN ('home', 'login', 'register', 'settings', 'usage', 'members', 'ops', 'garden-application', 'invitation', 'mail', 'seisaku', 'nurie', 'illust', 'youroku', 'geki', 'shared-form', 'image-prep', 'runs', 'run', 'shared', 'shared-artifact', 'verify-email', 'legal', 'support', 'not-found')),
	CONSTRAINT "client_error_counts_count" CHECK(typeof("client_error_counts"."count") = 'integer' AND "client_error_counts"."count" >= 1)
);
