import { feedback, phrases } from "../modules/metadata/tags/feedback.ts";
import { vocabulary } from "../modules/metadata/tags/vocabulary.ts";
import { workPathGlob } from "../modules/catalog/hsck.ts";
import { ensureTagIndex, rankingTags } from "./tag-index.ts";
const allowed = new Set(vocabulary);

export function queue(meta, stats = false) {
  const db = meta.db;
  const domains = meta.domains();
  const empty = {
    active: !!domains.length,
    pending: 0,
    completed: 0,
    accepted: 0,
    rows: [] as any[],
  };
  if (!domains.length) return empty;
  ensureTagIndex(db);
  const scope =
    "c.domain IN (" +
    domains.map(() => "?").join(",") +
    ") AND c.title<>'' AND c.url GLOB 'https://'||c.domain || '" +
    workPathGlob +
    "'";
  const pending =
    " FROM clean_labels t JOIN catalog c ON c.rowid=t.rid WHERE t.kind='状态' AND t.label='待补标签' AND c.tagEdit IS NULL AND json_extract(c.evidence,'$.m4') IS NULL AND " +
    scope;
  if (stats)
    return {
      ...empty,
      pending: db.scalar("SELECT count(*)" + pending, domains),
      ...db.get(
        "SELECT count(*) completed, count(CASE WHEN json_extract(c.evidence,'$.m4')=1 THEN 1 END) accepted FROM catalog c WHERE json_extract(c.evidence,'$.m4') IS NOT NULL AND " +
          scope,
        domains,
      ),
    };
  const rows: any[] = [];
  for (const r of db.sql.prepare("SELECT c.url,c.title,c.tags" + pending).iterate(...domains)) {
    if (meta.matches(r.url)) rows.push(r);
    if (rows.length === 20) break;
  }
  if (!rows.length) return empty;
  const examples = db
    .all(
      "SELECT title,tags,tagEdit FROM catalog c WHERE tagEdit IS NOT NULL AND " +
        scope +
        " ORDER BY json_extract(evidence,'$.tagEditedAt') DESC, updatedAt DESC LIMIT 500",
      domains,
    )
    .map((r) => {
      const keep = rankingTags(r).filter((l) => allowed.has(l));
      return {
        keys: phrases(r.title),
        keep,
        drop: rankingTags({ ...r, tagEdit: null }).filter(
          (l) => allowed.has(l) && !keep.includes(l),
        ),
      };
    });
  return {
    ...empty,
    rows: rows.map((r, id) => ({
      ...r,
      id,
      ...feedback(examples, r.title),
      category: db.scalar("SELECT category FROM catalog_lists WHERE url=? LIMIT 1", [r.url]) || "",
    })),
  };
}

export function saveTags(meta, batch, results) {
  const conn = meta.db.sql;
  return conn.transaction(() => {
    let filled = 0;
    const save = conn.prepare("UPDATE catalog SET tags=?, evidence=? WHERE url=?");
    for (const item of batch) {
      const r = meta.row(item.url);
      if (
        !r ||
        !meta.matches(item.url) ||
        r.tagEdit != null ||
        r.title !== item.title ||
        r.tags !== item.tags
      )
        continue;
      const ev = JSON.parse(r.evidence);
      if (ev.m4 != null) continue;
      const added = results[item.id];
      if (added === undefined) continue;
      if (added.length) {
        filled++;
        if (!ev.tags?.startsWith("页面")) ev.tags = "Agent 推测";
        ev.m4Labels = added;
      }
      ev.m4 = added.length ? 1 : 0;
      save.run(
        JSON.stringify([...new Set([...JSON.parse(r.tags), ...added])]),
        JSON.stringify(ev),
        r.url,
      );
    }
    return filled;
  })();
}
