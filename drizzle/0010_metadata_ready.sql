ALTER TABLE `metadata_jobs` ADD `readyDomain` text;--> statement-breakpoint
CREATE INDEX `idx_metadata_ready` ON `metadata_jobs` (`readyDomain`,`done`);
--> statement-breakpoint
-- Evaluate eligibility on changes instead of joining and parsing all rows on each status poll.
CREATE VIEW metadata_missing AS
 SELECT url,domain FROM catalog WHERE
 (authorEdit IS NULL AND authors='[]') OR
 (tagEdit IS NULL AND NOT EXISTS (SELECT 1 FROM json_each(catalog.tags) j WHERE instr(j.value,'·')=0)
  AND coalesce(json_extract(evidence,'$.tags'),'') IN ('','标题推测'));
--> statement-breakpoint
UPDATE metadata_jobs SET readyDomain=(SELECT domain FROM metadata_missing WHERE url=metadata_jobs.url);
--> statement-breakpoint
CREATE TRIGGER metadata_ready_add AFTER INSERT ON metadata_jobs BEGIN
 UPDATE metadata_jobs SET readyDomain=(SELECT domain FROM metadata_missing WHERE url=new.url)
 WHERE url=new.url;
END;
--> statement-breakpoint
CREATE TRIGGER metadata_ready_edit AFTER UPDATE OF domain,authorEdit,authors,tagEdit,tags,evidence ON catalog BEGIN
 UPDATE metadata_jobs SET readyDomain=(SELECT domain FROM metadata_missing WHERE url=new.url)
 WHERE url=new.url;
END;
--> statement-breakpoint
CREATE TRIGGER metadata_ready_delete AFTER DELETE ON catalog BEGIN
 DELETE FROM metadata_jobs WHERE url=old.url;
END;
