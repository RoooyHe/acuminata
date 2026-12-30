import { expect, test, vi } from "vitest";
import {
  arrangeTabs,
  collection,
  createTabWorkspace,
  restorePages,
  subset,
} from "./tab-workspace.ts";
import { createSplitLayout, indexSplits } from "./split-layout.ts";
import { parseCollections, serializeCollections } from "./collection-json.ts";
import { duplicateTabs, type TabCollection } from "../../shared/tab-workspace.ts";
import type { BrowserTabState } from "../../shared/types";
import { parseArguments } from "../ipc/validation.ts";

function tab(id: number, props: Partial<BrowserTabState> = {}): BrowserTabState {
  return {
    id,
    url: "https://fixture.test/" + id,
    title: "Tab " + id,
    pinned: false,
    muted: false,
    isLoading: false,
    audible: false,
    canGoBack: false,
    canGoForward: false,
    zoom: 100,
    error: "",
    ...props,
  };
}

function fixture() {
  const tabs = new Map([tab(1, { pinned: true }), tab(2), tab(3), tab(4)].map((t) => [t.id, t]));
  let entries: TabCollection[] = [];
  const requestClose = vi.fn(async (t: BrowserTabState) => t.id !== 3);
  const restore = vi.fn();
  const workspace = createTabWorkspace({
    tabs,
    checkProfile(id) {
      if (id !== "p") throw Error("用户已切换");
    },
    getState: () => ({ tabs: [...tabs.values()], activeTabId: 4 }),
    read: () => entries,
    write: (data) => {
      entries = data;
    },
    notify: vi.fn(),
    requestClose,
    restore,
  });
  return { tabs, requestClose, restore, ...workspace };
}

test("同组连续，固定区清除组标记，移出分组和解散保留标签", async () => {
  const { tabs, organize } = fixture();
  Object.assign(tabs.get(1)!, { group: "x", folded: true });
  arrangeTabs(tabs);
  expect(tabs.get(1)).toMatchObject({ folded: false, group: undefined });
  await organize("p", { type: "group", ids: [4, 2], name: "阅读" });
  expect([...tabs.keys()]).toEqual([1, 2, 4, 3]);
  await organize("p", { type: "fold", group: "阅读" });
  expect(tabs.get(4)?.folded).toBe(true);
  await organize("p", { type: "group", ids: [2], name: "" });
  expect(tabs.get(2)).toMatchObject({ folded: false, group: undefined });
  expect(tabs.get(4)?.folded).toBe(true);
  await organize("p", { type: "renameGroup", group: "阅读", name: "资料" });
  expect(tabs.get(4)?.group).toBe("资料");
  await organize("p", { type: "renameGroup", group: "资料", name: "" });
  expect(tabs.get(4)?.group).toBeUndefined();
  expect(tabs.size).toBe(4);
});

test("切换用户、失效标签和固定标签不会引起部分分组", async () => {
  const { tabs, organize, list } = fixture();
  expect(() => list("old")).toThrow(/用户/);
  for (const ids of [
    [1, 2],
    [2, 99],
  ]) {
    await expect(organize("p", { type: "group", ids, name: "x" })).rejects.toThrow();
  }
  expect(tabs.get(2)?.group).toBeUndefined();
});

test("批量关闭跳过固定标签，遇到拒绝离开的页面就停止", async () => {
  const { requestClose, organize } = fixture();
  expect(await organize("p", { type: "close", ids: [1, 2, 3, 4] })).toBe(1);
  expect(requestClose.mock.calls.map(([t]) => t.id)).toEqual([4, 3]);
  expect(await organize("p", { type: "close", ids: [1] })).toBe(0);
  expect(requestClose).toHaveBeenCalledTimes(2);
});

test("按完整地址选择重复项，保留固定、当前及另一侧标签", () => {
  const a = "https://fixture.test/a";
  const urls = [a, a, a, a + "#x", a + "?q=1", a + "#x", "", "", a];
  const tabs = urls.map((url, i) => tab(i + 1, { url, pinned: i === 2 }));
  expect(duplicateTabs(tabs, 2, { left: 2, right: 9, ratio: 50 })).toEqual([1, 6]);
});

