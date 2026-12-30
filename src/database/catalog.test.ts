import { cpSync, writeFileSync, readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "vitest";
import { parseHTML } from "linkedom";
import linkStatus from "../injected/link-status.js";
import { openDatabase } from "./db.ts";
import { RecordStore } from "./record-store.ts";
import { collectListEntries, listFetchTargets } from "../modules/adapters/parser.ts";
import { parseAtaPackage } from "../modules/adapters/loader.ts";
import collect from "../injected/collect.js";
import { CatalogWorker } from "../modules/catalog/worker.ts";
import { mirrorPackage } from "../modules/catalog/hsck.ts";
import { saveMirrorProgress, verifyMirror } from "../modules/catalog/mirror.ts";
import { recognize, markCreditHints } from "../modules/metadata/recognition.ts";
import { rerank } from "../modules/agent/analysis-pipeline.ts";
import { parseListHtml } from "../modules/catalog/html.ts";
import { syncCatalog } from "../modules/catalog/sync.ts";
import { scanTargets } from "../modules/catalog/targets.ts";

const preferredHost = JSON.parse(readFileSync("docs/adapters/hsck.ata", "utf8")).openDomain;
const pkg = {
  ...parseAtaPackage(readFileSync("docs/adapters/hsck.ata", "utf8")),
  file: "hsck.ata",
};
const list = pkg.list[1];
const filter = { page: 1, category: "", search: "" };
const host = "111.1yck.cc";
function page(offset = 0) {
  const html = Array.from({ length: 40 }, (_, i) => {
    const href = "/v5/" + (offset + i + 1) + "-1-1.html";
    return `<div class="stui-vodlist__box"><a href="${href}" data-original="cover.jpg"><span class="pic-text">28:47</span></a><div class="stui-vodlist__detail"><h4 class="title"><a href="${href}">作品 ${offset + i + 1}</a></h4></div></div>`;
  }).join("");
  return collectListEntries(list, parseHTML(html).document, list.url);
}
test("1wck catalog and mirrored playback survive reopening without creating visits on sync", async () => {
  const dir = mkdtempSync(join(tmpdir(), "acuminata-catalog-"));
  const open = async () => {
    const db = new RecordStore(join(dir, "db.sqlite"), undefined, {
      adapters: [{ ...pkg, list: [list] }],
    });
    await db.init();
    return db;
  };
  let store = await open();
  try {
    expect(listFetchTargets([pkg], store.getWatchlist())).toHaveLength(12);
    const entries = page();
    expect(entries).toHaveLength(40);
    expect(entries[0]).toMatchObject({ title: "作品 1", duration: "28:47", cover: "cover.jpg" });
    const load = async () => ({
      entries: [...entries, entries[0], { url: "https://other.test/v5/1-1-1.html", title: "广告" }],
      hasNext: true,
    });
    expect(await syncCatalog(store, load)).toMatchObject({
      inserted: 40,
      updated: 0,
      remaining: 1,
    });
    expect(await syncCatalog(store, load)).toMatchObject({
      inserted: 0,
      updated: 0,
      unchanged: 40,
    });
    expect(store.getCatalogPage(filter).total).toBe(40);
    expect(store.getRecordsPage(1, 10, "all", "").total).toBe(0);
    expect((await syncCatalog(store, load, true)).failures).toHaveLength(1);
    const next = await syncCatalog(
      store,
      async (_, url) => {
        expect(url).toBe("https://111.1yck.cc/vodtype/2-2.html");
        return { entries: page(40), hasNext: false };
      },
      true,
    );
    expect(next).toMatchObject({ inserted: 40, remaining: 0 });
    expect(store.getCatalogPage({ ...filter, page: 2 }).rows).toHaveLength(30);
    const incoming = { domain: host, matchedRule: host, tabId: 1, title: "作品 1" };
    for (const url of [list.url, "https://111.1xck.cc/", "https://111.1xck.cc/vodsearch/test.html"])
      expect(store.recordVisit({ ...incoming, url }).action).toBe("drop");
    const old = "666.1wck.cc";
    const url = entries[0].url.replace(host, old);
    const visit = store.recordVisit({ ...incoming, url, domain: old, matchedRule: old });
    expect(visit.action).toBe("insert");
    store.setRecordRating(visit.record.id, 5);
    store.writeBrowserData("default", "playback", [{ url, ended: true }]);
    store.importCandidates({ domain: host, listName: "新分类", entries: [entries[0]] });
    // Push the rated category beyond the candidate panel's 200 most recent rows.
    store.importCandidates({
      domain: host,
      listName: "其他分类",
      entries: Array.from({ length: 220 }, (_, i) => ({
        title: "其他 " + i,
        url: "https://" + host + "/v5/" + (1000 + i) + "-1-1.html",
      })),
    });
    expect(store.getCandidates(200).every((row) => row.listName === "其他分类")).toBe(true);
    store.rankCandidates({});
    const recommendations = store.getRecommendations(50);
    expect(
      recommendations.some((r) => new URL(r.url).pathname === new URL(entries[0].url).pathname),
    ).toBe(false);
    expect(recommendations[0].reason).toContain("高分");
    store.clearCandidates();
    store.close();
    store = await open();
    const result = store.getCatalogPage({ ...filter, category: "新分类", search: "作品 1" });
    expect(result.total).toBe(1);
    expect(result.rows[0]).toMatchObject({ status: "已看完", rating: 5 });
    expect(result.rows[0].categories).toHaveLength(2);
    expect(store.getCandidates(200)).toEqual([]);
    store.setAdapterPackageEnabled(pkg.file, false);
    expect((await syncCatalog(store, load)).fetched).toBe(0);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("upgrade an existing candidate pool without losing data", async () => {
  const dir = mkdtempSync(join(tmpdir(), "acuminata-upgrade-"));
  const db = await openDatabase(":memory:");
  try {
    cpSync("drizzle", dir, { recursive: true });
    const file = join(dir, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(file, "utf8"));
    journal.entries = journal.entries.filter((entry) => entry.idx < 5);
    writeFileSync(file, JSON.stringify(journal));
    db.migrate(dir);
    db.run(
      "INSERT INTO candidates (id,url,title,listName,createdAt,updatedAt,domain,matchedRule,groupLabel) VALUES (?,?,?,?,1,2,'example.test','example.test','test')",
      ["old", "https://example.test/1", "旧作品", "旧分类"],
    );
    db.migrate();
    db.migrate();
    expect(db.scalar("SELECT category FROM catalog_lists")).toBe("旧分类");
    expect(db.scalar("SELECT title FROM catalog")).toBe("旧作品");
    expect(db.scalar("SELECT count(*) FROM candidates")).toBe(1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("credits and tags use explicit text, distinguish inferred terms and ignore SEO", () => {
  const { document } = parseHTML(
    '<html><head><meta property="video:tag" content="风景"><meta property="video:tag" content="自然"></head><body><a rel="author">甲</a></body></html>',
  );
  const fields = collect.collectPage([pkg], document).pageFields[pkg.file];
  expect(recognize("【推测】样片", fields)).toMatchObject({
    authors: ["甲"],
    tags: ["风景", "自然"],
    tagSource: "页面标签",
  });
  expect(recognize("【作者：甲、乙】样片 #夜景 #城市")).toMatchObject({
    authors: ["甲", "乙"],
    tags: ["夜景", "城市"],
  });
  expect(recognize("【系列】样片", { keywords: "站点,未知", actors: ["乙"] })).toMatchObject({
    authors: [],
    tags: ["系列"],
    tagSource: "标题推测",
  });
});
test("library choices survive refresh, deletion, history reparse, progress eviction and app restart", async () => {
  const dir = mkdtempSync(join(tmpdir(), "acuminata-library-"));
  const dbFile = join(dir, "library.db");
  let db = new RecordStore(dbFile, undefined, { adapters: [pkg] });
  await db.init();
  const url = "https://" + host + "/v5/101-1-1.html";
  const title = "【作者：甲】合集 #风景";
  const payload = { domain: host, matchedRule: host, listName: "摄影", entries: [{ url, title }] };
  try {
    db.importCandidates(payload);
    db.editCatalog(url, { authors: ["乙"], tags: ["夜景"], rating: 5, status: "未看" });
    expect(db.getRecordsPage(1, 10, "all", "").total).toBe(0);
    const visit = db.recordVisit({
      url,
      title,
      domain: host,
      matchedRule: host,
      tabId: 1,
      pageFields: { [pkg.file]: { authors: ["甲"], tags: ["自然"] } },
    });
    expect(visit.record.rating).toBe(5);
    db.writeBrowserData("default", "playback", [{ url, ended: true }]);
    db.importCandidates(payload);
    const get = () => db.getCatalogPage(filter).rows[0];
    expect(get()).toMatchObject({
      status: "未看",
      authors: ["乙"],
      tags: ["夜景"],
      rating: 5,
      manual: true,
    });
    expect(
      db.getCatalogPage({ ...filter, author: "乙", tag: "夜景", status: "未看", rating: 5 }).total,
    ).toBe(1);
    expect(db.getCatalogPage({ ...filter, author: "甲" }).total).toBe(0);
    expect(db.catalogInsights()).toMatchObject({
      total: 1,
      missingAuthors: 0,
      authors: [{ name: "乙", stars: 5 }],
    });
    expect(db.getCatalogPage({ ...filter, quality: "缺标签" }).total).toBe(0);
    expect(db.getCatalogPage({ ...filter, rating: -1 }).total).toBe(1);
    db.editCatalog(url, { authors: null, tags: null, status: "自动" });
    expect(get()).toMatchObject({
      status: "已看完",
      authors: ["甲"],
      tags: ["自然"],
      manual: false,
    });
    db.setRecordRating(visit.record.id, 4);
    db.writeBrowserData("default", "playback", []);
    db.reparseWorks();
    db.deleteRecords([visit.record.id]);
    db.close();
    db = new RecordStore(dbFile, undefined, { adapters: [pkg] });
    await db.init();
    expect(get()).toMatchObject({ status: "已看完", rating: 4 });
    db.writeBrowserData("default", "activeProfile", "second");
    expect(get()).toMatchObject({ status: "未看", rating: 4 });
    db.writeBrowserData("default", "activeProfile", "default");
    db.editCatalog(url, { rating: 0, status: "未看" });
    expect(
      db.getVisitStatusByPaths("666.1wck.cc", ["/v5/101-1-1.html"])["/v5/101-1-1.html"],
    ).toMatchObject({ label: "未看", rating: 0 });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("only accept complete model permutations", async () => {
  const rows = [
    { title: "A", score: 5, reason: "X" },
    { title: "B", score: 4, reason: "Y" },
  ];
  const model = (order) => ({
    callText: async () => JSON.stringify({ order }),
    extractJson: (s) => s,
  });
  expect(await rerank(model([1, 0]), rows)).toEqual([1, 0]);
  for (const invalid of [[1, 1], [0, 2], [0], ["1", 0]])
    expect(await rerank(model(invalid), rows)).toBeNull();
});

test("automatic scan resumes, honours pause, keeps its checkpoint and validates mirror declarations", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [{ ...pkg, list: [list] }] });
  await store.init();
  const worker = new CatalogWorker(store, async (_, url) => ({
    entries: page(url === list.url ? 0 : 40),
    hasNext: url === list.url,
  }));
  try {
    expect(worker.enabled).toBe(false);
    worker.set(true);
    await worker.tick();
    expect(worker.status().lists[0]).toMatchObject({ page: 1, next: 2 });
    worker.set(false);
    await worker.tick();
    expect(store.getCatalogPage(filter).total).toBe(40);
    worker.set(true);
    await worker.tick();
    expect(store.getCatalogPage(filter).total).toBe(80);
    expect(worker.status().lists[0]).toMatchObject({ page: 2, next: null });
    const raw = JSON.parse(readFileSync("docs/adapters/hsck.ata", "utf8"));
    const migrated = parseAtaPackage(JSON.stringify(mirrorPackage(raw, "new.mirror.test")));
    expect(migrated.sites[0]).toBe("666.1wck.cc");
    expect(migrated.openDomains["666.1wck.cc"]).toBe("new.mirror.test");
    expect(migrated.list[1].pageUrl).toBe("https://new.mirror.test/vodtype/2-{page}.html");
    expect(new RegExp(migrated.gate.regex).test("https://new.mirror.test/v5/1-1-1.html")).toBe(
      true,
    );
    expect(() => mirrorPackage(raw, "other.test/path")).toThrow();
  } finally {
    worker.stop();
    store.close();
  }
});
test("same suffix requires distinct titles and remains unconfirmed", () => {
  const items: any[] = [
    { title: "城市摄影集一-小林" },
    { title: "城市摄影集二-小林" },
    { title: "城市摄影集三-小陈" },
  ];
  markCreditHints(items);
  expect(recognize(items[0].title, items[0]).authorSource).toBe("尾部署名待确认");
  expect(items[2].creditHint).toBeUndefined();
});
test("ratings without visits steer local recommendations and hidden works stay out", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await store.init();
  try {
    const entries = page().slice(0, 5);
    store.importCandidates({ domain: host, matchedRule: host, listName: "摄影", entries });
    const change = (i, patch) => store.editCatalog(entries[i].url, patch);
    change(0, { rating: 5, status: "已看完", authors: ["张"], tags: ["自然"] });
    change(1, { authors: ["张"], tags: ["自然"] });
    change(2, { status: "观看中" });
    change(3, { rating: 1 });
    expect(store.rankCandidates()).toBe(2);
    const first = store.getRecommendations(10)[0];
    expect(first.url).toBe(entries[1].url.replace(host, preferredHost));
    expect(first.reason).toContain("张");
    store.rejectRecommendation(first.id);
    expect(store.rankCandidates()).toBe(1);
  } finally {
    store.close();
  }
});

test("inert list parser reads counts, requires actual pagination and skips aggregate targets", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await store.init();
  try {
    expect(scanTargets(store)).toHaveLength(8);
    const html = '<a href="/vodtype/2.html"><span class="count pull-right">81</span></a>';
    const next = list.pageUrl.replace("{page}", "2");
    expect(() => parseListHtml(html, list, list.url, next)).toThrow("分页不完整");
    expect(
      parseListHtml(html + '<a href="/vodtype/2-2.html">2</a>', list, list.url, next),
    ).toMatchObject({ hasNext: true, totalPages: 3, totalEntries: 81 });
  } finally {
    store.close();
  }
});

test("incremental scans retry failed pages and stop at three unchanged pages without losing the full scan", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [{ ...pkg, list: [list] }] });
  await store.init();
  let fail = false,
    changed = false;
  const worker = new CatalogWorker(store, async (_, url) => {
    const n = url === list.url ? 1 : Number(url.split("-").pop().split(".")[0]);
    if (fail) throw new Error("列表暂时不可用");
    const entries = page((n - 1) * 40);
    if (changed && n === 1) entries[0].title = "更新测试标题";
    return { entries, hasNext: true, totalPages: 100, totalEntries: 4000 };
  });
  try {
    worker.set(true);
    for (let i = 0; i < 7; i++) await worker.tick();
    const url = page()[0].url;
    store.editCatalog(url, { rating: 5, status: "已看完", authors: ["手工作者"] });
    worker.request("check");
    changed = true;
    await worker.tick();
    expect(worker.status().lists[0]).toMatchObject({
      page: 7,
      next: 8,
      delta: 2,
      changed: 1,
      added: 280,
    });
    fail = true;
    await worker.tick();
    expect(worker.status().lists[0]).toMatchObject({ tries: 1, delta: 2 });
    fail = false;
    worker.request("retry");
    for (let i = 0; i < 3; i++) await worker.tick();
    expect(worker.status().lists[0]).toMatchObject({
      page: 7,
      next: 8,
      delta: 0,
      unchanged: 159,
      tries: 0,
    });
    await worker.tick();
    expect(worker.status().lists[0].page).toBe(8);
    for (const search of ["更新测试", "手工作者"]) {
      expect(store.getCatalogPage({ ...filter, search }).rows[0]).toMatchObject({
        url,
        rating: 5,
        status: "已看完",
      });
    }
    store.editCatalog(url, { authors: ["新的作者"] });
    expect(store.getCatalogPage({ ...filter, search: "手工作者" }).total).toBe(0);
    expect(await store.rankInBackground()).toBe(50);
    const ranked = () => store.getRecommendations(50).map((r) => r.url);
    const batch = ranked();
    store.rankCandidates();
    expect(ranked()).toEqual(batch);
  } finally {
    worker.stop();
    store.close();
  }
});

test("a failed progress commit rolls back the entire page", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await store.init();
  try {
    const { target } = scanTargets(store)[0];
    expect(() =>
      store.mergeCatalogPage({ ...target, entries: page() }, () => {
        throw new Error("checkpoint");
      }),
    ).toThrow("checkpoint");
    expect(store.catalogSize()).toBe(0);
    expect(store.getCandidates()).toEqual([]);
  } finally {
    store.close();
  }
});

test("a requested delta stops at the full scan frontier even if every page changed", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [{ ...pkg, list: [list] }] });
  await store.init();
  let offset = 0;
  const worker = new CatalogWorker(store, async () => ({
    entries: page((offset += 40)),
    hasNext: true,
  }));
  try {
    worker.set(true);
    await worker.tick();
    worker.request("check");
    await worker.tick();
    expect(worker.status().lists[0]).toMatchObject({ page: 1, next: 2, delta: 0 });
    await worker.tick();
    expect(worker.status().lists[0]).toMatchObject({ page: 2, next: 3, delta: 0 });
  } finally {
    worker.stop();
    store.close();
  }
});

