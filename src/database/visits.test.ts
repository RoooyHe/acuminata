// Visits domain: records CRUD/reads plus the one write path (recordVisit). It
// collaborates with sites (watchlist/rules) and works (attribution), and reads
// the enabled flag from settings. No RecordStore needed.
import assert from "assert";
import { test } from "vitest";
import { openDatabase } from "./db.ts";
import { SettingsStore } from "./settings.ts";
import { SiteStore } from "./sites.ts";
import { WorkStore } from "./works.ts";
import { VisitStore } from "./visits.ts";
import { loadAdapters } from "../modules/adapters/loader.ts";

async function run() {
  const db = await openDatabase(":memory:");
  db.migrate();

  const events: any[] = [];
  const emit = (type, payload) => events.push({ type, ...payload });
  const settings = new SettingsStore(db, emit);
  const sites = new SiteStore(db, emit);
  const works = new WorkStore(db, { emit, sites });
  const visits = new VisitStore(db, { emit, sites, works, settings });

  sites.addWatchlist({
    domain: "example.com",
    label: "某站",
    color: "#fff",
    regexFilter: "/video/(?<code>[0-9]+)",
    regexTarget: "url",
  });

  const day1 = new Date(2026, 4, 1, 10).getTime();
  const day2 = new Date(2026, 4, 2, 10).getTime();
  const visit = (over: { id?: string; url?: string; timestamp?: number; tabId?: number } = {}) =>
    visits.recordVisit({
      id: `v-${over.id || "1"}`,
      url: "https://example.com/video/123",
      title: "某剧 第1集",
      domain: "example.com",
      matchedRule: "example.com",
      tabId: 1,
      timestamp: day1,
      ...over,
    });

  const dropped = visit({ id: "list", url: "https://example.com/article/9" });
  assert.strictEqual(dropped.action, "drop", "闸门不认的页面被丢弃");
  assert.strictEqual(visits.getRecordsPage(1, 10, "all").total, 0, "丢弃的页面没有落库");

  const first = visit();
  assert.strictEqual(first.action, "insert", "作品页落库一条访问");
  assert.ok(first.work && first.record.workId === first.work.id, "归入一部作品");
  assert.ok(
    first.keys.some((k) => k.kind === "code"),
    "抠出内容编号身份键",
  );
  assert.strictEqual(events.filter((e) => e.type === "recordAdded").length, 1, "一次访问一条广播");

  const repeat = visit({ id: "repeat", timestamp: day1 + 5000 });
  assert.strictEqual(repeat.action, "ignore", "60s 内同标签页重报是同一访问");
  assert.strictEqual(visits.getRecordsPage(1, 10, "all").total, 1, "没有多出记录");

  const sameDay = visit({ id: "tab3", tabId: 3, timestamp: day1 + 3600e3 });
  assert.strictEqual(sameDay.action, "update", "同组同路径的另一标签页是更新");
  assert.strictEqual(visits.getRecordsPage(1, 10, "all").total, 1, "访问仍只有一条");
  assert.strictEqual(sameDay.record.pinned, 1, "回访自动钉住");
  assert.strictEqual(sameDay.work.score, 1, "同一天作品不加分");

  const nextDay = visit({ id: "tab3", tabId: 3, timestamp: day2 });
  assert.strictEqual(nextDay.record.score, 2, "隔天访问层 +1");
  assert.strictEqual(nextDay.work.score, 2, "隔天作品层 +1");

  // 记录读取与统计
  const rec = visits.insertRecord({
    id: "plain-1",
    url: "https://example.com/video/9",
    title: "普通记录",
    domain: "example.com",
    matchedRule: "example.com",
    tabId: 9,
    timestamp: day1,
  });
  assert.strictEqual(visits.getRecordById("plain-1").id, "plain-1", "按 id 读回");
  assert.strictEqual(visits.getRecordsPage(1, 10, "example.com").total, 2, "按站点筛选");
  assert.deepStrictEqual(
    visits.getRecordsPage(1, 10, "all"),
    visits.getRecordsPage(1, 10, "all", ""),
    "空搜索不改变原有三参数调用",
  );
  assert.deepStrictEqual(
    visits.getRecordsPage(1, 10, "all", "普通").records.map((r) => r.id),
    ["plain-1"],
    "全局分页按标题搜索",
  );
  assert.deepStrictEqual(
    visits.getRecordsPage(1, 10, "all", "video/123").records.map((r) => r.id),
    ["v-1"],
    "全局分页按 URL 搜索",
  );
  assert.strictEqual(visits.getRecordsPage(1, 10, "all", "example.com").total, 2, "按站点规则搜索");
  assert.strictEqual(
    visits.getRecordsPage(1, 10, "example.com", "普通").total,
    1,
    "搜索与站点筛选同时生效",
  );
  assert.strictEqual(
    visits.getRecordsPage(1, 10, "example.com", "没有这条").total,
    0,
    "搜索与站点筛选不会互相覆盖",
  );
  assert.strictEqual(
    visits.getRecordsPage(1, 10, "all", "' OR 1=1 --").total,
    0,
    "搜索值作为 SQL 参数传入",
  );
  visits.updateRecordScore("plain-1", 0); // 搜索按 score >= 0 过滤，先给个分
  assert.strictEqual(visits.searchRecords("普通", 10).length, 1, "按标题搜索");
  visits.toggleRecordPin("plain-1", true, 5);
  assert.deepStrictEqual(
    [visits.getRecordById("plain-1").pinned, visits.getRecordById("plain-1").score],
    [1, 5],
    "钉住并记分",
  );
  visits.updateRecordScore("plain-1", 9);
  assert.strictEqual(visits.getRecordById("plain-1").score, 9, "改分");
  assert.strictEqual(
    visits.getRecordsPage(1, 10, "pinned", "普通").total,
    1,
    "搜索与钉住筛选同时生效",
  );
  assert.deepStrictEqual(
    visits.getRecordsPage(1, 10, "pinned", "某剧").records.map((r) => r.id),
    ["v-1"],
    "钉住筛选保留匹配的已钉住访问",
  );
  // 评分：用户打的星记在访问记录上，不动作品分。
  assert.strictEqual(visits.getRecordById("v-1").rating, 0, "没评分的访问评分是 0");
  visits.setRecordRating("plain-1", 4);
  assert.strictEqual(visits.getRecordById("plain-1").rating, 4, "评分落在访问记录上");
  assert.strictEqual(visits.getRecordsPage(1, 10, "rated").total, 1, "按已评分筛选");
  visits.setRecordRating("plain-1", 9);
  assert.strictEqual(visits.getRecordById("plain-1").rating, 5, "评分封顶五颗星");
  visits.setRecordRating("plain-1", 0);
  assert.strictEqual(visits.getRecordsPage(1, 10, "rated").total, 0, "清掉评分后不再算已评分");
  // 链接状态：同组同路径 → 看没看过、几颗星。
  visits.setRecordRating("plain-1", 3);
  const linkStatus = visits.getVisitStatusByPaths("example.com", [
    "/video/9",
    "/video/123",
    "/video/没有这条",
  ]);
  assert.deepStrictEqual(
    linkStatus["/video/9"],
    { watched: true, rating: 3 },
    "访问过的路径是已看，带评分",
  );
  assert.deepStrictEqual(
    linkStatus["/video/123"],
    { watched: true, rating: 0 },
    "访问过但没打分的也算已看",
  );
  assert.deepStrictEqual(
    linkStatus["/video/没有这条"],
    { watched: false, rating: 0 },
    "没访问过的路径是未看",
  );
  assert.strictEqual(visits.getStats().total, 2, "概览统计总数");
  assert.strictEqual(visits.getStats().enabled, true, "统计带 enabled（来自 settings）");
  assert.strictEqual(visits.getUnattributedCount(), 1, "未归属计数");
  assert.deepStrictEqual(
    visits.getSiteAffinity(),
    [{ site: "example.com", visits: 2 }],
    "来源亲和度按站点计数（排序的画像输入）",
  );

  const deleted = visits.deleteRecords(["plain-1"]);
  assert.ok(deleted);
  assert.strictEqual(deleted.deletedCount, 1, "删除返回条数与内容");
  assert.strictEqual(visits.getRecordById("plain-1"), null, "删除后读不到");
  visits.clearRecords();
  assert.strictEqual(visits.getRecordsPage(1, 10, "all").total, 0, "清空全部访问");
  assert.strictEqual(db.scalar("SELECT COUNT(*) as c FROM works"), 0, "清空后不留孤儿作品");

  console.log("visits store tests passed");
}

