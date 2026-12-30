import { eq } from "drizzle-orm";
import { downloads, watchStates } from "./schema.ts";
import type { RecordStore } from "./record-store.ts";

// 旧库里只有这些数据能明确归属。无归属的书签、访问和作品留在默认库。
// 标记最后写，意外中断可以重试，用户之后清空历史也不会从旧库重新导入。
export function importProfileData(source: RecordStore, target: RecordStore, id: string) {
  if (id === "default" || target.readBrowserData(id, "imported-v1", false)) return;
  const rows = source.db.orm.select().from(downloads).where(eq(downloads.profileId, id)).all();
  const states = source.db.orm.select().from(watchStates).where(eq(watchStates.profile, id)).all();
  target.db.orm.transaction((tx) => {
    for (const row of rows) tx.insert(downloads).values(row).onConflictDoNothing().run();
    for (const row of states) tx.insert(watchStates).values(row).onConflictDoNothing().run();
    target.writeBrowserData("default", "activeProfile", id);
    for (const key of ["tabs", "history", "playback"]) {
      const value = source.readBrowserData(id, key, null);
      if (value !== null) target.writeBrowserData(id, key, value);
    }
    target.writeBrowserData(id, "imported-v1", true);
  });
}
