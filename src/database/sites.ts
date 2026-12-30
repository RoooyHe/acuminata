// Sites domain: the watchlist — the sites we monitor, their labels/colors and
// regex rules. Two sources, one list: rows the user added by hand, plus the `sites`
// every `.ata` package declares (the package hosts them, docs/ata.md). Mirror grouping
// is declared by adapters (CONTEXT.md: 站点/镜像); the label is a display name (and the
// key of the UI's site filter), not a grouping key.
// 表结构由 `drizzle/` 下的迁移建（见 schema.ts）。

import { getGroupDomains } from "../modules/works/cluster.ts";
import { eq, sql } from "drizzle-orm";
import { watchlist } from "./schema.ts";

class SiteStore {
  db: any;
  emit: any;
  packages: any;

  /** @param {{packages?: () => Array<Object>}} [deps] `packages` 取当前已加载的包（重载后立刻跟上） */
  constructor(db, emit: any, { packages }: any = {}) {
    this.db = db;
    this.emit = emit || (() => {});
    this.packages = packages || (() => []);
  }
  /** 首次启动给一个默认站点，免得界面空着。 */
  seedDefaults() {
    const count = this.db.orm
      .select({ c: sql`COUNT(*)`.as("c") })
      .from(watchlist)
      .get().c;
    if (count === 0) {
      this.addWatchlist({ domain: "bilibili.com", label: "B站", color: "#fb7299" });
    }
  }

  /**
   * 监控列表：库里用户登记的条目 + `.ata` 包声明的站点。
   * 包声明的站点不落库——包在就在、包删就停，焦点只有包文件一处。
   * 同一个域名两边都有时**用户登记的赢**（用户自己写的规则优先，不被包悄悄盖掉）。
   */
  getWatchlist() {
    const rows = this.db.orm.select().from(watchlist).all();
    const known = new Set(rows.map((row) => row.domain));
    const managed: any[] = [];
    for (const pkg of this.packages() || []) {
      if (pkg.format !== "ata") continue;
      for (const domain of pkg.sites || []) {
        if (known.has(domain)) continue;
        known.add(domain);
        managed.push({
          domain,
          label: pkg.name || "",
          color: "#5b8dee",
          regexFilter: (pkg.gate && pkg.gate.regex) || "",
          regexTarget: (pkg.gate && pkg.gate.target) || "url",
          managedBy: pkg.file || pkg.name || "",
        });
      }
    }
    return [...rows, ...managed];
  }

  _insertEntry(entry) {
    this.db.write(
      this.db.orm.insert(watchlist).values({
        domain: entry.domain,
        label: entry.label || "",
        color: entry.color || "#5b8dee",
        regexFilter: entry.regexFilter || "",
        regexTarget: entry.regexTarget || "url",
      }),
    );
  }

  addWatchlist(entry) {
    if (this.getWatchlist().some((w) => w.domain === entry.domain)) return false;
    this._insertEntry(entry);
    this.emit("watchlistUpdated", { watchlist: this.getWatchlist() });
    return true;
  }

  removeWatchlist(domain) {
    const exists = this.db.orm
      .select({ domain: watchlist.domain })
      .from(watchlist)
      .where(eq(watchlist.domain, domain))
      .get();
    if (!exists) return false;
    this.db.write(this.db.orm.delete(watchlist).where(eq(watchlist.domain, domain)));
    this.emit("watchlistUpdated", { watchlist: this.getWatchlist() });
    return true;
  }

  updateWatchlist(entries) {
    this.db.write(this.db.orm.delete(watchlist));
    for (const entry of entries) this._insertEntry(entry);
    this.emit("watchlistUpdated", { watchlist: this.getWatchlist() });
  }

  /** Update one watchlist domain's regex rule. Returns the row, or null if unknown. */
  updateWatchlistRegex(domain, regexFilter, regexTarget) {
    const exists = this.db.orm
      .select({ domain: watchlist.domain })
      .from(watchlist)
      .where(eq(watchlist.domain, domain))
      .get();
    if (!exists) return null;
    this.db.write(
      this.db.orm
        .update(watchlist)
        .set({ regexFilter, regexTarget })
        .where(eq(watchlist.domain, domain)),
    );
    const updated = this.db.orm.select().from(watchlist).where(eq(watchlist.domain, domain)).get();
    this.emit("watchlistUpdated", { watchlist: this.getWatchlist() });
    return updated;
  }

  /**
   * 把一个站点筛选值（watchlist 标签，或未登记站点的原始 matchedRule）
   * 解析成 matchedRule 列表。“all”/空 返回 null 表示不筛选。
   * 按 label 取域名只是界面筛选，与镜像判定无关（后者由适配器声明）。
   * @param {string} value
   * @returns {string[]|null}
   */
  rulesFor(value) {
    if (!value || value === "all") return null;
    return getGroupDomains(value, this.getWatchlist(), value);
  }
}

export { SiteStore };