test("集合只保存网页和展示字段，恢复时重新检查地址并避开同名分组", () => {
  const invalid = [
    "",
    "about:blank",
    "file:///notes.pdf",
    "https://u:p@fixture.test",
    "https://",
    "data:text/plain,hi",
  ].map((url, i) => tab(i + 10, { url }));
  const pages = [
    tab(1, { group: "阅读", folded: true, muted: true, reader: { text: "draft" } }),
    ...invalid,
    tab(2, { group: "阅读", folded: true }),
  ];
  const saved = collection("项目", pages, 2);
  expect(saved.active).toBe(1);
  expect(saved.pages).toHaveLength(2);
  expect(saved.pages[0]).not.toHaveProperty("reader");
  const restored = restorePages(saved, new Set(["阅读", "阅读 · 2"]));
  expect(restored.map((t) => t.group)).toEqual(["阅读 · 3", "阅读 · 3"]);
  expect(saved.pages[0]).toMatchObject({ group: "阅读", muted: true, folded: true });
  expect(() => collection("空", invalid, 0)).toThrow();
  expect(() => collection("过长", Array(101).fill(tab(1)), 1)).toThrow();
  expect(() => restorePages({ ...saved, pages: [invalid[2]] }, new Set())).toThrow();
});

test("集合拒绝同名覆盖，改名和删除不影响当前标签", async () => {
  const { organize, list, restore, tabs } = fixture();
  const save = { type: "save" as const, ids: [4, 1], name: "资料" };
  await organize("p", save);
  await expect(organize("p", save)).rejects.toThrow(/同名/);
  const [{ id, pages }] = list("p");
  expect(pages[0].pinned).toBe(true);
  await organize("p", { type: "rename", id, name: "项目" });
  expect(list("p")[0].name).toBe("项目");
  await organize("p", { type: "restore", id });
  expect(restore).toHaveBeenCalledWith(pages, 1, []);
  await organize("p", { type: "delete", id });
  expect(list("p")).toEqual([]);
  expect(tabs.size).toBe(4);
  await expect(organize("p", { type: "restore", id })).rejects.toThrow();
});

test("IPC 拒绝空集合名、额外字段、无效标签和越界分屏比例", () => {
  for (const action of [
    { type: "save", name: " ", ids: [1] },
    { type: "close", ids: [-1] },
    { type: "fold", group: "组", url: "https://fixture.test" },
  ])
    expect(() => parseArguments("browser:tabs:organize", ["p", action])).toThrow();
  expect(() =>
    parseArguments("browser:tab:command", [1, { type: "resizeSplit", ratio: 5 }]),
  ).toThrow();
  expect(() =>
    parseArguments("browser:collections:file", ["p", { type: "import", filePath: "file.json" }]),
  ).toThrow();
  expect(() =>
    parseArguments("browser:tabs:organize", [
      "p",
      { type: "removePages", id: crypto.randomUUID(), indices: [0] },
    ]),
  ).toThrow();
});

test("分屏跨排序和重建按页序恢复，重新配对只解除相关分屏", () => {
  const pairs = createSplitLayout();
  pairs.pair(31, 22, 36);
  pairs.pair(88, 12, 70);
  const indexed = indexSplits(pairs.all, [22, 12, 31, 88]);
  expect(indexed).toEqual([
    { left: 2, right: 0, ratio: 36 },
    { left: 3, right: 1, ratio: 70 },
  ]);
  pairs.clear();
  pairs.restore(
    [...indexed, { left: 0, right: 3, ratio: 40 }, { left: 4, right: 2, ratio: 45 }],
    [tab(1), tab(2), tab(3), tab(4)],
  );
  expect(pairs.find(1)).toEqual({ left: 3, right: 1, ratio: 36 });
  expect(pairs.find(2)).toEqual({ left: 4, right: 2, ratio: 70 });
  pairs.pair(3, 5);
  expect(pairs.find(1)).toBeUndefined();
  expect(pairs.find(2)?.ratio).toBe(70);
  expect(indexSplits(pairs.all, [2, 3, 5])).toEqual([{ left: 1, right: 2, ratio: 50 }]);
});

