import fs from "fs";
import path from "path";
import { openDatabase, type Db } from "./db.ts";

export class DatabaseLifecycle {
  private connection: Db | null = null;
  get db() {
    if (!this.connection) throw new Error("数据库未打开");
    return this.connection;
  }
  recovered: Db["recovered"];
  async initialize(dbPath: string, migrationsDir: string | undefined, setup: (db: Db) => void) {
    const db = await openDatabase(dbPath);
    this.recovered = db.recovered;
    this.connection = db;
    try {
      db.migrate(migrationsDir);
      setup(db);
    } catch (error) {
      this.close();
      throw error;
    }
  }
  close() {
    this.connection?.close();
    this.connection = null;
  }
  /** 写失败（文件被占住、磁盘满）时通知：组合根据此告诉用户「这次没存上」。 */
  onWriteError(fn: any) {
    this.db.onWriteError(fn);
  }

  export() {
    return this.db.export();
  }

  // Serialize a consistent snapshot and retain only the latest backups.
  backup(dir: string, keep = 5) {
    fs.mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const file = path.join(dir, `tracker-${stamp}.db`);
    fs.writeFileSync(file, Buffer.from(this.db.export()));
    const stale = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith("tracker-") && f.endsWith(".db") && f !== path.basename(file))
      .sort()
      .reverse()
      .slice(keep - 1);
    for (const f of stale) fs.unlinkSync(path.join(dir, f));
    return file;
  }
}
