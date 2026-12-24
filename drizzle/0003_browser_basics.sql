CREATE TABLE `bookmarks` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`folder` text DEFAULT '' NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `downloads` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`filename` text DEFAULT '' NOT NULL,
	`savePath` text DEFAULT '' NOT NULL,
	`totalBytes` integer DEFAULT 0 NOT NULL,
	`receivedBytes` integer DEFAULT 0 NOT NULL,
	`state` text DEFAULT 'in-progress' NOT NULL,
	`profileId` text DEFAULT 'default' NOT NULL,
	`startedAt` integer NOT NULL,
	`finishedAt` integer
);
--> statement-breakpoint
CREATE INDEX `idx_downloads_started` ON `downloads` (`startedAt`);
--> statement-breakpoint
CREATE TABLE `profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`partition` text NOT NULL,
	`createdAt` integer NOT NULL
);