test("mirror verification can recover from an unrelated homepage but requires two distinct exact titles", async () => {
  const db = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await db.init();
  try {
    const old = "444.1xck.cc";
    const previous = mirrorPackage(pkg, old);
    const urls = [1, 2].map((i) => "https://" + old + "/v5/" + i + "-1-1.html");
    db.importCandidates({
      domain: old,
      listName: "旧分类",
      entries: urls.map((url, i) => ({ url, title: "旧作品" + i })),
    });
    db.editCatalog(urls[0], { rating: 5, status: "已看完" });
    const load = async () => ({
      entries: [{ url: "https://" + host + "/v5/123-1-1.html", title: "新片" }],
    });
    const mirroredEntries = urls.map((url, i) => ({
      url: url.replace(old, host),
      title: "旧作品" + i,
    }));
    expect(
      db.mergeCatalogPage({ domain: host, listName: "旧分类", entries: mirroredEntries }, () => {}),
    ).toEqual({ inserted: 0, updated: 0, unchanged: 2 });
    const publicMatches = await verifyMirror(
      db,
      previous,
      pkg,
      async (list) => ({
        entries:
          list.url === pkg.list[4].url
            ? urls.map((url, i) => ({ url: url.replace(old, host), title: "旧作品" + i }))
            : [],
      }),
      async () => {
        throw new Error("no detail fetch expected");
      },
    );
    expect(publicMatches.size).toBe(2);
    const matches = await verifyMirror(db, previous, pkg, load, async (url) => {
      expect(new URL(url).hostname).toBe(host);
      return url.includes("/1-") ? "旧作品0" : "旧作品1";
    });
    expect(matches.size).toBe(2);
    await expect(verifyMirror(db, previous, pkg, load, async () => "旧作品0")).rejects.toThrow(
      "需至少 2 部",
    );
    await expect(
      verifyMirror(
        db,
        previous,
        pkg,
        async () => ({ entries: [] }),
        async () => "旧作品0",
      ),
    ).rejects.toThrow("列表");
    const key = (p) => JSON.stringify(["catalog", "1wck.ata", p.list[4].url]);
    db.writeBrowserData("default", key(previous), { next: 4, page: 3, error: "跳转", tries: 2 });
    saveMirrorProgress(db, previous, pkg, host, matches.size);
    expect(db.readBrowserData("default", key(pkg), null)).toMatchObject({
      next: 4,
      page: 3,
      error: "",
      tries: 0,
    });
    expect(db.getCatalogPage({ ...filter, rating: 5 }).rows[0]).toMatchObject({
      status: "已看完",
      openUrl: urls[0].replace(old, preferredHost),
    });
    expect(db.getRecordsPage(1, 10, "all", "").total).toBe(0);
  } finally {
    db.close();
  }
});

