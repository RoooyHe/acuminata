CREATE TABLE `catalog` (
	`url` text PRIMARY KEY NOT NULL,
	`domain` text NOT NULL,
	`title` text NOT NULL,
	`fields` text NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_catalog_updated` ON `catalog` (`updatedAt`);--> statement-breakpoint
CREATE TABLE `catalog_lists` (
	`url` text NOT NULL,
	`category` text NOT NULL,
	PRIMARY KEY(`url`, `category`)
);
--> statement-breakpoint
CREATE INDEX `idx_catalog_category` ON `catalog_lists` (`category`);
--> statement-breakpoint
INSERT INTO catalog (url, domain, title, fields, updatedAt)
SELECT url, domain, title, fields, updatedAt FROM candidates;
--> statement-breakpoint
INSERT INTO catalog_lists (url, category)
SELECT url, listName FROM candidates WHERE listName <> '';
