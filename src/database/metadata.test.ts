import { TagCleaner } from "../modules/metadata/tags/worker.ts";
import { test, expect } from "vitest";
import { readFileSync } from "node:fs";
import { RecordStore } from "./record-store.ts";
import { parseAtaPackage } from "../modules/adapters/loader.ts";
import { MetadataWorker } from "../modules/metadata/worker.ts";
import { verifiedSuggestion, siteHints } from "../modules/metadata/evidence.ts";
import { createAIProviders } from "../modules/agent/providers.ts";
import { inferMetadata } from "../modules/agent/analysis-pipeline.ts";

const pkg = {
  ...parseAtaPackage(readFileSync("docs/adapters/hsck.ata", "utf8")),
  file: "1wck.ata",
};
const domain = "111.1xck.cc";
const url = (n: number) => "https://" + domain + "/v5/" + n + "-1-1.html";
const filter = { category: "", search: "", page: 1 };
async function open() {
  const db = new RecordStore(":memory:", undefined, { adapters: [pkg] });
  await db.init();
  return db;
}
function add(db, n, title, listName = "国产系列") {
  db.importCandidates({ domain, listName, entries: [{ url: url(n), title }] });
}
test("labels, codes, accounts and actor-like titles remain separate", () => {
  expect(siteHints("STUDIO2026-01-18-摄影")).toMatchObject({
    tags: ["厂牌·STUDIO", "摄影"],
    author: "",
  });
  expect(siteHints("新版破解ABC-123 片名 某人")).toMatchObject({
    tags: ["编号系列·ABC"],
    author: "",
  });
  expect(siteHints("myfans频道-camera_12-キャンプ")).toMatchObject({
    author: "camera_12",
    tags: ["平台·myfans", "露营"],
  });
  expect(siteHints("pding-cam888-1212-片名").author).toBe("cam888");
  expect(
    verifiedSuggestion("旅途摄影 某人", {
      author: "某人",
      tags: ["摄影", "幻觉", "旅途摄影 某人"],
    }),
  ).toEqual({ author: "", tags: ["摄影"] });
});
test("cross-page duplicates cannot supply their own evidence; corrections survive future syncs", async () => {
  const db = await open();
  try {
    add(db, 1, "城市的晨光-小河");
    add(db, 1, "城市的晨光-小河");
    add(db, 2, "城市的晨光-小河");
    expect(db.catalogInsights().review).toBe(0);
    add(db, 3, "清晨的摄影-小河");
    expect(db.getCatalogPage({ ...filter, quality: "待确认作者" }).total).toBeGreaterThanOrEqual(2);
    expect(db.catalogInsights().authors).toEqual([]);
    const row = db.getCatalogPage({ ...filter, search: "清晨" }).rows[0];
    expect(row).toMatchObject({ tags: ["摄影"], tagSource: "标题推测", authors: ["小河"] });
    db.editCatalog(url(3), { authors: ["自定义"], tags: [] });
    add(db, 3, "清晨的摄影-小河");
    expect(db.getCatalogPage({ ...filter, search: "清晨" }).rows[0]).toMatchObject({
      tags: [],
      authors: ["自定义"],
    });
    add(db, 4, "ABCD-123 测试");
    expect(db.getCatalogPage({ ...filter, quality: "仅来源标签" }).total).toBe(1);
  } finally {
    db.close();
  }
});
test("existing catalog is backfilled locally and only configured model sees a bounded batch", async () => {
  const db = await open();
  const requests: any[] = [];
  const providers = createAIProviders(
    () => db.getAIConfig(),
    async (target, options) => {
      const body = JSON.parse(options.body);
      requests.push({ target, body });
      const items = JSON.parse(body.prompt.split("\n").at(-1)).map(({ id }) => ({
        id,
        author: "小河",
        tags: ["雪山", "不存在"],
      }));
      return { status: 200, data: JSON.stringify({ response: JSON.stringify({ items }) }) };
    },
  );
  const worker = new MetadataWorker(db, providers);
  try {
    db.setAdapterPackageEnabled(pkg.file, false);
    for (let i = 1; i <= 10; i++) add(db, i, "myfans频道-crew_" + i + "-雪山之旅");
    db.setAdapterPackageEnabled(pkg.file, true);
    expect(db.indexMetadata()).toBe(10);
    expect(db.indexMetadata()).toBe(0);
    expect(db.catalogInsights().review).toBe(10);
    expect(requests).toHaveLength(0);
    db.setAIConfig({
      endpoint: "http://127.0.0.1:19500",
      model: "sample",
      apiKey: "not-in-prompt",
      provider: "ollama",
    });
    const stats = await worker.control("once", worker.status().fingerprint);
    expect(stats).toMatchObject({ pending: 2, completed: 8, filled: 8, enabled: false });
    expect(requests[0].target).toBe("http://127.0.0.1:19500/api/generate");
    expect(requests[0].body.model).toBe("sample");
    expect(requests[0].body.prompt).not.toMatch(/https:|not-in-prompt|rating|watchStates|1xck/);
    expect(db.getCatalogPage({ ...filter, quality: "Agent 补全", tag: "雪山" }).total).toBe(8);
    expect(db.getCatalogPage({ ...filter, tag: "不存在" }).total).toBe(0);
    expect(db.getCatalogPage({ ...filter, author: "小河" }).total).toBe(0);
    add(db, 1, "myfans频道-crew_1-雪山之旅");
    expect(db.metadataStats().completed).toBe(8);
    await worker.control("start", worker.status().fingerprint);
    db.setAIConfig({ model: "other" });
    expect(worker.enabled()).toBe(false);
  } finally {
    worker.stop();
    db.close();
  }
});
test("an in-flight response respects manual editing, domain disable and pause", async () => {
  const db = await open();
  const provider = {
    callText: async () => JSON.stringify({ items: [{ id: 0, author: "小溪", tags: ["雪山"] }] }),
    extractJson: (s) => s,
  };
  const worker = new MetadataWorker(db, provider);
  try {
    add(db, 1, "原作：小溪 雪山之旅");
    const batch = db.metadataBatch();
    const reply = await inferMetadata(provider, batch);
    db.editCatalog(url(1), { tags: ["人工"] });
    expect(db.commitMetadata(batch, reply)).toBe(0);
    const pending = worker.control("once", worker.status().fingerprint);
    await worker.control("pause");
    await pending;
    expect(db.metadataStats().completed).toBe(0);
    const next = db.metadataBatch();
    db.setAdapterPackageEnabled(pkg.file, false);
    expect(db.commitMetadata(next, reply)).toBe(0);
    db.setAdapterPackageEnabled(pkg.file, true);
    expect(db.commitMetadata(next, reply)).toBe(1);
    expect(db.getCatalogPage(filter).rows[0]).toMatchObject({
      authors: ["小溪"],
      authorSource: "Agent 署名待确认",
      tags: ["人工"],
    });
    expect(db.catalogInsights().authors).toEqual([]);
  } finally {
    worker.stop();
    db.close();
  }
});
test("malformed output and transport failure cannot consume or overwrite the queue", async () => {
  const db = await open();
  const worker = new MetadataWorker(db, {
    callText: async () => JSON.stringify({ items: [{ id: 42, author: "", tags: [] }] }),
    extractJson: (s) => s,
  });
  try {
    add(db, 1, "无署名样片");
    await worker.control("start", worker.status().fingerprint);
    await worker.run();
    worker.providers.callText = async () => {
      throw new Error("secret");
    };
    await worker.run();
    await worker.run();
    expect(worker.status()).toMatchObject({ enabled: false, pending: 1, completed: 0 });
    expect(worker.error).not.toContain("secret");
  } finally {
    worker.stop();
    db.close();
  }
});

