// 浏览器 Profile：一个 Profile 一份 Session（partition）。
// Cookie、存储、登录态都按 partition 隔离——切换 Profile 就是换一个 session。
// 内核按 `partition` 建 WebContentsView；这里只管「有哪些 Profile」。

import { asc, eq } from "drizzle-orm";
import { profiles } from "./schema.ts";
import { uuid, now } from "./ids.ts";

const DEFAULT_ID = "default";

class ProfileStore {
  db: any;
  emit: any;

  constructor(db: any, emit: any) {
    this.db = db;
    this.emit = emit || (() => {});
  }

  /** 首次启动给一个默认 Profile，免得界面空着。 */
  seedDefaults() {
    if (this.list().length > 0) return;
    this.db.write(
      this.db.orm.insert(profiles).values({
        id: DEFAULT_ID,
        name: "默认",
        // 默认 Profile 沿用历史 partition：老用户的 Cookie 与登录态因此还在。
        partition: "persist:acuminata",
        createdAt: now(),
      }),
    );
  }

  list() {
    return this.db.orm.select().from(profiles).orderBy(asc(profiles.createdAt)).all();
  }

  get(id: string) {
    return this.db.orm.select().from(profiles).where(eq(profiles.id, id)).get() || null;
  }

  create(name: string) {
    const id = uuid();
    const row = {
      id,
      name: name || "新 Profile",
      partition: `persist:acuminata-${id}`,
      createdAt: now(),
    };
    this.db.write(this.db.orm.insert(profiles).values(row));
    this.emit("profilesUpdated");
    return row;
  }

  /** 默认 Profile 删不掉（它是兜底）；其余删掉后，它的 session 目录留在磁盘上，不动用户数据。 */
  remove(id: string) {
    if (id === DEFAULT_ID) return false;
    this.db.write(this.db.orm.delete(profiles).where(eq(profiles.id, id)));
    this.emit("profilesUpdated");
    return true;
  }
}

export { ProfileStore, DEFAULT_ID as DEFAULT_PROFILE_ID };
