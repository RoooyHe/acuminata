CREATE INDEX `idx_candidates_created` ON `candidates` (`createdAt`);--> statement-breakpoint
CREATE INDEX `idx_catalog_rating` ON `catalog` (`rating`);
--> statement-breakpoint
CREATE VIRTUAL TABLE catalog_fts USING fts5(title,authors,tags,tokenize='trigram');
--> statement-breakpoint
INSERT INTO catalog_fts(rowid,title,authors,tags)
SELECT rowid,title,coalesce(authorEdit,authors),coalesce(tagEdit,tags) FROM catalog;
--> statement-breakpoint
CREATE TRIGGER catalog_search_add AFTER INSERT ON catalog BEGIN
 INSERT INTO catalog_fts(rowid,title,authors,tags)
 VALUES(new.rowid,new.title,coalesce(new.authorEdit,new.authors),coalesce(new.tagEdit,new.tags));
END;
--> statement-breakpoint
CREATE TRIGGER catalog_search_remove AFTER DELETE ON catalog BEGIN
 DELETE FROM catalog_fts WHERE rowid=old.rowid;
END;
--> statement-breakpoint
CREATE TRIGGER catalog_search_change AFTER UPDATE OF title,authors,tags,authorEdit,tagEdit ON catalog
WHEN old.title IS NOT new.title OR coalesce(old.authorEdit,old.authors) IS NOT coalesce(new.authorEdit,new.authors)
 OR coalesce(old.tagEdit,old.tags) IS NOT coalesce(new.tagEdit,new.tags) BEGIN
 UPDATE catalog_fts SET title=new.title,authors=coalesce(new.authorEdit,new.authors),tags=coalesce(new.tagEdit,new.tags)
 WHERE rowid=old.rowid;
END;
