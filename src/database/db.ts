// Shared low-level SQLite plumbing for the domain stores.
// It knows nothing about records, works or settings — only how to talk to SQLite.
// Every domain module takes a Db and uses only these helpers.
//
// 驱动是 better-sqlite3（原生模块，自带 FTS5）：写操作**立刻**落盘，
// 不再有「内存库 + 整份导出 + 原子 rename」那一套——SQLite 自己的事务日志已经保证原子性。

import Database from "better-sqlite3";
import fs from "fs";
import path from "path";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate as applyMigrations } from "drizzle-orm/better-sqlite3/migrator";
import { schema } from "./schema.ts";

/** 迁移目录：缺省按源码位置算（测试用）；打包后由组合根显式传。 */
const DEFAULT_MIGRATIONS_DIR = path.join(import.meta.dirname, "..", "..", "drizzle");

class Db {
  _onWriteError: any;
  _orm: any;
  recovered: any;
  sql: any;

  constructor(sqlDb: any) {
    this.sql = sqlDb;
    this._orm = null;
    this._onWriteError = null;
    /** 库里原来那份文件读不出来时为 { backupPath }（挪不动时 backupPath 是 null）。 */
    this.recovered = null;
  }

  /** Drizzle 查询构造器（同一个连接）。 */
  get orm() {
    if (!this._orm) this._orm = drizzle(this.sql, { schema });
    return this._orm;
  }

  /** Stream flat projections without loading the entire catalog into memory. */
  iterateRows(query: any) {
    const {sql,params} = query.toSQL();
    return this.sql.prepare(sql).iterate(...params);
  }

  /**
   * 执行一条 Drizzle 写语句。写立刻落盘，没有「标脏」这回事了；
   * 这个方法留着只是为了让调用点保持一句话的形状。
   * 写失败（文件被占住、磁盘满）要让人看见：先通知，再原样抛出去。
   */
  write(query: any) {
    try {
      query.run();
    } catch (e) {
      if (this._onWriteError) this._onWriteError(e);
      throw e;
    }
  }

  /** 写失败时的回调（组合根用它广播给界面）。 */
  onWriteError(fn: any) {
    this._onWriteError = fn;
  }

  all(sql: string, params: any[] = []) {
    return this.sql.prepare(sql).all(...params);
  }

  get(sql: string, params: any[] = []) {
    return this.sql.prepare(sql).get(...params) ?? null;
  }

  scalar(sql: string, params: any[] = []): any {
    const row = this.get(sql, params);
    if (!row) return null;
    return Object.values(row)[0];
  }

  run(sql: string, params: any[] = []) {
    this.sql.prepare(sql).run(...params);
  }

  /** DDL：可以一次给多条语句。 */
  exec(sql: string) {
    this.sql.exec(sql);
  }

  /**
   * 应用 `drizzle/` 下的迁移（drizzle-kit generate 生成）。
   * 库里已经有表、却没有迁移日志的老库直接跳过：现在没有需要补列的正式版，
   * 跑一遍只会因为「表已存在」报错。
   */
  migrate(dir: string = DEFAULT_MIGRATIONS_DIR) {
    const table = (name: string) =>
      this.scalar("SELECT count(*) AS c FROM sqlite_master WHERE type = 'table' AND name = ?", [
        name,
      ]) > 0;
    if (table("records") && !table("__drizzle_migrations")) {
      // 老库（没有迁移日志）：表都在，只缺日志。记一条基线——时间戳取第一条迁移的，
      // migrator 只看「最后一条已应用迁移的时间」，之后的迁移（比如 FTS 索引）就会补上。
      const journal = JSON.parse(fs.readFileSync(path.join(dir, "meta", "_journal.json"), "utf8"));
      const first = journal.entries[0];
      this.exec(
        "CREATE TABLE IF NOT EXISTS __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
      );
      this.run("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)", [
        "baseline",
        first.when,
      ]);
    }
    applyMigrations(this.orm, { migrationsFolder: dir });
  }

  /** 整份库的字节（备份、测试播种用）。 */
  export() {
    return this.sql.serialize();
  }

  close() {
    this.sql.close();
  }
}

/** 损坏的库挪到旁边，绝不删用户数据——读不出来也留着，也许还能人工救。 */
function moveAside(dbPath: string) {
  const backupPath = `${dbPath}.corrupt-${Date.now()}`;
  try {
    fs.renameSync(dbPath, backupPath);
    return backupPath;
  } catch (e) {
    return null; // 挪不动（被占用等）：原文件保持不动，至少别卡在启动上
  }
}

/**
 * 打开库。坏文件（不是 SQLite、被截断、读不出来）不能卡住启动：
 * 挪到旁边留档，空库开工，并把备份路径带回去报给用户。
 */
function openDatabase(dbPath: string) {
  if (dbPath !== ":memory:") {
    try {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    } catch (e) {
      /* 目录建不出来就交给下面的打开逻辑去报 */
    }
  }

  let sqlDb: any = null;
  try {
    sqlDb = new Database(dbPath);
    // 坏文件是「打开成功、第一次查询才报错」，所以这里主动探一次活。
    sqlDb.prepare("SELECT count(*) FROM sqlite_master").get();
    return new Db(sqlDb);
  } catch (e) {
    if (sqlDb) {
      try {
        sqlDb.close();
      } catch (closeError) {
        /* 已经打不开就算了 */
      }
    }
    if (!fs.existsSync(dbPath)) {
      // 没有文件 = 首次运行：上面那次 open 已经把空库建出来了，重开一次。
      return new Db(new Database(dbPath));
    }
    const backupPath = moveAside(dbPath);
    // 挪不动就退回内存库：启动不能被一个坏文件卡住。
    return Object.assign(new Db(new Database(backupPath ? dbPath : ":memory:")), {
      recovered: { backupPath },
    });
  }
}

export { Db, openDatabase };
