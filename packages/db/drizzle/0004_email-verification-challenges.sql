CREATE TABLE `email_verification_challenges` (
	`user_id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`purpose` text DEFAULT 'registration_email' NOT NULL,
	`active_generation` text,
	`active_token_hash` text,
	`active_expires_at_ms` integer,
	`consumed_at_ms` integer,
	`consumption_id` text,
	`pending_generation` text,
	`pending_token_hash` text,
	`pending_expires_at_ms` integer,
	`pending_created_at_ms` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "email_verification_challenges_email_nonempty" CHECK(length(trim("email_verification_challenges"."email")) > 0),
	CONSTRAINT "email_verification_challenges_purpose" CHECK("email_verification_challenges"."purpose" = 'registration_email'),
	CONSTRAINT "email_verification_challenges_active_group" CHECK(("email_verification_challenges"."active_generation" IS NULL AND "email_verification_challenges"."active_token_hash" IS NULL AND "email_verification_challenges"."active_expires_at_ms" IS NULL AND "email_verification_challenges"."consumed_at_ms" IS NULL AND "email_verification_challenges"."consumption_id" IS NULL) OR ("email_verification_challenges"."active_generation" IS NOT NULL AND length(trim("email_verification_challenges"."active_generation")) > 0 AND "email_verification_challenges"."active_token_hash" IS NOT NULL AND length("email_verification_challenges"."active_token_hash") = 64 AND typeof("email_verification_challenges"."active_expires_at_ms") = 'integer' AND "email_verification_challenges"."active_expires_at_ms" >= 0)),
	CONSTRAINT "email_verification_challenges_consumption_pair" CHECK(("email_verification_challenges"."consumed_at_ms" IS NULL AND "email_verification_challenges"."consumption_id" IS NULL) OR ("email_verification_challenges"."consumed_at_ms" IS NOT NULL AND typeof("email_verification_challenges"."consumed_at_ms") = 'integer' AND "email_verification_challenges"."consumed_at_ms" >= 0 AND "email_verification_challenges"."consumption_id" IS NOT NULL AND length(trim("email_verification_challenges"."consumption_id")) > 0)),
	CONSTRAINT "email_verification_challenges_pending_group" CHECK(("email_verification_challenges"."pending_generation" IS NULL AND "email_verification_challenges"."pending_token_hash" IS NULL AND "email_verification_challenges"."pending_expires_at_ms" IS NULL AND "email_verification_challenges"."pending_created_at_ms" IS NULL) OR ("email_verification_challenges"."pending_generation" IS NOT NULL AND length(trim("email_verification_challenges"."pending_generation")) > 0 AND "email_verification_challenges"."pending_token_hash" IS NOT NULL AND length("email_verification_challenges"."pending_token_hash") = 64 AND typeof("email_verification_challenges"."pending_expires_at_ms") = 'integer' AND "email_verification_challenges"."pending_expires_at_ms" >= 0 AND typeof("email_verification_challenges"."pending_created_at_ms") = 'integer' AND "email_verification_challenges"."pending_created_at_ms" >= 0))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_verification_challenges_active_hash_unique` ON `email_verification_challenges` (`active_token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `email_verification_challenges_pending_hash_unique` ON `email_verification_challenges` (`pending_token_hash`);--> statement-breakpoint
CREATE TRIGGER `email_verification_challenges_verify_user`
AFTER UPDATE OF `consumed_at_ms` ON `email_verification_challenges`
WHEN OLD.`consumed_at_ms` IS NULL AND NEW.`consumed_at_ms` IS NOT NULL
BEGIN
	UPDATE `user`
	SET `email_verified` = 1,
		`updated_at` = NEW.`consumed_at_ms`
	WHERE `id` = NEW.`user_id`
		AND `email` = NEW.`email`
		AND NEW.`purpose` = 'registration_email';
	SELECT CASE
		WHEN changes() = 1 THEN 1
		ELSE RAISE(ABORT, 'EMAIL_VERIFICATION_USER_MISMATCH')
	END;
END;
