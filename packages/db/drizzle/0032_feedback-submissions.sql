CREATE TABLE `feedback_submissions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`run_id` text NOT NULL,
	`rating` integer NOT NULL,
	`consent_id` text,
	`snapshot_content` text,
	`snapshot_expires_at_ms` integer,
	`created_at_ms` integer NOT NULL,
	`updated_at_ms` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`consent_id`) REFERENCES `consent_records`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "feedback_submissions_identifiers" CHECK(length(trim("feedback_submissions"."id")) > 0 AND length(trim("feedback_submissions"."organization_id")) > 0 AND length("feedback_submissions"."run_id") BETWEEN 1 AND 128),
	CONSTRAINT "feedback_submissions_rating" CHECK(typeof("feedback_submissions"."rating") = 'integer' AND "feedback_submissions"."rating" IN (-1, 1)),
	CONSTRAINT "feedback_submissions_consent" CHECK(("feedback_submissions"."consent_id" IS NULL OR "feedback_submissions"."rating" = -1) AND ("feedback_submissions"."snapshot_content" IS NULL OR "feedback_submissions"."consent_id" IS NOT NULL)),
	CONSTRAINT "feedback_submissions_snapshot_size" CHECK("feedback_submissions"."snapshot_content" IS NULL OR length(CAST("feedback_submissions"."snapshot_content" AS BLOB)) BETWEEN 1 AND 262144),
	CONSTRAINT "feedback_submissions_snapshot_expiry" CHECK(("feedback_submissions"."snapshot_content" IS NULL AND "feedback_submissions"."snapshot_expires_at_ms" IS NULL) OR ("feedback_submissions"."snapshot_content" IS NOT NULL AND "feedback_submissions"."snapshot_expires_at_ms" IS NOT NULL AND typeof("feedback_submissions"."snapshot_expires_at_ms") = 'integer' AND "feedback_submissions"."snapshot_expires_at_ms" > "feedback_submissions"."updated_at_ms")),
	CONSTRAINT "feedback_submissions_timestamps" CHECK(typeof("feedback_submissions"."created_at_ms") = 'integer' AND "feedback_submissions"."created_at_ms" >= 0 AND typeof("feedback_submissions"."updated_at_ms") = 'integer' AND "feedback_submissions"."updated_at_ms" >= "feedback_submissions"."created_at_ms")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedback_submissions_user_run_unique` ON `feedback_submissions` (`user_id`,`run_id`);--> statement-breakpoint
CREATE INDEX `feedback_submissions_consent_idx` ON `feedback_submissions` (`consent_id`);--> statement-breakpoint
CREATE INDEX `feedback_submissions_snapshot_expiry_idx` ON `feedback_submissions` (`snapshot_expires_at_ms`) WHERE "feedback_submissions"."snapshot_expires_at_ms" IS NOT NULL;