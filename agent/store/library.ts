import { and, eq, desc, inArray, isNull } from "drizzle-orm";
import { catalog, catalogLists, watchStates, records, candidates } from "./schema.ts";
import { siteKeyFor, mirrorGroupFor, workPath, preferredMirrorUrl } from "../cluster.ts";
import { matchBySites } from "../adapter.ts";
import { MetadataStore } from "./metadata.ts";
import { recognize, terms } from "../metadata.ts";
import { fromJson } from "./json-column.ts";

export class LibraryStore {
  db: any;
  adapters: any;
  settings: any;
  metadataStore: MetadataStore;
  constructor(db, { adapters, settings }) {
    this.metadataStore = new MetadataStore(db, adapters);
    Object.assign(this, { db, adapters, settings });
  }
  profile() {
    return this.settings.readBrowserData("default", "activeProfile", "default");
  }
  identity(url: string) {
    try {
      const link = new URL(url);
      return JSON.stringify([
        siteKeyFor(link.hostname.replace(/^www\./, ""), this.adapters),
        workPath(url, this.adapters),
      ]);
    } catch {
      return JSON.stringify(["", url]);
    }
  }
  activeUrl(url: string) {
    const preferred = preferredMirrorUrl(url, this.adapters);
    if (preferred) return preferred;
    const pkg = matchBySites(url, this.adapters);
    if (!pkg?.mirrors?.length) return url;
    const host = new URL(url).hostname;
    const group = mirrorGroupFor(host, this.adapters);
    const entry = pkg.list?.find(
      (l) => l.entryPath && new RegExp(l.entryPath).test(new URL(url).pathname),
    );
    if (!entry) return url;
    const current = new URL(entry.url);
    return group.includes(current.hostname) ? current.origin + new URL(url).pathname : url;
  }
  find(identity: string) {
    return this.db.orm.select().from(catalog).where(eq(catalog.identity, identity)).get();
  }
  state(identity: string, profile = this.profile()) {
    return this.db.orm
      .select()
      .from(watchStates)
      .where(and(eq(watchStates.identity, identity), eq(watchStates.profile, profile)))
      .get();
  }
  watch(identity: string, status: string, manual = false, profile = this.profile()) {
    const old = this.state(identity, profile);
    const previous = old?.automatic || "未看";
    const automatic =
      manual || previous === "已看完" || (previous !== "未看" && status === "已打开")
        ? previous
        : status;
    const pinned = manual || !!old?.manual;
    const visible = manual ? status : pinned ? old.status : automatic;
    if (visible === old?.status && !!old.manual === pinned && automatic === previous) return;
    const set = { status: visible, automatic, manual: Number(pinned), updatedAt: Date.now() };
    this.db.write(
      this.db.orm
        .insert(watchStates)
        .values({ identity, profile, ...set })
        .onConflictDoUpdate({ target: [watchStates.identity, watchStates.profile], set }),
    );
  }
  metadata(title: string, fields: any, old?: any) {
    const result = recognize(title, fields);
    const evidence = fromJson(old?.evidence, {});
    const patch: any = {};
    for (const [key, source] of [
      ["authors", result.authorSource],
      ["tags", result.tagSource],
    ]) {
      if (!source || (evidence[key]?.startsWith("页面") && !source.startsWith("页面"))) continue;
      if (evidence[key] && source === "尾部署名待确认" && evidence[key] !== "尾部署名待确认")
        continue;
      if (source === "标题推测" && evidence[key]) continue;
      patch[key] = JSON.stringify(result[key]);
      evidence[key] = source;
    }
    return { ...patch, evidence: JSON.stringify(evidence) };
  }
  // The first catalog URL is the stable foreign key for list membership.
  upsert(url: string, title: string, fields: any, fromList = false) {
    const identity = this.identity(url);
    const old =
      this.find(identity) ?? this.db.orm.select().from(catalog).where(eq(catalog.url, url)).get();
    const changed = !!old && fromList && !!title && title !== old.title;
    const patch = this.metadata(title, fields, changed ? undefined : old);
    const previous = fromJson(old?.evidence, {});
    // A list title changing must not erase authoritative detail-page metadata.
    if (changed) {
      const evidence = fromJson(patch.evidence, {});
      for (const key of ["authors", "tags"]) {
        if (previous[key]?.startsWith("页面") && !evidence[key]?.startsWith("页面")) {
          patch[key] = old[key];
          evidence[key] = previous[key];
        }
      }
      patch.evidence = JSON.stringify(evidence);
    }
    if (changed) {
      patch.tags ??= "[]";
      patch.authors ??= "[]";
    }
    if (!old) {
      this.db.write(
        this.db.orm.insert(catalog).values({
          identity,
          url,
          domain: new URL(url).hostname,
          title: title || "",
          fields: JSON.stringify(fields),
          updatedAt: Date.now(),
          ...patch,
        }),
      );
    } else if (fromList || Object.keys(patch).length > 1) {
      const data = fromList
        ? { title: title || old.title, fields: JSON.stringify(fields), updatedAt: Date.now() }
        : {};
      this.db.write(
        this.db.orm
          .update(catalog)
          .set({ ...patch, ...data })
          .where(eq(catalog.url, old.url)),
      );
    }
    if (!fromList && !old) this.metadataStore.index(url);
    return {
      changed,
      url: old?.url || url,
      identity: old?.identity || identity,
      rating: old?.rating || 0,
    };
  }
  visit(row: any, legacy = false) {
    const pkg = matchBySites(row.url, this.adapters);
    const id = this.identity(row.url);
    const old = this.find(id);
    if (
      !old &&
      !pkg?.list?.some(
        (l) => l.entryPath && new RegExp(l.entryPath).test(new URL(row.url).pathname),
      )
    )
      return null;
    const fields = fromJson(row.pageFields, {})[pkg?.file] || {};

    const item = this.upsert(row.url, row.title, fields);
    if (legacy && row.rating && !item.rating) this.rate(item.identity, row.rating);
    this.watch(item.identity, "已打开", false, legacy ? "default" : this.profile());
    return item;
  }
  playback(row: any, profile: string) {
    if (!row?.url || !URL.canParse(row.url)) return;
    const id = this.identity(row.url);
    if (!this.find(id)) {
      const pkg = matchBySites(row.url, this.adapters);
      if (
        !pkg?.list?.some(
          (l) => l.entryPath && new RegExp(l.entryPath).test(new URL(row.url).pathname),
        )
      )
        return;
      this.upsert(row.url, row.title || "", {});
    }
    this.watch(id, row.ended ? "已看完" : "观看中", false, profile);
  }
  rate(identity: string, rating: number) {
    this.db.write(
      this.db.orm.update(catalog).set({ rating }).where(eq(catalog.identity, identity)),
    );
  }
  edit(url: string, patch: any) {
    const row =
      this.find(this.identity(url)) ??
      this.db.orm.select().from(catalog).where(eq(catalog.url, url)).get();
    if (!row) throw new Error("目录中没有此作品");
    const changes: any = {};
    if (patch.rating !== undefined) changes.rating = patch.rating;
    if (patch.authors !== undefined)
      changes.authorEdit = patch.authors === null ? null : JSON.stringify(terms(patch.authors));
    if (patch.tags !== undefined) {
      changes.tagEdit = patch.tags === null ? null : JSON.stringify(terms(patch.tags));
      changes.evidence = JSON.stringify({ ...fromJson(row.evidence, {}), tagEditedAt: Date.now() });
    }
    if (Object.keys(changes).length)
      this.db.write(this.db.orm.update(catalog).set(changes).where(eq(catalog.url, row.url)));
    if (patch.status === "自动") {
      const profile = this.profile();
      const current = this.state(row.identity, profile);
      if (current)
        this.db.write(
          this.db.orm
            .update(watchStates)
            .set({ status: current.automatic, manual: 0, updatedAt: Date.now() })
            .where(and(eq(watchStates.identity, row.identity), eq(watchStates.profile, profile))),
        );
    } else if (patch.status) this.watch(row.identity, patch.status, true);
    return row;
  }
  relatedRecords(url: string) {
    const domain = new URL(url).hostname;
    const id = this.identity(url);
    return this.db.orm
      .select({ id: records.id, url: records.url })
      .from(records)
      .where(inArray(records.matchedRule, mirrorGroupFor(domain, this.adapters)))
      .all()
      .filter((r) => this.identity(r.url) === id);
  }
  statuses(site: string, paths: string[], out: any) {
    const profile = this.profile();
    for (const path of paths) {
      const id = this.identity("https://" + site + path);
      const row = this.find(id);
      if (!row) continue;
      const status = this.state(id, profile)?.status || "未看";
      out[path] = { label: status, watched: status !== "未看", rating: row.rating };
    }
    return out;
  }
  // Old HSCK had visits and playback but no list-backed catalog. Import that
  // history once when both former groups share the same stable identity.
  mergeHsckHistory(profiles: any[]) {
    const key = "hsck-history-v1";
    const group = mirrorGroupFor("111.9997hsck.cc", this.adapters);
    if (
      !this.metadataStore.domains().includes("111.9997hsck.cc") ||
      group[0] !== "666.1wck.cc" ||
      this.settings.readBrowserData("default", key, false)
    )
      return;
    const legacy = group.filter((host) =>
      [
        "111.9997hsck.cc",
        "111.9977hsck.cc",
        "111.1pck.cc",
        "222.1qck.cc",
        "444.1rck.cc",
        "111.1tck.cc",
        "111.1vck.cc",
      ].includes(host),
    );
    this.db.orm.transaction(() => {
      const rows = this.db.orm
        .select({ url: records.url, title: records.title, rating: records.rating })
        .from(records)
        .where(inArray(records.matchedRule, legacy))
        .orderBy(desc(records.timestamp))
        .all();
      for (const row of rows) {
        if (!this.metadataStore.matches(row.url)) continue;
        const id = this.identity(row.url);
        const existing = this.find(id);
        if (!existing) {
          this.visit(row, true);
          continue;
        }
        this.watch(id, "已打开", false, "default");
        if (!existing.rating && row.rating) this.rate(id, row.rating);
      }
      for (const { id } of profiles) {
        for (const row of this.settings.readBrowserData(id, "playback", [])) {
          if (
            row?.url &&
            this.metadataStore.matches(row.url) &&
            legacy.includes(new URL(row.url).hostname)
          )
            this.playback(row, id);
        }
      }
      this.settings.writeBrowserData("default", key, true);
    });
  }
  migrate(profiles: any[]) {
    if (this.settings.readBrowserData("default", "library-v1", false)) return;
    this.db.orm.transaction(() => {
      for (const row of this.db.orm
        .select()
        .from(catalog)
        .where(isNull(catalog.identity))
        .orderBy(desc(catalog.updatedAt))
        .all()) {
        const identity = this.identity(row.url);
        const old = this.find(identity);
        if (old) {
          for (const link of this.db.orm
            .select()
            .from(catalogLists)
            .where(eq(catalogLists.url, row.url))
            .all()) {
            this.db.write(
              this.db.orm
                .insert(catalogLists)
                .values({ ...link, url: old.url })
                .onConflictDoNothing(),
            );
          }
          const duplicate = this.db.orm
            .select()
            .from(candidates)
            .where(eq(candidates.url, row.url))
            .get();
          if (duplicate) {
            const primary = this.db.orm
              .select()
              .from(candidates)
              .where(eq(candidates.url, old.url))
              .get();
            if (primary)
              this.db.write(this.db.orm.delete(candidates).where(eq(candidates.id, duplicate.id)));
            else
              this.db.write(
                this.db.orm
                  .update(candidates)
                  .set({ url: old.url })
                  .where(eq(candidates.id, duplicate.id)),
              );
          }
          this.db.write(this.db.orm.delete(catalogLists).where(eq(catalogLists.url, row.url)));
          this.db.write(this.db.orm.delete(catalog).where(eq(catalog.url, row.url)));
        } else
          this.db.write(
            this.db.orm
              .update(catalog)
              .set({ identity, ...this.metadata(row.title, fromJson(row.fields, {})) })
              .where(eq(catalog.url, row.url)),
          );
      }
      for (const row of this.db.iterateRows(
        this.db.orm
          .select({
            url: records.url,
            title: records.title,
            rating: records.rating,
            pageFields: records.pageFields,
          })
          .from(records)
          .orderBy(desc(records.timestamp)),
      ))
        this.visit(row, true);
      for (const { id } of profiles)
        for (const row of this.settings.readBrowserData(id, "playback", [])) this.playback(row, id);
      this.settings.writeBrowserData("default", "library-v1", true);
    });
  }
}
