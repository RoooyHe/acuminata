import { randomUUID } from "node:crypto";
import { and, asc, count, desc, eq, inArray, or, sql } from "drizzle-orm";
import { readingArticles as articles } from "./schema.ts";
import type { Db } from "./db.ts";
import { canSavePage } from "../shared/tab-workspace.ts";
import {
  maxHighlights,
  maxTags,
  maxReadingEntries,
  type ReadingBatch,
  type ReadingEntry,
  readingPageSize,
  type ReadingArticle,
  type ReadingEdit,
  type ReadingPage,
  type ReadingQuery,
  type ReadingSnapshot,
} from "../shared/reading-list.ts";

export class ReadingListStore {
  private db: Db;
  private emit: (type: string, data: { id?: string; progressOnly?: boolean }) => void;
  constructor(db: Db, emit: ReadingListStore["emit"]) {
    this.db = db;
    this.emit = emit;
  }

  save({ url, title, body, truncated }: ReadingSnapshot) {
    if (!canSavePage(url) || url.length > 8192)
      throw new Error("仅支持无内嵌账号的 HTTP 或 HTTPS 网页");
    const existing = this.db.orm
      .select({ id: articles.id })
      .from(articles)
      .where(eq(articles.url, url))
      .get();
    if (existing) return { id: existing.id as string, created: false };
    if (!body.trim() || body.length > 60000) throw new Error("没有可保存的正文");
    const id = randomUUID();
    this.db.write(
      this.db.orm.insert(articles).values({
        id,
        url,
        title: title.slice(0, 512) || url,
        body,
        truncated,
        savedAt: Date.now(),
      }),
    );
    this.emit("readingListUpdated", { id });
    return { id, created: true };
  }

  refresh(id: string, snapshot: ReadingSnapshot) {
    const old = this.get(id);
    const { url, title, body, truncated } = snapshot;
    if (old.url !== url || !canSavePage(url) || !body.trim() || body.length > 60000)
      throw new Error("当前网页与副本不匹配或正文无效");
    // 正文变化时只迁移能在新旧两份文本中唯一定位的摘录，全部通过才写入。
    const highlights =
      old.body === body
        ? old.highlights
        : old.highlights
            .map(({ start, end }) => {
              const quote = old.body.slice(start, end);
              const offset = body.indexOf(quote);
              if (
                offset < 0 ||
                body.lastIndexOf(quote) !== offset ||
                old.body.indexOf(quote) !== old.body.lastIndexOf(quote)
              )
                throw new Error("有摘录已消失或无法唯一定位，已保留原副本");
              return { start: offset, end: offset + quote.length };
            })
            .sort((a, b) => a.start - b.start);
    if (highlights.some((h, i) => i > 0 && highlights[i - 1].end > h.start))
      throw new Error("新版中的摘录位置重叠，已保留原副本");
    this.db.write(
      this.db.orm
        .update(articles)
        .set({
          body,
          truncated,
          highlights,
          title: title.slice(0, 512) || url,
          savedAt: Date.now(),
        })
        .where(eq(articles.id, id)),
    );
    this.emit("readingListUpdated", { id });
  }

  list({ filter, search, page, tag, order }: ReadingQuery): ReadingPage {
    const term = search.trim();
    const { id, url, title, body, tags, done, note, savedAt, progress, truncated, highlights } =
      articles;
    const unread = eq(done, false);
    const annotated = or(sql`length(${note}) > 0`, sql`json_array_length(${highlights}) > 0`);
    const bodyPosition = sql`instr(lower(${body}),lower(${term}))`;
    const where = and(
      tag ? sql`exists (select 1 from json_each(${tags}) where value = ${tag})` : undefined,
      filter === "unread"
        ? unread
        : filter === "done"
          ? eq(done, true)
          : filter === "annotated"
            ? annotated
            : undefined,
      term
        ? or(
            ...[title, url, note].map((field) => sql`instr(lower(${field}),lower(${term})) > 0`),
            sql`exists (select 1 from json_each(${tags}) where instr(lower(value),lower(${term})) > 0)`,
            sql`${bodyPosition}>0`,
          )
        : undefined,
    );
    // 列表只取摘要，长文打开时再读。instr 让 %、_ 等按字面值搜索。
    const preview = term
      ? sql`substr(${body}, max(1,${bodyPosition}-28),120)`
      : sql`substr(${body},1,120)`;
    const newest = [desc(savedAt), desc(id)];
    const sort = {
      newest,
      oldest: [asc(savedAt), asc(id)],
      progress: [desc(progress), ...newest],
      title: [sql`${title} collate nocase`, ...newest],
    };
    const items = this.db.orm
      .select({
        id,
        url,
        title,
        tags,
        savedAt,
        done,
        progress,
        truncated,
        preview,
        highlightCount: sql`json_array_length(${highlights})`,
        hasNote: sql`length(${note}) > 0`.mapWith(Boolean),
      })
      .from(articles)
      .where(where)
      .orderBy(...sort[order ?? "newest"])
      .limit(readingPageSize)
      .offset(page * readingPageSize)
      .all();
    const total = this.db.orm.select({ n: count() }).from(articles).where(where).get().n;
    const unreadCount = this.db.orm.select({ n: count() }).from(articles).where(unread).get().n;
    return { items, total, unread: unreadCount };
  }

