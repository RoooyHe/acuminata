CREATE TABLE `reading_articles` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`truncated` integer NOT NULL,
	`savedAt` integer NOT NULL,
	`done` integer DEFAULT false NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`note` text DEFAULT '' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`highlights` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reading_articles_url_unique` ON `reading_articles` (`url`);--> statement-breakpoint
CREATE INDEX `idx_reading_saved` ON `reading_articles` (`savedAt`);