test("one category limits automatic, manual and incremental requests and survives restart", async () => {
  const db = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await db.init();
  const calls: string[] = [];
  const load = async (_, url) => {
    const path = new URL(url).pathname;
    calls.push(path);
    const [, cat, n] = path.match(/vodtype\/(\d+)(?:-(\d+))?/) || [];
    return { entries: page(Number(cat) * 1000 + (Number(n || 1) - 1) * 40), hasNext: true };
  };
  let worker = new CatalogWorker(db, load);
  try {
    expect(worker.status().choices).toHaveLength(8);
    expect(() => worker.setScope("/vodtype/1.html")).toThrow("不可用");
    const first = "/vodtype/15.html",
      second = "/vodtype/22.html";
    worker.setScope(first);
    expect(worker.enabled).toBe(false);
    await worker.manual(false);
    await worker.manual(true);
    expect(calls).toEqual([first, "/vodtype/15-2.html"]);
    worker.stop();
    worker = new CatalogWorker(db, load);
    expect(worker.status().scope).toBe(first);
    worker.set(true);
    await worker.tick();
    expect(calls.at(-1)).toBe("/vodtype/15-3.html");
    worker.setScope(second);
    await worker.tick();
    worker.request("check");
    await worker.tick();
    expect(calls.slice(-2)).toEqual([second, second]);
    expect(worker.status().lists).toHaveLength(1);
    worker.setScope("all");
    const all = worker.status().lists;
    expect(all).toHaveLength(8);
    expect(all.find((l) => l.path === first)?.page).toBe(3);
    expect(all.find((l) => l.path === second)?.page).toBe(1);
    expect(all.filter((l) => !l.page)).toHaveLength(6);
  } finally {
    worker.stop();
    db.close();
  }
});
test("switching scope discards in-flight pages, and missing categories never trigger a global scan", async () => {
  const db = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await db.init();
  let calls = 0;
  const worker = new CatalogWorker(db, async () => {
    calls++;
    worker.setScope("/vodtype/15.html");
    return { entries: page(), hasNext: true };
  });
  try {
    worker.set(true);
    await worker.tick();
    expect(db.catalogSize()).toBe(0);
    expect(calls).toBe(1);
    db.setAdapterPackageEnabled(pkg.file, false);
    await worker.tick();
    await expect(worker.manual(false)).rejects.toThrow("不可用");
    expect(calls).toBe(1);
  } finally {
    worker.stop();
    db.close();
  }
});

