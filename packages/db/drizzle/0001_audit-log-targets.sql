ALTER TABLE `audit_logs` ADD `target_type` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `target_id` text;--> statement-breakpoint
ALTER TABLE `audit_logs` ADD `result` text;--> statement-breakpoint
CREATE INDEX `audit_logs_organization_created_at_idx` ON `audit_logs` (`organization_id`,`created_at_ms`);