test("visits store", run);

test("镜像组共享旧访问、评分及同路径去重", async () => {
  const db = await openDatabase(":memory:");
  try {
    db.migrate();
    const emit = () => {};
    const settings = new SettingsStore(db, emit);
    const sites = new SiteStore(db, emit);
    const works = new WorkStore(db, { emit, sites });
    const adapters = loadAdapters();
    const visits = new VisitStore(db, { emit, sites, works, settings, adapters });
    visits.insertRecord({
      id: "old-mirror",
      url: "https://111.1vck.cc/v5/42",
      domain: "111.1vck.cc",
      matchedRule: "111.1vck.cc",
      site: "111.1vck.cc",
      timestamp: 1,
      tabId: 1,
    });
    visits.setRecordRating("old-mirror", 4);
    visits.insertRecord({
      id: "unrelated",
      url: "https://unrelated.example/v5/43",
      domain: "unrelated.example",
      matchedRule: "unrelated.example",
      site: "unrelated.example",
      timestamp: 2,
      tabId: 1,
    });
    for (const domain of ["111.9997hsck.cc", "111.1vck.cc"]) {
      assert.deepStrictEqual(visits.getVisitStatusByPaths(domain, ["/v5/42", "/v5/43"]), {
        "/v5/42": { watched: true, rating: 4 },
        "/v5/43": { watched: false, rating: 0 },
      });
    }

    const revisit = visits.recordVisit({
      url: "https://111.9997hsck.cc/v5/42",
      domain: "111.9997hsck.cc",
      matchedRule: "111.9997hsck.cc",
      tabId: 2,
      timestamp: 120000,
    });
    assert.strictEqual(revisit.action, "update");
    assert.strictEqual(revisit.record?.id, "old-mirror");
    assert.strictEqual(revisit.record?.rating, 4);
  } finally {
    db.close();
  }
});
