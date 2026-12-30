// Recommendations domain: candidate works proposed to the user, with their reason
// and status. Accepting one lands a pinned visit, so this module asks visits to
// write it rather than touching `records` itself.
// Testable with only the `recommendations` table plus a visits collaborator:
// `RecommendationStore.schema(db)`.

import { uuid, now } from "./ids.ts";
import { eq, desc } from "drizzle-orm";
import { recommendations } from "./schema.ts";

class RecommendationStore {
  db: any;
  emit: any;
  visits: any;

  constructor(db: any, { emit, visits }: any = {}) {
    this.db = db;
    this.emit = emit || (() => {});
    this.visits = visits;
  }
  getRecommendations(limit = 200) {
    return this.db.orm
      .select()
      .from(recommendations)
      .orderBy(desc(recommendations.createdAt), desc(recommendations.score))
      .limit(limit)
      .all();
  }

  /**
   * 用新排出来的一批替掉**尚未裁决**的推荐：排序可以重跑，重跑不该堆出重复条目。
   * 已裁决的（接受 / 拒绝）保留——那是用户的历史，不是可重算的结论。
   * @param {Array<{url:string,title:string,domain:string,groupLabel:string,reason:string,score?:number}>} rows
   * @returns {number} 写入条数
   */
  replacePending(rows) {
    this.db.write(this.db.orm.delete(recommendations).where(eq(recommendations.status, 0)));
    const ts = now();
    for (const r of rows || []) {
      this.db.write(
        this.db.orm.insert(recommendations).values({
          id: uuid(),
          url: r.url,
          title: r.title || "",
          domain: r.domain || "",
          groupLabel: r.groupLabel || "",
          reason: r.reason || "",
          score: r.score || 0,
          status: 0,
          createdAt: ts,
        }),
      );
    }
    this.emit("recommendationsUpdated", { count: (rows || []).length });
    return (rows || []).length;
  }

  /**
   * 带状态筛选的读取（agent 工具用）。status 为 undefined 表示不限。
   * 同一批排出来的名次靠 score：它们共享一个 createdAt，只有 score 分得出先后。
   */
  list(status, limit) {
    return this.db.orm
      .select()
      .from(recommendations)
      .where(status !== undefined ? eq(recommendations.status, status) : undefined)
      .orderBy(desc(recommendations.createdAt), desc(recommendations.score))
      .limit(limit)
      .all();
  }

  rejectRecommendation(id) {
    const rec =
      this.db.orm.select().from(recommendations).where(eq(recommendations.id, id)).get() || null;
    if (!rec || rec.status !== 0) return null;
    this.db.write(
      this.db.orm.update(recommendations).set({ status: -1 }).where(eq(recommendations.id, id)),
    );
    this.emit("recommendationsUpdated", { id, status: -1 });
    return rec;
  }

  acceptRecommendation(id) {
    const rec =
      this.db.orm.select().from(recommendations).where(eq(recommendations.id, id)).get() || null;
    if (!rec || rec.status !== 0) return null;
    this.db.write(
      this.db.orm.update(recommendations).set({ status: 1 }).where(eq(recommendations.id, id)),
    );
    const nowTs = now();
    const visit = this.visits.insertPinnedVisit({
      id: uuid(),
      url: rec.url,
      title: rec.title,
      domain: rec.domain,
      matchedRule: rec.groupLabel,
      tabId: 0,
      timestamp: nowTs,
    });
    this.emit("recommendationsUpdated", { id, status: 1 });
    return visit;
  }

  clearRecommendations() {
    this.db.write(this.db.orm.delete(recommendations));
    this.emit("recommendationsUpdated", { count: 0 });
    return true;
  }
}

export { RecommendationStore };