  get(id: string): ReadingArticle {
    const row = this.db.orm.select().from(articles).where(eq(articles.id, id)).get();
    if (!row) throw new Error("文章已移除");
    return row;
  }

  batch(ids: string[], action: ReadingBatch) {
    const scope = inArray(articles.id, ids);
    this.db.sql.transaction(() => {
      const rows: { id: string; tags: string[] }[] = this.db.orm
        .select({ id: articles.id, tags: articles.tags })
        .from(articles)
        .where(scope)
        .all();
      if (!ids.length || rows.length !== ids.length) throw new Error("所选文章已变化，请重新选择");
      if (action.type === "remove") {
        this.db.write(this.db.orm.delete(articles).where(scope));
      } else if (action.type === "done") {
        this.db.write(this.db.orm.update(articles).set({ done: action.value }).where(scope));
      } else {
        for (const row of rows) {
          const tags =
            action.type === "tag"
              ? [...new Set([...row.tags, action.tag])]
              : row.tags.filter((t) => t !== action.tag);
          if (tags.length > maxTags) throw new Error("有文章会超过标签上限，本次未修改任何文章");
          this.db.write(this.db.orm.update(articles).set({ tags }).where(eq(articles.id, row.id)));
        }
      }
    })();
    this.emit("readingListUpdated", {});
  }

  *entries(ids?: string[]): Generator<ReadingEntry> {
    const scope = ids ? inArray(articles.id, ids) : undefined;
    const size = this.db.orm.select({ n: count() }).from(articles).where(scope).get().n;
    if (!size || (ids && ids.length !== size)) throw new Error("没有可导出的文章或选择已失效");
    if (size > maxReadingEntries) throw new Error("备份超过 2,000 篇，请分批选择导出");
    for (let offset = 0; offset < size; offset += readingPageSize) {
      const rows: ReadingArticle[] = this.db.orm
        .select()
        .from(articles)
        .where(scope)
        .orderBy(desc(articles.savedAt), desc(articles.id))
        .limit(readingPageSize)
        .offset(offset)
        .all();
      for (const { id, ...entry } of rows) yield entry;
    }
  }

  importEntries(entries: ReadingEntry[]) {
    const count = this.db.sql.transaction(() => {
      let added = 0;
      for (const entry of entries) {
        const exists = this.db.orm
          .select({ id: articles.id })
          .from(articles)
          .where(eq(articles.url, entry.url))
          .get();
        if (exists) continue;
        this.db.write(this.db.orm.insert(articles).values({ ...entry, id: randomUUID() }));
        added++;
      }
      return added;
    })();
    if (count) this.emit("readingListUpdated", {});
    return { count, skipped: entries.length - count };
  }

  edit(id: string, action: ReadingEdit) {
    const scope = eq(articles.id, id);
    if (action.type === "remove") {
      this.db.write(this.db.orm.delete(articles).where(scope));
      this.emit("readingListUpdated", { id });
      return;
    }
    const patch: Partial<ReadingArticle> = {};
    switch (action.type) {
      case "done":
        patch.done = action.value;
        break;
      case "progress":
        patch.progress = action.value;
        break;
      case "annotate":
        patch.note = action.note;
        patch.tags = [...new Set(action.tags)];
        break;
      case "highlight":
      case "unhighlight": {
        const { body, highlights } = this.get(id);
        const { start, end } = action;
        if (start < 0 || end > body.length || start >= end || !body.slice(start, end).trim())
          throw new Error("请选择正文中的文字");
        if (action.type === "unhighlight") {
          patch.highlights = highlights.filter((h) => h.start !== start || h.end !== end);
        } else {
          if (highlights.some((h) => h.start < end && start < h.end))
            throw new Error("选区与已有摘录重叠");
          if (highlights.length >= maxHighlights)
            throw new Error("每篇文章最多保存 " + maxHighlights + " 条摘录");
          patch.highlights = [...highlights, { start, end }].sort((a, b) => a.start - b.start);
        }
        break;
      }
    }
    this.db.write(this.db.orm.update(articles).set(patch).where(scope));
    this.emit("readingListUpdated", { id, progressOnly: action.type === "progress" });
  }
}
