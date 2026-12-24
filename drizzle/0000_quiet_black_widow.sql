CREATE TABLE `agent_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text DEFAULT 'analysis' NOT NULL,
	`summary` text DEFAULT '',
	`system_prompt` text DEFAULT '',
	`created_at` integer NOT NULL,
	`completed_at` integer
);
--> statement-breakpoint
CREATE TABLE `agent_memories` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`key` text DEFAULT '',
	`value` text DEFAULT '',
	`weight` real DEFAULT 0.5,
	`source_conversation_id` text,
	`source_reflection` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_amm_type` ON `agent_memories` (`type`);--> statement-breakpoint
CREATE TABLE `agent_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`round` integer DEFAULT 0 NOT NULL,
	`role` text NOT NULL,
	`content` text DEFAULT '',
	`tool_calls` text,
	`tool_call_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_am_conv` ON `agent_messages` (`conversation_id`);--> statement-breakpoint
CREATE TABLE `agent_pending_actions` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`tool_name` text NOT NULL,
	`args` text DEFAULT '{}' NOT NULL,
	`reason` text DEFAULT '',
	`status` text DEFAULT 'pending' NOT NULL,
	`created_at` integer NOT NULL,
	`resolved_at` integer
);
--> statement-breakpoint
CREATE TABLE `candidates` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`domain` text NOT NULL,
	`matchedRule` text NOT NULL,
	`groupLabel` text NOT NULL,
	`adapterFile` text DEFAULT '' NOT NULL,
	`listName` text DEFAULT '' NOT NULL,
	`fields` text DEFAULT '{}' NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `candidates_url_unique` ON `candidates` (`url`);--> statement-breakpoint
CREATE INDEX `idx_candidates_rule` ON `candidates` (`matchedRule`);--> statement-breakpoint
CREATE TABLE `local_copies` (
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`sourceUrl` text NOT NULL,
	`directory` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`kind`, `value`)
);
--> statement-breakpoint
CREATE TABLE `recommendations` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`domain` text NOT NULL,
	`groupLabel` text NOT NULL,
	`reason` text,
	`score` integer DEFAULT 0 NOT NULL,
	`status` integer DEFAULT 0,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `records` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`domain` text NOT NULL,
	`matchedRule` text NOT NULL,
	`tabId` integer DEFAULT 0 NOT NULL,
	`timestamp` integer NOT NULL,
	`pinned` integer DEFAULT 0,
	`score` integer,
	`rating` integer DEFAULT 0,
	`createdAt` integer,
	`updatedAt` integer,
	`favIconUrl` text DEFAULT '',
	`description` text DEFAULT '',
	`ogImage` text DEFAULT '',
	`dwellTime` integer DEFAULT 0,
	`workId` text,
	`edition` text DEFAULT '',
	`pageSignature` text DEFAULT '[]',
	`pageFields` text DEFAULT '{}',
	`site` text
);
--> statement-breakpoint
CREATE INDEX `idx_records_ts` ON `records` (`timestamp`);--> statement-breakpoint
CREATE INDEX `idx_records_mr` ON `records` (`matchedRule`);--> statement-breakpoint
CREATE INDEX `idx_records_dedup` ON `records` (`url`,`tabId`,`timestamp`);--> statement-breakpoint
CREATE INDEX `idx_records_work` ON `records` (`workId`);--> statement-breakpoint
CREATE INDEX `idx_records_site` ON `records` (`site`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `watchlist` (
	`domain` text PRIMARY KEY NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`color` text DEFAULT '#5b8dee' NOT NULL,
	`regexFilter` text DEFAULT '',
	`regexTarget` text DEFAULT 'url'
);
--> statement-breakpoint
CREATE TABLE `work_ambiguities` (
	`workA` text NOT NULL,
	`workB` text NOT NULL,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`workA`, `workB`, `kind`, `value`)
);
--> statement-breakpoint
CREATE TABLE `work_keys` (
	`workId` text NOT NULL,
	`kind` text NOT NULL,
	`value` text NOT NULL,
	`confidence` text DEFAULT 'medium' NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`kind`, `value`)
);
--> statement-breakpoint
CREATE INDEX `idx_wk_work` ON `work_keys` (`workId`);--> statement-breakpoint
CREATE TABLE `works` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`score` integer DEFAULT 0 NOT NULL,
	`firstSeen` integer NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer
);
