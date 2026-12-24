CREATE VIRTUAL TABLE `records_fts` USING fts5(
	`title`,
	`url`,
	`matchedRule`,
	content='records',
	content_rowid='rowid',
	tokenize='trigram'
);
--> statement-breakpoint
INSERT INTO `records_fts` (`rowid`, `title`, `url`, `matchedRule`)
	SELECT `rowid`, `title`, `url`, `matchedRule` FROM `records`;
--> statement-breakpoint
CREATE TRIGGER `records_fts_ai` AFTER INSERT ON `records` BEGIN
	INSERT INTO `records_fts` (`rowid`, `title`, `url`, `matchedRule`)
		VALUES (new.`rowid`, new.`title`, new.`url`, new.`matchedRule`);
END;
--> statement-breakpoint
CREATE TRIGGER `records_fts_ad` AFTER DELETE ON `records` BEGIN
	INSERT INTO `records_fts` (`records_fts`, `rowid`, `title`, `url`, `matchedRule`)
		VALUES ('delete', old.`rowid`, old.`title`, old.`url`, old.`matchedRule`);
END;
--> statement-breakpoint
CREATE TRIGGER `records_fts_au` AFTER UPDATE ON `records` BEGIN
	INSERT INTO `records_fts` (`records_fts`, `rowid`, `title`, `url`, `matchedRule`)
		VALUES ('delete', old.`rowid`, old.`title`, old.`url`, old.`matchedRule`);
	INSERT INTO `records_fts` (`rowid`, `title`, `url`, `matchedRule`)
		VALUES (new.`rowid`, new.`title`, new.`url`, new.`matchedRule`);
END;
