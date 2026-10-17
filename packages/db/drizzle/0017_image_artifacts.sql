CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`file_id` text,
	`content_type` text NOT NULL,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`byte_length` integer NOT NULL,
	`retention_expires_at` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `ai_runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organization_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`file_id`) REFERENCES `private_files`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "artifacts_image_contract" CHECK("artifacts"."kind" = 'image' AND "artifacts"."content_type" = 'image/png' AND "artifacts"."width" = 1024 AND "artifacts"."height" = 1024 AND "artifacts"."byte_length" > 0 AND "artifacts"."byte_length" <= 5242880),
	CONSTRAINT "artifacts_retention" CHECK("artifacts"."retention_expires_at" > "artifacts"."created_at")
);
--> statement-breakpoint
CREATE UNIQUE INDEX `artifacts_run_unique` ON `artifacts` (`run_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `artifacts_file_unique` ON `artifacts` (`file_id`);