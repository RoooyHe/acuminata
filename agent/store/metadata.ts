import { eq, and, ne, inArray, isNull, sql } from "drizzle-orm";
import { metadataJobs as jobs, catalog, catalogLists } from "./schema.ts";
import { fromJson } from "./json-column.ts";
import { terms } from "../metadata.ts";
import { siteHints, verifiedSuggestion } from "../site-metadata.ts";

export class MetadataStore {
  db: any;
  adapters: any;
  constructor(db, adapters) {
    this.db = db;
    this.adapters = adapters;
  }
  domains() {
    const pkg = this.adapters.find(
      (p) => p.format === "ata" && ["1wck.ata","hsck.ata"].includes(p.file) && p.sites?.includes("666.1wck.cc"),
    );
    return pkg?.sites || [];
  }
  matches(url: string) {
    if (!URL.canParse(url)) return false;
    const u = new URL(url);
    return (
      u.protocol === "https:" &&
      this.domains().includes(u.hostname) &&
      /^\/v5\/\d+-\d+-\d+\.html$/.test(u.pathname)
    );
  }
  row(url: string) {
    return this.db.orm.select().from(catalog).where(eq(catalog.url, url)).get();
  }
  apply(row, author: string, source: string, tags: string[], model = false) {
    const ev = fromJson(row.evidence, {});
    const patch: any = {};
    if (author && row.authorEdit === null && row.authors === "[]") {
      patch.authors = JSON.stringify([author]);
      ev.authors = source;
    }
    if (tags.length && row.tagEdit === null && (!ev.tags || ev.tags.endsWith("推测"))) {
      const next = JSON.stringify(terms([...fromJson(row.tags, []), ...tags]));
      if (next !== row.tags) {
        patch.tags = next;
        ev.tags = model || ev.tags === "Agent 推测" ? "Agent 推测" : "标题推测";
      }
    }
    if (!Object.keys(patch).length) return false;
    this.db.write(
      this.db.orm
        .update(catalog)
        .set({ ...patch, evidence: JSON.stringify(ev) })
        .where(eq(catalog.url, row.url)),
    );
    return true;
  }
  index(url: string, category = "", changed = false) {
    if (!this.matches(url)) return;
    const row = this.row(url);
    if (!row?.title) return;
    const prev = this.db.orm.select().from(jobs).where(eq(jobs.url, url)).get();
    const domestic = ["国产系列", "国产视频"].includes(category);
    const hints = siteHints(row.title, domestic);
    const token = hints.token.toLowerCase() || (!changed ? prev?.token : null) || null;
    this.db.write(
      this.db.orm
        .insert(jobs)
        .values({ url, token })
        .onConflictDoUpdate({
          target: jobs.url,
          set: { token, ...(changed ? { done: 0 } : {}) },
        }),
    );
    this.apply(row, hints.author, hints.source, hints.tags);
    if (!token || (!changed && prev?.token === token)) return;
    const peer = this.db.orm
      .select({ url: jobs.url })
      .from(jobs)
      .innerJoin(catalog, eq(jobs.url, catalog.url))
      .where(
        and(
          eq(jobs.token, token),
          ne(catalog.title, row.title),
          inArray(catalog.domain, this.domains()),
        ),
      )
      .get();
    if (!peer) return;
    for (const current of [this.row(row.url), this.row(peer.url)]) {
      const value = siteHints(current.title, true).token;
      if (value && value.toLowerCase() === token) this.apply(current, value, "尾部署名待确认", []);
    }
  }
  private scanned = 0;
  private domainKey = "";
  backfill() {
    const key = JSON.stringify(this.domains());
    if (this.domainKey !== key) {
      this.domainKey = key;
      this.scanned = 0;
    }
    if (!this.domains().length) return 0;
    const end = this.db.scalar("SELECT max(rowid) FROM catalog") || 0;
    if (end <= this.scanned) return 0;
    const rows = this.db.orm
      .select({ url: catalog.url, seq: sql`catalog.rowid` })
      .from(catalog)
      .leftJoin(jobs, eq(jobs.url, catalog.url))
      .where(
        and(
          isNull(jobs.url),
          sql`catalog.rowid > ${this.scanned}`,
          inArray(catalog.domain, this.domains()),
          sql`${catalog.url} LIKE 'https://%/v5/%.html'`,
          ne(catalog.title, ""),
        ),
      )
      .orderBy(sql`catalog.rowid`)
      .limit(150)
      .all();
    this.db.orm.transaction(() => {
      for (const { url } of rows) {
        const links = this.db.orm
          .select()
          .from(catalogLists)
          .where(eq(catalogLists.url, url))
          .all();
        const category = links.find((l) => ["国产系列", "国产视频"].includes(l.category))?.category;
        if (this.matches(url)) this.index(url, category);
        else this.db.write(this.db.orm.insert(jobs).values({ url, done: 2 }).onConflictDoNothing());
      }
    });
    this.scanned = rows.length === 150 ? rows[149].seq : end;
    return rows.length;
  }
  eligible() {
    return and(eq(jobs.done, 0), inArray(jobs.readyDomain, this.domains()));
  }
  stats() {
    const active = !!this.domains().length;
    if (!active) return { active, pending: 0, completed: 0 };
    const pending = this.db.orm
      .select({ n: sql`count(*)` })
      .from(jobs)
      .where(this.eligible())
      .get().n;
    const completed = this.db.orm
      .select({ n: sql`count(*)` })
      .from(jobs)
      .where(eq(jobs.done, 1))
      .get().n;
    return { active, pending, completed };
  }
  batch() {
    const rows = this.db.orm
      .select({
        url: catalog.url,
        title: catalog.title,
        authorEdit: catalog.authorEdit,
        tagEdit: catalog.tagEdit,
      })
      .from(jobs)
      .innerJoin(catalog, eq(jobs.url, catalog.url))
      .where(this.eligible())
      .limit(8)
      .all();
    return rows
      .filter((r) => this.matches(r.url))
      .map((r, id) => ({
        ...r,
        id,
        categories: this.db.orm
          .select()
          .from(catalogLists)
          .where(eq(catalogLists.url, r.url))
          .limit(4)
          .all()
          .map((l) => l.category.slice(0, 32)),
      }));
  }
  commit(batch, items) {
    let filled = 0;
    this.db.orm.transaction(() => {
      for (const item of items) {
        const original = batch[item.id];
        if (!original || !this.matches(original.url)) continue;
        const row = this.row(original.url);
        if (
          !row ||
          row.title !== original.title ||
          row.authorEdit !== original.authorEdit ||
          row.tagEdit !== original.tagEdit
        )
          continue;
        const { author, tags } = verifiedSuggestion(row.title.slice(0, 240), item);
        if (
          this.apply(
            row,
            author,
            "Agent 署名待确认",
            fromJson(row.tags, []).every((t) => t.includes("·")) ? tags : [],
            true,
          )
        )
          filled++;
        this.db.write(this.db.orm.update(jobs).set({ done: 1 }).where(eq(jobs.url, row.url)));
      }
    });
    return filled;
  }
}