test("clean tags combine aliases and title hints without overwriting raw or manual tags", async () => {
  const db = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await db.init();
  const url = "https://" + host + "/v5/917-1-1.html";
  const second = "https://" + host + "/v5/918-1-1.html";
  try {
    const add = (u, title, category, tags) =>
      db.importCandidates({ domain: host, listName: category, entries: [{ url: u, title, tags }] });
    add(url, "酒店摄影", "甲", ["COSPLAY", "角色扮演", "平台·test"]);
    add(second, "主播日常", "乙", []);
    const clean = (facets: any[] = [], category = "") =>
      db.getCatalogPage({ ...filter, category, clean: true, facets });
    const hotel = { group: "场景", label: "酒店" };
    const role = { group: "形式", label: "角色扮演" };
    expect(clean([hotel, role], "甲").total).toBe(1);
    db.importCandidates({
      domain: host,
      listName: "乙",
      entries: [{ url: second, title: "主播日常", duration: "1:03:00" }],
    });
    expect(clean([{ group: "时长", label: "60 分钟及以上" }]).total).toBe(1);
    expect(clean([{ group: "时长", label: "时长未知" }]).total).toBe(1);
    expect(clean([hotel], "乙").total).toBe(0);
    expect(clean().labels).toContainEqual({ ...role, total: 1 });
    expect(clean([{ group: "来源", label: "平台·test" }]).total).toBe(1);
    expect(clean([{ group: "状态", label: "新增覆盖" }]).total).toBe(1);
    expect(clean([hotel]).rows[0].tags).toContain("COSPLAY");
    db.editCatalog(url, { tags: ["手工"], rating: 5, status: "已看完" });
    expect(clean([hotel]).total).toBe(0);
    expect(clean([{ group: "其他", label: "手工" }]).rows[0]).toMatchObject({
      rating: 5,
      status: "已看完",
    });
    db.editCatalog(url, { tags: [] });
    expect(clean([hotel]).total).toBe(0);
    db.editCatalog(url, { tags: null });
    expect(clean([hotel]).total).toBe(1);
    add("https://" + host + "/v5/919-1-1.html", "酒店", "乙", []);
    expect(clean([hotel]).total).toBe(2);
  } finally {
    db.close();
  }
});

