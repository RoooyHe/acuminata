import { beforeEach, afterEach, expect, test, vi } from "vitest";
import { RecordStore } from "./record-store.ts";
import { readingPageSize, readingTags } from "../shared/reading-list.ts";
let store: RecordStore;
const emit = vi.fn();
const snapshot = {
  title: "Paper",
  url: "https://example.org/post",
  body: "📖 开始\n\n" + "深度阅读".repeat(100) + "a_b%XYZ",
  truncated: false,
};
const all = { search: "", filter: "all" as const, page: 0 };
beforeEach(async () => {
  emit.mockClear();
  store = new RecordStore(":memory:", emit, { adapters: [] });
  await store.init();
});
afterEach(() => store.close());
test("离线副本独立于访问记录，重复保存不覆盖标注、内容和进度", () => {
  const { id, created } = store.saveReadingArticle(snapshot);
  expect(created).toBe(true);
  store.editReadingArticle(id, { type: "highlight", start: 3, end: 5 });
  store.editReadingArticle(id, {
    type: "annotate",
    note: "待复查",
    tags: readingTags("思考， idea,思考、"),
  });
  store.editReadingArticle(id, { type: "progress", value: 4321 });
  expect(emit).toHaveBeenLastCalledWith("readingListUpdated", { id, progressOnly: true });
  expect(store.saveReadingArticle({ ...snapshot, body: "新版" })).toEqual({ id, created: false });
  expect(store.getReadingArticle(id)).toMatchObject({
    ...snapshot,
    progress: 4321,
    highlights: [{ start: 3, end: 5 }],
    tags: ["思考", "idea"],
    note: "待复查",
  });
  expect(store.getRecordsPage(1, 10, "all", "").total).toBe(0);
  for (const search of ["PAPER", "思考", "A_B%Xyz", "复查", "example.org"]) {
    const result = store.getReadingList({ ...all, search });
    expect(result.total).toBe(1);
    expect(result.items[0]).toMatchObject({ hasNote: true, highlightCount: 1 });
    expect(result.items[0]).not.toHaveProperty("body");
    if (search === "A_B%Xyz") expect(result.items[0].preview).toContain("a_b%XYZ");
  }
  expect(store.getReadingList({ ...all, search: "a%b" }).items).toHaveLength(0);
  expect(store.getReadingList({ ...all, search: "[" }).items).toHaveLength(0);
  expect(store.getReadingList({ ...all, filter: "annotated" }).total).toBe(1);
  store.editReadingArticle(id, { type: "done", value: true });
  expect(store.getReadingList({ ...all, filter: "unread" })).toEqual({
    items: [],
    total: 0,
    unread: 0,
  });
  expect(store.getReadingList({ ...all, filter: "done" }).total).toBe(1);
  store.editReadingArticle(id, { type: "remove" });
  expect(() => store.getReadingArticle(id)).toThrow();
  expect(store.getReadingList(all).total).toBe(0);
});
test("校验离线副本与摘录边界，按正文顺序显示并精确移除", () => {
  for (const url of ["file:///doc", "https://u:p@example.org/", "about:blank"])
    expect(() => store.saveReadingArticle({ ...snapshot, url })).toThrow();
  for (const body of [" ", "a".repeat(60001)])
    expect(() => store.saveReadingArticle({ ...snapshot, body })).toThrow();
  const { id } = store.saveReadingArticle(snapshot);
  const add = (start: number, end: number) =>
    store.editReadingArticle(id, { type: "highlight", start, end });
  add(7, 11);
  add(3, 5);
  for (const [start, end] of [
    [-1, 3],
    [2, 2],
    [4, 8],
    [3, 5],
    [5, 7],
    [12, 9000],
  ])
    expect(() => add(start, end)).toThrow();
  expect(store.getReadingArticle(id).highlights).toEqual([
    { start: 3, end: 5 },
    { start: 7, end: 11 },
  ]);
  store.editReadingArticle(id, { type: "unhighlight", start: 3, end: 5 });
  expect(store.getReadingArticle(id).highlights).toEqual([{ start: 7, end: 11 }]);
});
test("同一毫秒保存的条目稳定分页", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(100000);
  try {
    for (let i = 0; i <= readingPageSize; i++)
      store.saveReadingArticle({ ...snapshot, url: snapshot.url + i });
    const first = store.getReadingList(all);
    const second = store.getReadingList({ ...all, page: 1 });
    expect(first.items).toHaveLength(readingPageSize);
    expect(second.items).toHaveLength(1);
    expect(new Set([...first.items, ...second.items].map((row) => row.id)).size).toBe(first.total);
  } finally {
    clock.mockRestore();
  }
});

