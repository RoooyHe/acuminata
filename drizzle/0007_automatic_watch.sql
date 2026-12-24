ALTER TABLE `watch_states` ADD `automatic` text DEFAULT '未看' NOT NULL;
--> statement-breakpoint
UPDATE watch_states SET automatic=status WHERE manual=0;
