CREATE TABLE `watch_states` (
	`identity` text NOT NULL,
	`profile` text NOT NULL,
	`status` text NOT NULL,
	`manual` integer DEFAULT 0 NOT NULL,
	`updatedAt` integer NOT NULL,
	PRIMARY KEY(`identity`, `profile`)
);
--> statement-breakpoint
ALTER TABLE `catalog` ADD `identity` text;--> statement-breakpoint
ALTER TABLE `catalog` ADD `rating` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `catalog` ADD `authors` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `catalog` ADD `tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `catalog` ADD `authorEdit` text;--> statement-breakpoint
ALTER TABLE `catalog` ADD `tagEdit` text;--> statement-breakpoint
ALTER TABLE `catalog` ADD `evidence` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `catalog_identity_unique` ON `catalog` (`identity`);