test("更新副本迁移摘录，文本丢失、重复、重叠或网址不匹配时保留原始数据", () => {
  const { id } = store.saveReadingArticle({ ...snapshot, body: "first,second" });
  store.editReadingArticle(id, { type: "highlight", start: 0, end: 5 });
  store.editReadingArticle(id, { type: "annotate", tags: ["收藏"], note: "读到这里" });
  store.editReadingArticle(id, { type: "progress", value: 5700 });
  store.refreshReadingArticle(id, { ...snapshot, body: "📚 first,second" });
  const updated = store.getReadingArticle(id);
  expect(updated).toMatchObject({
    body: "📚 first,second",
    highlights: [{ start: 3, end: 8 }],
    progress: 5700,
    note: "读到这里",
    tags: ["收藏"],
  });
  for (const delta of [
    { url: snapshot.url + "?" },
    { body: "first first" },
    { body: "second" },
    { body: " " },
  ]) {
    expect(() => store.refreshReadingArticle(id, { ...snapshot, ...delta })).toThrow();
    expect(store.getReadingArticle(id)).toEqual(updated);
  }
  const { id: second } = store.saveReadingArticle({
    ...snapshot,
    url: snapshot.url + "2",
    body: "abc bcd",
  });
  store.editReadingArticle(second, { type: "highlight", start: 0, end: 3 });
  store.editReadingArticle(second, { type: "highlight", start: 4, end: 7 });
  expect(() =>
    store.refreshReadingArticle(second, { ...snapshot, url: snapshot.url + "2", body: "abcd" }),
  ).toThrow(/重叠/);
});

test("批量管理按选择事务提交，标签完全匹配，排序与筛选可叠加", () => {
  const a = store.saveReadingArticle({ ...snapshot, title: "Zulu" }).id;
  const b = store.saveReadingArticle({ ...snapshot, title: "Apple", url: snapshot.url + "2" }).id;
  store.editReadingArticle(a, { type: "progress", value: 5000 });
  store.batchReadingArticles([a, b], { type: "tag", tag: "科技" });
  store.batchReadingArticles([a, b], { type: "tag", tag: "科技" });
  expect(store.getReadingArticle(a).tags).toEqual(["科技"]);
  expect(store.getReadingList({ ...all, tag: "科" }).total).toBe(0);
  expect(
    store.getReadingList({ ...all, tag: "科技", order: "progress" }).items.map((row) => row.id),
  ).toEqual([a, b]);
  expect(
    store.getReadingList({ ...all, tag: "科技", order: "title" }).items.map((row) => row.id),
  ).toEqual([b, a]);
  store.batchReadingArticles([a, b], { type: "done", value: true });
  expect(store.getReadingList({ ...all, filter: "done", tag: "科技" }).total).toBe(2);
  store.batchReadingArticles([b], { type: "untag", tag: "科技" });
  expect(store.getReadingList({ ...all, filter: "done", tag: "科技" }).total).toBe(1);
  const full = Array.from({ length: 12 }, (_, i) => String(i));
  store.editReadingArticle(b, { type: "annotate", tags: full, note: "保留" });
  emit.mockClear();
  expect(() => store.batchReadingArticles([a, b], { type: "tag", tag: "新标签" })).toThrow(/上限/);
  expect(() => store.batchReadingArticles([a, "missing"], { type: "remove" })).toThrow();
  expect(emit).not.toHaveBeenCalled();
  expect(store.getReadingArticle(a).tags).toEqual(["科技"]);
  expect(store.getReadingArticle(b).tags).toEqual(full);
  store.batchReadingArticles([a, b], { type: "remove" });
  expect(store.getReadingList(all).total).toBe(0);
});

test("选择导出时不包含本地 id，重复导入按网址保留本机内容", () => {
  const { id } = store.saveReadingArticle(snapshot);
  store.saveReadingArticle({ ...snapshot, url: snapshot.url + "2" });
  store.editReadingArticle(id, { type: "annotate", note: "原笔记", tags: ["原标签"] });
  const selected = [...store.readingEntries([id])];
  expect(selected).toHaveLength(1);
  expect(selected[0]).not.toHaveProperty("id");
  expect([...store.readingEntries()]).toHaveLength(2);
  expect(() => [...store.readingEntries([id, "missing"])]).toThrow();
  store.editReadingArticle(id, { type: "annotate", note: "本地", tags: [] });
  expect(store.importReadingEntries(selected)).toEqual({ count: 0, skipped: 1 });
  expect(store.getReadingArticle(id).note).toBe("本地");
  store.editReadingArticle(id, { type: "remove" });
  expect(store.importReadingEntries([...selected, ...selected])).toEqual({ count: 1, skipped: 1 });
  expect(store.getReadingList({ ...all, tag: "原标签" }).items[0].id).not.toBe(id);
});
