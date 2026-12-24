ALTER TABLE `audit_log` ADD COLUMN `resultHash` text;
--> statement-breakpoint
ALTER TABLE `audit_log` ADD COLUMN `resultBytes` integer;