test("preferred host is independent from sync, status follows the group and normalized path", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await store.init();
  try {
    const path = "/v5/774-1-1.html";
    const url = (domain) => "https://" + domain + path;
    const old = "444.1yck.cc",
      target = preferredHost,
      second = "111.1vck.cc";
    const visit = (domain, tabId) =>
      store.recordVisit({
        url: url(domain) + "?ref=" + tabId + "#top",
        domain,
        matchedRule: domain,
        title: "镜像测试",
        timestamp: tabId * 100000,
        tabId,
      });
    const status = (domain) => store.getVisitStatusByPaths(domain, [path])[path];
    store.importCandidates({
      domain: old,
      listName: "同步",
      entries: [{ title: "镜像测试", url: url(old) }],
    });
    const first = visit(target, 1);
    expect(first.action).toBe("insert");
    store.setRecordRating(first.record.id, 4);
    expect(status(old)).toMatchObject({ watched: true, rating: 4 });
    expect(status(second)).toMatchObject({ watched: true, rating: 4 });
    expect(visit(host, 2).record.id).toBe(first.record.id);
    expect(store.resolveOpenUrl(url(old) + "?a#b")).toBe(url(target) + "?a#b");
    expect(store.resolveOpenUrl("https://test.example/?u=" + old)).toBe(
      "https://test.example/?u=" + old,
    );
    store.writeBrowserData("default", "playback", [{ url: url(old), ended: true }]);
    expect(status(target).label).toBe("已看完");
    store.editCatalog(url(target), { status: "未看", rating: 5 });
    expect(status(host)).toMatchObject({ label: "未看", watched: false, rating: 5 });
    expect(store.getCatalogPage(filter).rows[0]).toMatchObject({
      url: url(old),
      openUrl: url(target),
      rating: 5,
      status: "未看",
    });
    store.editCatalog(url(old), { status: "自动" });
    expect(status(target).label).toBe("已看完");
    const hs = visit("111.1tck.cc", 3);
    expect(hs.action).toBe("update");
    store.setRecordRating(hs.record.id, 3);
    expect(status(second)).toMatchObject({ watched: true, rating: 3 });
    expect(store.resolveOpenUrl(url("111.1tck.cc"))).toBe(url(target));
    expect(status(host).rating).toBe(3);
    expect(store.getRecordsPage(1, 10, "all", "").total).toBe(1);
  } finally {
    store.close();
  }
});
test("preferred hosts cannot leave the declared mirror group", () => {
  const raw = JSON.parse(readFileSync("docs/adapters/hsck.ata", "utf8"));
  expect(raw.mirrors).toBeUndefined();
  expect(pkg.mirrors).toEqual([raw.sites]);
  expect(() => parseAtaPackage(JSON.stringify({ ...raw, openDomain: "outside.example" }))).toThrow(
    "openDomain",
  );
  delete raw.openDomain;
  expect(parseAtaPackage(JSON.stringify(raw)).mirrors).toBeUndefined();
  raw.mirrors = [[...raw.sites]];
  raw.openDomains = { [raw.sites[0]]: raw.sites[1] };
  expect(parseAtaPackage(JSON.stringify(raw)).openDomains).toEqual(raw.openDomains);
  raw.sites.push("outside.example");
  raw.openDomains[raw.sites[0]] = "outside.example";
  expect(() => parseAtaPackage(JSON.stringify(raw))).toThrow("openDomains");
});
test("injected badges accept absolute links only on same-group mirrors", () => {
  const { window, document } = parseHTML(
    '<html><body><a href="https://111.1xck.cc/v5/323-1-1.html">A</a><a href="https://unrelated.example/v5/323-1-1.html">B</a></body></html>',
  );
  const location = new URL("https://111.1zck.cc/");
  const inject = (fn) =>
    new Function(
      "window",
      "document",
      "location",
      "MutationObserver",
      "return (" + fn.toString() + ")",
    )(window, document, location, window.MutationObserver);
  const mirrors = pkg.mirrors[0];
  const selector = pkg.capabilities.find((c) => c.id === "linkStatus").options.selector;
  const links = inject(linkStatus.collectLinkPaths)(selector, mirrors);
  expect(links).toHaveLength(1);
  expect(links[0].href).toContain("111.1xck.cc");
  inject(linkStatus.paintLinkStatus)(
    { [links[0].path]: { label: "已看完", rating: 5 } },
    { selector, mirrors },
  );
  expect(document.querySelectorAll("[data-acuminata-status]")).toHaveLength(1);
  expect(document.querySelector("a")?.nextElementSibling?.textContent).toBe("已看完 ★5");
  (window as Window & typeof globalThis & { acuminataLinkStatusCleanup(): void }).acuminataLinkStatusCleanup();
});

