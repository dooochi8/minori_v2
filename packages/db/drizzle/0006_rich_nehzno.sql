CREATE TABLE `quota_balances` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text,
	`user_scope_key` text NOT NULL,
	`feature_id` text NOT NULL,
	`period_key` text NOT NULL,
	`unit` text NOT NULL,
	`limit_amount` integer NOT NULL,
	`held_amount` integer DEFAULT 0 NOT NULL,
	`consumed_amount` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "quota_balances_scope_nonempty" CHECK(length(trim("quota_balances"."organization_id")) > 0 AND length(trim("quota_balances"."user_scope_key")) > 0 AND length(trim("quota_balances"."feature_id")) > 0 AND length(trim("quota_balances"."period_key")) > 0 AND length(trim("quota_balances"."unit")) > 0),
	CONSTRAINT "quota_balances_user_scope_key" CHECK("quota_balances"."user_scope_key" = CASE WHEN "quota_balances"."user_id" IS NULL THEN 'null' ELSE 'user:' || "quota_balances"."user_id" END),
	CONSTRAINT "quota_balances_amounts" CHECK(typeof("quota_balances"."limit_amount") = 'integer' AND "quota_balances"."limit_amount" >= 0 AND typeof("quota_balances"."held_amount") = 'integer' AND "quota_balances"."held_amount" >= 0 AND typeof("quota_balances"."consumed_amount") = 'integer' AND "quota_balances"."consumed_amount" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quota_balances_scope_unique` ON `quota_balances` (`organization_id`,`user_scope_key`,`feature_id`,`period_key`,`unit`);--> statement-breakpoint
CREATE INDEX `quota_balances_organization_period_idx` ON `quota_balances` (`organization_id`,`period_key`);--> statement-breakpoint
CREATE TABLE `quota_reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`source_event_key` text NOT NULL,
	`source_event_fingerprint` text NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text,
	`user_scope_key` text NOT NULL,
	`feature_id` text NOT NULL,
	`run_id` text NOT NULL,
	`period_key` text NOT NULL,
	`period_starts_at_utc` text NOT NULL,
	`period_ends_at_utc` text NOT NULL,
	`user_credit_unit` text NOT NULL,
	`reserved_user_credits` integer NOT NULL,
	`reserved_provider_cost_jpy_micros` integer NOT NULL,
	`held_user_credits` integer NOT NULL,
	`held_provider_cost_jpy_micros` integer NOT NULL,
	`consumed_user_credits` integer NOT NULL,
	`status` text NOT NULL,
	`provider_usage_state` text NOT NULL,
	`intended_disposition` text,
	`pending_reconciliation_attempt_id` text,
	`pending_provider_request_id` text,
	`reserved_at` text NOT NULL,
	`state_json` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "quota_reservations_scope_nonempty" CHECK(length(trim("quota_reservations"."organization_id")) > 0 AND length(trim("quota_reservations"."user_scope_key")) > 0 AND length(trim("quota_reservations"."feature_id")) > 0 AND length(trim("quota_reservations"."run_id")) > 0),
	CONSTRAINT "quota_reservations_user_scope_key" CHECK("quota_reservations"."user_scope_key" = CASE WHEN "quota_reservations"."user_id" IS NULL THEN 'null' ELSE 'user:' || "quota_reservations"."user_id" END),
	CONSTRAINT "quota_reservations_amounts" CHECK(typeof("quota_reservations"."reserved_user_credits") = 'integer' AND "quota_reservations"."reserved_user_credits" >= 0 AND typeof("quota_reservations"."reserved_provider_cost_jpy_micros") = 'integer' AND "quota_reservations"."reserved_provider_cost_jpy_micros" > 0 AND typeof("quota_reservations"."held_user_credits") = 'integer' AND "quota_reservations"."held_user_credits" >= 0 AND typeof("quota_reservations"."held_provider_cost_jpy_micros") = 'integer' AND "quota_reservations"."held_provider_cost_jpy_micros" >= 0 AND typeof("quota_reservations"."consumed_user_credits") = 'integer' AND "quota_reservations"."consumed_user_credits" >= 0),
	CONSTRAINT "quota_reservations_status" CHECK("quota_reservations"."status" IN ('pending', 'settled', 'released', 'reconcile')),
	CONSTRAINT "quota_reservations_provider_usage_state" CHECK("quota_reservations"."provider_usage_state" IN ('reserved', 'unknown', 'confirmed')),
	CONSTRAINT "quota_reservations_disposition" CHECK("quota_reservations"."intended_disposition" IS NULL OR "quota_reservations"."intended_disposition" IN ('settled', 'released')),
	CONSTRAINT "quota_reservations_version" CHECK(typeof("quota_reservations"."version") = 'integer' AND "quota_reservations"."version" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `quota_reservations_source_event_unique` ON `quota_reservations` (`source_event_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `quota_reservations_run_unique` ON `quota_reservations` (`run_id`);--> statement-breakpoint
CREATE INDEX `quota_reservations_organization_period_idx` ON `quota_reservations` (`organization_id`,`period_key`);--> statement-breakpoint
CREATE INDEX `quota_reservations_user_period_idx` ON `quota_reservations` (`user_id`,`period_key`);--> statement-breakpoint
CREATE INDEX `quota_reservations_feature_period_idx` ON `quota_reservations` (`feature_id`,`period_key`);--> statement-breakpoint
CREATE TABLE `usage_event_receipts` (
	`source_event_key` text PRIMARY KEY NOT NULL,
	`reservation_id` text NOT NULL,
	`fingerprint` text NOT NULL,
	`recorded_at` text NOT NULL,
	FOREIGN KEY (`reservation_id`) REFERENCES `quota_reservations`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "usage_event_receipts_nonempty" CHECK(length(trim("usage_event_receipts"."source_event_key")) > 0 AND length(trim("usage_event_receipts"."fingerprint")) > 0)
);
--> statement-breakpoint
CREATE INDEX `usage_event_receipts_reservation_idx` ON `usage_event_receipts` (`reservation_id`);--> statement-breakpoint
CREATE TABLE `usage_ledger` (
	`entry_id` text PRIMARY KEY NOT NULL,
	`source_event_key` text NOT NULL,
	`source_event_receipt_key` text NOT NULL,
	`reservation_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text,
	`feature_id` text NOT NULL,
	`run_id` text NOT NULL,
	`attempt_id` text,
	`provider_request_id` text,
	`kind` text NOT NULL,
	`unit` text,
	`quantity` integer,
	`certainty` text,
	`provider_id` text,
	`model_id` text,
	`native_cost_micros` integer,
	`currency` text,
	`pricing_version` text,
	`fx_version` text,
	`fx_numerator_jpy_micros` integer,
	`fx_denominator_native_micros` integer,
	`jpy_cost_micros` integer,
	`occurred_at` text NOT NULL,
	`reserved_period_key` text NOT NULL,
	`recorded_at` text NOT NULL,
	FOREIGN KEY (`reservation_id`) REFERENCES `quota_reservations`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "usage_ledger_scope_nonempty" CHECK(length(trim("usage_ledger"."organization_id")) > 0 AND length(trim("usage_ledger"."feature_id")) > 0 AND length(trim("usage_ledger"."run_id")) > 0),
	CONSTRAINT "usage_ledger_kind_payload" CHECK(("usage_ledger"."kind" = 'user_credit' AND "usage_ledger"."unit" IS NOT NULL AND length(trim("usage_ledger"."unit")) > 0 AND typeof("usage_ledger"."quantity") = 'integer' AND "usage_ledger"."quantity" >= 0 AND "usage_ledger"."certainty" IS NULL AND "usage_ledger"."provider_id" IS NULL AND "usage_ledger"."model_id" IS NULL AND "usage_ledger"."native_cost_micros" IS NULL AND "usage_ledger"."currency" IS NULL AND "usage_ledger"."pricing_version" IS NULL AND "usage_ledger"."fx_version" IS NULL AND "usage_ledger"."fx_numerator_jpy_micros" IS NULL AND "usage_ledger"."fx_denominator_native_micros" IS NULL AND "usage_ledger"."jpy_cost_micros" IS NULL) OR ("usage_ledger"."kind" = 'provider_cost' AND "usage_ledger"."unit" IS NULL AND "usage_ledger"."quantity" IS NULL AND "usage_ledger"."certainty" = 'confirmed' AND "usage_ledger"."provider_id" IS NOT NULL AND length(trim("usage_ledger"."provider_id")) > 0 AND "usage_ledger"."model_id" IS NOT NULL AND length(trim("usage_ledger"."model_id")) > 0 AND typeof("usage_ledger"."native_cost_micros") = 'integer' AND "usage_ledger"."native_cost_micros" >= 0 AND "usage_ledger"."currency" IS NOT NULL AND length(trim("usage_ledger"."currency")) > 0 AND "usage_ledger"."pricing_version" IS NOT NULL AND length(trim("usage_ledger"."pricing_version")) > 0 AND "usage_ledger"."fx_version" IS NOT NULL AND length(trim("usage_ledger"."fx_version")) > 0 AND typeof("usage_ledger"."fx_numerator_jpy_micros") = 'integer' AND "usage_ledger"."fx_numerator_jpy_micros" > 0 AND typeof("usage_ledger"."fx_denominator_native_micros") = 'integer' AND "usage_ledger"."fx_denominator_native_micros" > 0 AND typeof("usage_ledger"."jpy_cost_micros") = 'integer' AND "usage_ledger"."jpy_cost_micros" >= 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_ledger_source_event_unique` ON `usage_ledger` (`source_event_key`);--> statement-breakpoint
CREATE INDEX `usage_ledger_organization_period_idx` ON `usage_ledger` (`organization_id`,`reserved_period_key`);--> statement-breakpoint
CREATE INDEX `usage_ledger_user_period_idx` ON `usage_ledger` (`user_id`,`reserved_period_key`);--> statement-breakpoint
CREATE INDEX `usage_ledger_feature_period_idx` ON `usage_ledger` (`feature_id`,`reserved_period_key`);--> statement-breakpoint
CREATE INDEX `usage_ledger_reservation_idx` ON `usage_ledger` (`reservation_id`);--> statement-breakpoint
CREATE TABLE `usage_ledger_quantities` (
	`id` text PRIMARY KEY NOT NULL,
	`ledger_entry_id` text NOT NULL,
	`line_index` integer NOT NULL,
	`unit_type` text NOT NULL,
	`quantity` integer NOT NULL,
	`rate_numerator_native_micros` integer NOT NULL,
	`rate_denominator_units` integer NOT NULL,
	FOREIGN KEY (`ledger_entry_id`) REFERENCES `usage_ledger`(`entry_id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "usage_ledger_quantities_values" CHECK(typeof("usage_ledger_quantities"."line_index") = 'integer' AND "usage_ledger_quantities"."line_index" >= 0 AND length(trim("usage_ledger_quantities"."unit_type")) > 0 AND typeof("usage_ledger_quantities"."quantity") = 'integer' AND "usage_ledger_quantities"."quantity" >= 0 AND typeof("usage_ledger_quantities"."rate_numerator_native_micros") = 'integer' AND "usage_ledger_quantities"."rate_numerator_native_micros" >= 0 AND typeof("usage_ledger_quantities"."rate_denominator_units") = 'integer' AND "usage_ledger_quantities"."rate_denominator_units" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `usage_ledger_quantities_entry_line_unique` ON `usage_ledger_quantities` (`ledger_entry_id`,`line_index`);--> statement-breakpoint
CREATE INDEX `usage_ledger_quantities_unit_idx` ON `usage_ledger_quantities` (`unit_type`);--> statement-breakpoint
CREATE INDEX `usage_ledger_quantities_entry_idx` ON `usage_ledger_quantities` (`ledger_entry_id`);--> statement-breakpoint
CREATE TABLE `usage_transaction_guards` (
	`id` text PRIMARY KEY NOT NULL,
	`assertion` integer NOT NULL,
	CONSTRAINT "usage_transaction_guards_assertion" CHECK("usage_transaction_guards"."assertion" = 1)
);
--> statement-breakpoint
CREATE TRIGGER `usage_event_receipts_immutable_before_update`
BEFORE UPDATE ON `usage_event_receipts`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'USAGE_EVENT_RECEIPT_IMMUTABLE');
END;
--> statement-breakpoint
CREATE TRIGGER `usage_event_receipts_immutable_before_delete`
BEFORE DELETE ON `usage_event_receipts`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'USAGE_EVENT_RECEIPT_IMMUTABLE');
END;
--> statement-breakpoint
CREATE TRIGGER `usage_ledger_immutable_before_update`
BEFORE UPDATE ON `usage_ledger`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'USAGE_LEDGER_IMMUTABLE');
END;
--> statement-breakpoint
CREATE TRIGGER `usage_ledger_immutable_before_delete`
BEFORE DELETE ON `usage_ledger`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'USAGE_LEDGER_IMMUTABLE');
END;
--> statement-breakpoint
CREATE TRIGGER `usage_ledger_quantities_immutable_before_update`
BEFORE UPDATE ON `usage_ledger_quantities`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'USAGE_LEDGER_QUANTITY_IMMUTABLE');
END;
--> statement-breakpoint
CREATE TRIGGER `usage_ledger_quantities_immutable_before_delete`
BEFORE DELETE ON `usage_ledger_quantities`
FOR EACH ROW
BEGIN
	SELECT RAISE(ABORT, 'USAGE_LEDGER_QUANTITY_IMMUTABLE');
END;
