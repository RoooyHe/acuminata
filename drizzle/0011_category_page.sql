ALTER TABLE `catalog_lists` ADD `updatedAt` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE catalog_lists SET updatedAt=coalesce((SELECT updatedAt FROM catalog WHERE url=catalog_lists.url),0);
--> statement-breakpoint
CREATE TRIGGER catalog_category_insert AFTER INSERT ON catalog_lists BEGIN
 UPDATE catalog_lists SET updatedAt=coalesce((SELECT updatedAt FROM catalog WHERE url=new.url),0)
 WHERE rowid=new.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER catalog_category_refresh AFTER UPDATE OF updatedAt ON catalog WHEN old.updatedAt!=new.updatedAt BEGIN
 UPDATE catalog_lists SET updatedAt=new.updatedAt WHERE url=new.url;
END;
--> statement-breakpoint
CREATE INDEX `idx_category_page` ON `catalog_lists` (`category`,`updatedAt`,`url`);