test("HSCK merge restores legacy visits once and preserves manual unread and ratings", async () => {
  const dir = mkdtempSync(join(tmpdir(), "hsck-merge-"));
  const file = join(dir, "test.sqlite");
  const old = "111.1vck.cc";
  const path = "/v5/981-1-1.html";
  const url = "https://" + host + path;
  const before = { ...pkg, sites: [host, "666.1wck.cc"], mirrors: [["666.1wck.cc", host]] };
  let db = new RecordStore(file, undefined, { adapters: [before] });
  try {
    await db.init();
    db.importCandidates({
      domain: host,
      listName: "旧分类",
      entries: [{ url, title: "历史作品" }],
    });
    db.editCatalog(url, { status: "未看" });
    const visit = db.recordVisit({
      url: "https://" + old + path,
      domain: old,
      matchedRule: old,
      title: "历史作品",
      timestamp: 12345,
      tabId: 1,
    });
    db.setRecordRating(visit.record.id, 4);
    db.close();
    db = new RecordStore(file, undefined, { adapters: [pkg] });
    await db.init();
    expect(db.getVisitStatusByPaths(old, [path])[path]).toMatchObject({
      watched: false,
      rating: 4,
    });
    db.editCatalog(url, { status: "自动", rating: 2 });
    expect(db.getVisitStatusByPaths(host, [path])[path]).toMatchObject({
      watched: true,
      rating: 2,
    });
    db.close();
    db = new RecordStore(file, undefined, { adapters: [pkg] });
    await db.init();
    expect(db.getVisitStatusByPaths(old, [path])[path]).toMatchObject({ watched: true, rating: 2 });
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a model order is discarded when a candidate is rated during reranking", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await store.init();
  try {
    const entries = page().slice(0, 3);
    store.importCandidates({ domain: host, matchedRule: host, listName: "摄影", entries });
    store.editCatalog(entries[0].url, { rating: 5, status: "已看完" });
    let calls = 0;
    const result = await store.rankWithAgent({
      callText: async () => {
        calls++;
        store.editCatalog(entries[1].url, { rating: 1 });
        return JSON.stringify({ order: [1, 0] });
      },
      extractJson: (text) => text,
    });
    expect(calls).toBe(1);
    expect(result).toEqual({ model: false, count: 1 });
    expect(store.getRecommendations(10)[0].url).toBe(entries[2].url.replace(host, preferredHost));
  } finally {
    store.close();
  }
});
