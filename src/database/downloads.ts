// 下载：站点页触发的下载任务。内核（src/main/browser/index.js）把 `will-download` 交到这里，
// 进度与终态都落库，界面只看这张表。

import { and, count, desc, eq, ne, or, sql } from "drizzle-orm";
import { downloadPageSize } from "../shared/browser-search.ts";
import { downloads } from "./schema.ts";
import { uuid, now } from "./ids.ts";

class DownloadStore {
  db: any;
  emit: any;

  constructor(db: any, emit: any) {
    this.db = db;
    this.emit = emit || (() => {});
  }

  // Electron 不跨进程续传。保留旧记录与路径，避免重启后一直轮询。
  interruptPending() {
    this.db.write(
      this.db.orm
        .update(downloads)
        .set({ state: "interrupted" })
        .where(eq(downloads.state, "in-progress")),
    );
  }

  list(limit = 100, profileId = "default") {
    return this.db.orm
      .select()
      .from(downloads)
      .where(eq(downloads.profileId, profileId))
      .orderBy(desc(downloads.startedAt))
      .limit(limit)
      .all();
  }

  get(id: string, profileId: string) {
    return this.db.orm
      .select()
      .from(downloads)
      .where(and(eq(downloads.profileId, profileId), eq(downloads.id, id)))
      .get();
  }

  search(profileId: string, search: string, page: number) {
    const term = search.trim();
    const where = and(
      eq(downloads.profileId, profileId),
      term
        ? or(
            ...[downloads.filename, downloads.savePath, downloads.url].map(
              (field) => sql`instr(lower(${field}),lower(${term}))>0`,
            ),
          )
        : undefined,
    );
    const total = this.db.orm.select({ n: count() }).from(downloads).where(where).get().n;
    const items = this.db.orm
      .select()
      .from(downloads)
      .where(where)
      .orderBy(desc(downloads.startedAt), desc(downloads.id))
      .limit(downloadPageSize)
      .offset(page * downloadPageSize)
      .all();
    return { total, items };
  }

  /** 内核报告：一次下载开始了。 */
  start({ url, filename, savePath, totalBytes, profileId = "default", source = "unknown" }: any) {
    const row = {
      id: uuid(),
      source,
      url,
      filename: filename || "",
      savePath: savePath || "",
      totalBytes: totalBytes || 0,
      receivedBytes: 0,
      state: "in-progress",
      profileId,
      startedAt: now(),
      finishedAt: null,
    };
    this.db.write(this.db.orm.insert(downloads).values(row));
    this.emit("downloadsUpdated");
    return row;
  }

  progress(id: string, receivedBytes: number) {
    this.db.write(this.db.orm.update(downloads).set({ receivedBytes }).where(eq(downloads.id, id)));
    this.emit("downloadsUpdated");
  }

  /** 终态：completed / failed / cancelled。 */
  finish(id: string, state: string, patch: any = {}) {
    this.db.write(
      this.db.orm
        .update(downloads)
        .set({ state, finishedAt: now(), ...patch })
        .where(eq(downloads.id, id)),
    );
    this.emit("downloadsUpdated");
  }

  remove(id: string, profileId = "default") {
    this.db.write(
      this.db.orm
        .delete(downloads)
        .where(
          and(
            eq(downloads.id, id),
            eq(downloads.profileId, profileId),
            ne(downloads.state, "in-progress"),
          ),
        ),
    );
    this.emit("downloadsUpdated");
    return true;
  }

  clear(profileId = "default") {
    this.db.write(
      this.db.orm
        .delete(downloads)
        .where(and(ne(downloads.state, "in-progress"), eq(downloads.profileId, profileId))),
    );
    this.emit("downloadsUpdated");
    return true;
  }
}

export { DownloadStore };
