// 下载：站点页触发的下载任务。内核（site-page.js）把 `will-download` 交到这里，
// 进度与终态都落库，界面只看这张表。

import { desc, eq, ne } from "drizzle-orm";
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

  list(limit = 100) {
    return this.db.orm
      .select()
      .from(downloads)
      .orderBy(desc(downloads.startedAt))
      .limit(limit)
      .all();
  }

  /** 内核报告：一次下载开始了。 */
  start({ url, filename, savePath, totalBytes, profileId = "default" }: any) {
    const row = {
      id: uuid(),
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

  remove(id: string) {
    this.db.write(this.db.orm.delete(downloads).where(eq(downloads.id, id)));
    this.emit("downloadsUpdated");
    return true;
  }

  clear() {
    this.db.write(this.db.orm.delete(downloads).where(ne(downloads.state, "in-progress")));
    this.emit("downloadsUpdated");
    return true;
  }
}

export { DownloadStore };
