import { expect, test } from "vitest";
import { quickGroups, quickQuery, collectionMatches, resultActions } from "./quick-find-model.ts";

const link = { url: "https://fixture.test/page", title: "研究笔记" };
const data: Parameters<typeof quickGroups>[1] = {
  tabs: [
    { ...link, id: 1, group: "学习" },
    { ...link, id: 2 },
    { id: 3, title: "report.pdf", url: "file:///fixture/report.pdf", pdf: true },
  ],
  active: 2,
  downloads: [],
  bookmarks: [
    { ...link, id: "a", createdAt: 1, folder: "研究" },
    { ...link, id: "b", createdAt: 2, folder: "资料" },
  ],
  history: [{ ...link, timestamp: 1, visits: 2 }],
  articles: [
    {
      ...link,
      id: "article",
      preview: "离线文字",
      highlightCount: 0,
      hasNote: false,
      done: false,
      tags: [],
      progress: 0,
      truncated: false,
      savedAt: 0,
    },
  ],
  collections: [
    { id: "set", name: "工作区", savedAt: 1, active: 0, pages: [{ ...link, group: "学习" }] },
  ],
};
test("综合结果对普通网页去重，保留本地阅读副本和网页集合", () => {
  const groups = quickGroups(quickQuery("fixture", "all"), data);
  expect(groups.tabs.map((t) => t.key)).toEqual(["tab:1"]);
  // 本地 PDF 使用浏览器传来的文件名，不根据文件夹路径匹配。
  expect(quickGroups(quickQuery("report", "tabs"), data).tabs.map((t) => t.key)).toEqual(["tab:3"]);
  expect(groups.bookmarks).toHaveLength(0);
  expect(groups.history).toHaveLength(0);
  expect(groups.reading).toHaveLength(1);
  expect(groups.collections).toHaveLength(1);
  expect(quickGroups(quickQuery("研究", "tabs"), data).tabs).toHaveLength(2);
  expect(quickGroups(quickQuery("资料", "bookmarks"), data).bookmarks.map((t) => t.key)).toEqual([
    "bookmark:b",
  ]);
  expect(quickGroups(quickQuery("学习", "collections"), data).collections).toHaveLength(1);
});
test("只把有效网址作为导航目标，标题精确匹配优先", () => {
  const bookmarks = [
    "https://fixture.test/alt",
    "javascript:alert(1)",
    "https://u:p@fixture.test",
    "file:///a",
    "https://fixture.test/exact",
  ].map((url, i) => ({
    url,
    id: String(i),
    title: i === 4 ? "Fixture" : "A fixture",
    folder: "",
    createdAt: i,
  }));
  const result = quickGroups(quickQuery(" FIXTURE ", "bookmarks"), { ...data, bookmarks });
  expect(result.bookmarks.map((t) => t.key)).toEqual(["bookmark:4", "bookmark:0"]);
});
test("空输入只展示其他标签和操作，> 只搜索操作", () => {
  const empty = quickGroups(quickQuery("", "all"), data);
  expect(empty.tabs.map((t) => t.key)).toEqual(["tab:1", "tab:3"]);
  expect([...empty.bookmarks, ...empty.history, ...empty.reading, ...empty.collections]).toEqual(
    [],
  );
  const result = quickGroups(quickQuery(" > 下载 ", "tabs"), data);
  expect(
    Object.values(result)
      .flat()
      .map((t) => t.key),
  ).toEqual(["command:downloads"]);
});

test("范围前缀只匹配完整指令，保留普通查询文本", () => {
  expect(quickQuery("@下载  Files.test  ", "all")).toEqual({
    scope: "downloads",
    term: "Files.test",
  });
  expect(quickQuery("@BOOKMARKS 项目", "history")).toEqual({ scope: "bookmarks", term: "项目" });
  expect(quickQuery("@网页集合", "tabs")).toEqual({ scope: "collections", term: "" });
  expect(quickQuery("@下载中", "reading")).toEqual({ scope: "reading", term: "@下载中" });
  expect(quickQuery("text@tabs", "all").scope).toBe("all");
});
test("离线文章与标签相互独立，本地文件不显示网址操作，集合匹配保留原索引", () => {
  const matches = quickGroups(quickQuery("研究", "all"), data);
  expect(matches.reading).toHaveLength(1);
  expect(resultActions(matches.reading[0]).map((item) => item.action)).toEqual(["new", "copy"]);
  const pdf = quickGroups(quickQuery("report", "tabs"), data).tabs[0];
  expect(resultActions(pdf).map((item) => item.action)).toEqual(["pin", "mute"]);
  const collection = {
    ...data.collections[0],
    pages: [
      link,
      { ...link, group: "Group A" },
      link,
      { title: "Group abc", url: "https://example.test/" },
    ],
  };
  expect(collectionMatches(collection, "GROUP a")).toEqual([1, 3]);
});
