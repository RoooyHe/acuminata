// 书签：地址 + 标题 + 文件夹。书签栏就是 folder 为空的那一摞。
// 只管自己的 `bookmarks` 表。

import { asc, eq } from "drizzle-orm";
import { bookmarks } from "./schema.ts";
import { uuid, now } from "./ids.ts";

class BookmarkStore {
  db: any;
  emit: any;

  constructor(db: any, emit: any) {
    this.db = db;
    this.emit = emit || (() => {});
  }

  list(folder?: string) {
    return this.db.orm
      .select()
      .from(bookmarks)
      .where(folder === undefined ? undefined : eq(bookmarks.folder, folder))
      .orderBy(asc(bookmarks.createdAt))
      .all();
  }

  /** 加书签：同一个地址在同一文件夹里只留一条（重复添加 = 更新标题）。 */
  add({ url, title, folder = "" }: any) {
    if (!url) throw new Error("书签需要地址");
    const existing = this.db.orm
      .select()
      .from(bookmarks)
      .where(eq(bookmarks.url, url))
      .all()
      .find((b: any) => b.folder === folder);
    if (existing) {
      this.db.write(
        this.db.orm
          .update(bookmarks)
          .set({ title: title || existing.title })
          .where(eq(bookmarks.id, existing.id)),
      );
      this.emit("bookmarksUpdated");
      return { ...existing, title: title || existing.title };
    }
    const row = { id: uuid(), url, title: title || "", folder, createdAt: now() };
    this.db.write(this.db.orm.insert(bookmarks).values(row));
    this.emit("bookmarksUpdated");
    return row;
  }

  remove(id: string) {
    this.db.write(this.db.orm.delete(bookmarks).where(eq(bookmarks.id, id)));
    this.emit("bookmarksUpdated");
    return true;
  }

  /** 这个地址有没有被收藏（工具栏的星号靠它）。 */
  findByUrl(url: string) {
    if (!url) return null;
    return this.db.orm.select().from(bookmarks).where(eq(bookmarks.url, url)).get() || null;
  }
}

export { BookmarkStore };