test("manual edits update indexed queue eligibility without a rescan", async () => {
  const db = await open();
  try {
    add(db, 1, "普通标题");
    expect(db.metadataStats().pending).toBe(1);
    db.editCatalog(url(1), { authors: ["甲"], tags: ["旅行"] });
    expect(db.metadataStats().pending).toBe(0);
    expect(db.metadataBatch()).toHaveLength(0);
    db.editCatalog(url(1), { authors: null });
    expect(db.metadataStats().pending).toBe(1);
    expect(db.metadataBatch()[0].url).toBe(url(1));
  } finally {
    db.close();
  }
});

test("M4 cleans only unedited unresolved titles and uses corrections locally", async () => {
  const db = await open();
  db.setAIConfig({ endpoint: "https://api.minimaxi.com/anthropic", apiKey: "test-only" });
  const worker = new TagCleaner(db, async (target, options) => {
    expect(target).toBe("https://api.minimax.cn/v1/chat/completions");
    const body = JSON.parse(String(options?.body));
    expect(body.model).toBe("MiniMax-M4");
    const input = JSON.parse(body.messages[1].content);
    expect(input).toHaveLength(3);
    expect(JSON.stringify(input)).not.toMatch(/https:|rating|test-only|旧版/);
    expect(input[0].prefer).toContain("旅行");
    db.editCatalog(url(3), { tags: [] });
    return Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify([
              { id: 0, tags: [["旅行", "雪山之行"]] },
              { id: 1, tags: [["摄影", "晨光"]] },
              { id: 2, tags: [] },
            ]),
          },
        },
      ],
    });
  });
  try {
    add(db, 1, "雪山之行旧版");
    db.editCatalog(url(1), { tags: ["旅行"] });
    add(db, 2, "雪山之行新版");
    add(db, 3, "晨光");
    add(db, 4, "未知");
    add(db, 5, "户外");
    const status = await worker.control("tagsOnce");
    expect(status.error).toBe("");
    expect(status).toMatchObject({ pending: 0, completed: 2, accepted: 1 });
    expect(db.getCatalogPage({ ...filter, quality: "Agent 补全", tag: "旅行" }).total).toBe(1);
    expect(new TagCleaner(db).status().pending).toBe(0);
  } finally {
    worker.stop();
    db.close();
  }
});
test("M4 billing failure pauses without marking titles done", async () => {
  const db = await open();
  const worker = new TagCleaner(db, async () => new Response(null, { status: 402 }));
  try {
    db.setAIConfig({ endpoint: "https://api.minimax.cn/v1", apiKey: "test-only" });
    add(db, 1, "晨光");
    await worker.control("tagsStart");
    await worker.run();
    expect(worker.status()).toMatchObject({
      pending: 1,
      enabled: false,
      error: expect.stringContaining("402"),
    });
  } finally {
    worker.stop();
    db.close();
  }
});
test("ranking learns canonical aliases, low scores and corrected tags on the next pass", async () => {
  const db = await open();
  try {
    add(db, 1, "晨光");
    add(db, 2, "甲");
    add(db, 3, "乙");
    db.editCatalog(url(1), { tags: ["旅馆"], rating: 5 });
    db.editCatalog(url(2), { tags: ["酒店"] });
    db.editCatalog(url(3), { tags: ["摄影"] });
    const diff = () => {
      db.rankCandidates();
      const rows = db.getRecommendations(10);
      const score = (t) => rows.find((r) => r.title === t).score;
      return score("甲") - score("乙");
    };
    expect(diff()).toBeGreaterThan(0);
    db.editCatalog(url(1), { rating: 1 });
    expect(diff()).toBeLessThan(0);
    db.editCatalog(url(1), { tags: ["摄影"] });
    expect(diff()).toBeGreaterThan(0);
  } finally {
    db.close();
  }
});
test("MiniMax console URL is normalized and endpoint errors differ from missing credentials", async () => {
  const db = await open();
  const worker = new TagCleaner(db);
  try {
    db.setAIConfig({
      provider: "openai",
      endpoint: "https://platform.minimax.cn/",
      model: "MiniMax-M4",
      apiKey: "test-only",
    });
    expect(db.getAIConfig().endpoint).toBe("https://api.minimax.cn/v1");
    expect(worker.configIssue()).toBe("");
    db.setAIConfig({ endpoint: "https://platform.minimax.cn.example.org" });
    await expect(worker.control("tagsOnce")).rejects.toThrow("接口地址未识别");
    db.setAIConfig({ apiKey: "" });
    await expect(worker.control("tagsOnce")).rejects.toThrow("配置 MiniMax 密钥");
  } finally {
    worker.stop();
    db.close();
  }
});
test("offline segmentation is searchable, skips manual clears and removes matched rows from M4", async () => {
  const db = await open();
  try {
    add(db, 1, "鄰居 老師 空姐 面試");
    add(db, 2, "前女友");
    add(db, 3, "晨光");
    const clean = (search = "") => db.getCatalogPage({ ...filter, clean: true, search });
    expect(clean("空乘").rows[0].cleanTags.map((t) => t.label)).toEqual(
      expect.arrayContaining(["空乘", "面试", "教师", "邻居"]),
    );
    expect(clean("前任").total).toBe(1);
    expect(clean("情侣").total).toBe(0);
    expect(db.tagCleaningStats().pending).toBe(1);
    db.editCatalog(url(1), { tags: [] });
    expect(clean("空乘").total).toBe(0);
    expect(db.tagCleaningStats().pending).toBe(1);
    db.editCatalog(url(1), { tags: null });
    expect(clean("空乘").total).toBe(1);
  } finally {
    db.close();
  }
});

test("M4 keeps valid rows when another quote is not in its title", async () => {
  const db = await open();
  const worker = new TagCleaner(db, async () =>
    Response.json({
      choices: [
        {
          finish_reason: "stop",
          message: {
            content: JSON.stringify([
              { id: 0, tags: [["旅行", "雪山之行"]] },
              { id: 1, tags: [["摄影", "不存在"]] },
            ]),
          },
        },
      ],
    }),
  );
  try {
    db.setAIConfig({ endpoint: "https://api.minimax.cn/v1", apiKey: "test-only" });
    add(db, 1, "雪山之行");
    add(db, 2, "晨光");
    expect(await worker.control("tagsOnce")).toMatchObject({
      accepted: 1,
      completed: 1,
      pending: 1,
      enabled: false,
      error: expect.stringContaining("证据无效"),
    });
    expect(db.tagCleaningBatch()[0].title).toBe("晨光");
  } finally {
    worker.stop();
    db.close();
  }
});
