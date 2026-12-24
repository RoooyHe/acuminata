CREATE TABLE `metadata_jobs` (
	`url` text PRIMARY KEY NOT NULL,
	`token` text,
	`done` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_metadata_token` ON `metadata_jobs` (`token`);--> statement-breakpoint
CREATE INDEX `idx_metadata_done` ON `metadata_jobs` (`done`);