test("缺页、错误比例及旧版无分屏快照可正常降级", () => {
  const layout = createSplitLayout();
  layout.restore(undefined, [tab(1)]);
  layout.restore(
    [
      { left: 0, right: 1, ratio: 60 },
      { left: 0, right: 0, ratio: 50 },
      { left: 0, right: 2, ratio: 89 },
    ],
    [tab(1), undefined, tab(3)],
  );
  expect(layout.all).toEqual([]);
});

test("集合子集按原序重算活动页，只保留两侧都选中的分屏", () => {
  const original = collection("A", [tab(6), tab(7), tab(8), tab(9)], 8, [
    { left: 6, right: 7, ratio: 41 },
    { left: 9, right: 8, ratio: 55 },
  ]);
  const result = subset(original, [3, 1, 2]);
  expect(result.pages.map((p) => p.title)).toEqual(["Tab 7", "Tab 8", "Tab 9"]);
  expect(result.active).toBe(1);
  expect(result.splits).toEqual([{ left: 2, right: 1, ratio: 55 }]);
  expect(subset(original, [0], true)).toEqual(result);
  expect(() => subset(original, [2, 2])).toThrow();
  expect(() => subset(original, [4])).toThrow();
  expect(() => subset(original, [0, 1, 2, 3], true)).toThrow();
});

test("追加和删除页不会覆盖其他改动，旧选择不能误删新页面", async () => {
  const { organize, list } = fixture();
  await organize("p", { type: "save", name: "集合", ids: [1, 2] });
  const [original] = list("p");
  const { id, savedAt: revision } = original;
  await organize("p", { type: "append", id, ids: [3], revision });
  const [next] = list("p");
  expect(next.pages).toHaveLength(3);
  expect(next.savedAt).toBeGreaterThan(revision);
  await expect(organize("p", { type: "removePages", id, indices: [1], revision })).rejects.toThrow(
    /更新/,
  );
  await expect(organize("p", { type: "restore", id, indices: [1], revision })).rejects.toThrow(
    /更新/,
  );
  await organize("p", { type: "removePages", id, indices: [0], revision: next.savedAt });
  expect(list("p")[0].pages.map((p) => p.title)).toEqual(["Tab 2", "Tab 3"]);
});

test("集合文件往返不带原用户标识，自动避让同名且不会打开网页", () => {
  const { list, importCollections, restore } = fixture();
  const entry = collection("并排", [tab(2), tab(3)], 3, [{ left: 3, right: 2, ratio: 37 }]);
  const json = serializeCollections([entry]);
  expect(json).not.toContain(entry.id);
  const incoming = parseCollections("\uFEFF" + json);
  expect(() => importCollections("old", incoming)).toThrow();
  expect(importCollections("p", incoming)).toBe(1);
  expect(importCollections("p", incoming)).toBe(1);
  const [copy, original] = list("p");
  expect(copy.name).toBe("并排 · 2");
  expect(copy.id).not.toBe(original.id);
  expect(copy.splits).toEqual(entry.splits);
  expect(() => importCollections("p", Array(49).fill(incoming[0]))).toThrow();
  expect(list("p")).toHaveLength(2);
  expect(restore).not.toHaveBeenCalled();
});

test("文件整体校验拒绝非法网址、凭据、越界索引、重叠分屏和未知版本", () => {
  const item = collection("测试", [tab(1), tab(2), tab(3)], 1);
  const data = JSON.parse(serializeCollections([item, item]));
  for (const url of ["file:///a", "https://user:p@example.test/", "data:text/plain,foo"]) {
    const copy = structuredClone(data);
    copy.collections[1].pages[0].url = url;
    expect(() => parseCollections(JSON.stringify(copy))).toThrow();
  }
  for (const splits of [
    [{ left: 0, right: 3, ratio: 50 }],
    [
      { left: 0, right: 1, ratio: 50 },
      { left: 1, right: 2, ratio: 50 },
    ],
  ]) {
    const copy = structuredClone(data);
    copy.collections[1].splits = splits;
    expect(() => parseCollections(JSON.stringify(copy))).toThrow();
  }
  expect(() => parseCollections(JSON.stringify({ ...data, version: 2 }))).toThrow();
});
