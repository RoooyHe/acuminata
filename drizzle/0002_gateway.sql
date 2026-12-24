CREATE TABLE `permissions` (
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL,
	`capability` text NOT NULL,
	`scope` text,
	`grantedAt` integer NOT NULL,
	`expiresAt` integer
);
--> statement-breakpoint
CREATE INDEX `idx_permissions_subject` ON `permissions` (`subject`);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`timestamp` integer NOT NULL,
	`subject` text NOT NULL,
	`capability` text NOT NULL,
	`tool` text NOT NULL,
	`args` text DEFAULT '{}' NOT NULL,
	`outcome` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_audit_ts` ON `audit_log` (`timestamp`);
