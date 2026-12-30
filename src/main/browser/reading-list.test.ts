import { expect, test, vi } from "vitest";
import { readingSnapshot, stopReading } from "./reader.ts";
import { parseReadingArchive, serializeReadingArchive } from "./reading-archive.ts";
import { readingMarkdown } from "./reading-markdown.ts";
import { parseArguments } from "../ipc/validation.ts";
const url = "https://example.org/a";
test("提取只对原始活动文档有效，阅读模式保存原文", async () => {
  const extract = vi.fn(async () => ({ text: "正文" }));
  const tab = {
    reader: null as null | { text: string; translated: string },
    contents: {
      getTitle: () => "标题",
      getURL: () => url,
      executeJavaScriptInIsolatedWorld: extract,
    },
  };
  const save = () => readingSnapshot(tab, url, () => true);
  await expect(readingSnapshot(tab, url + "#2", () => true)).rejects.toThrow();
  expect(extract).not.toHaveBeenCalled();
  const stale = save();
  stopReading(tab);
  await expect(stale).rejects.toThrow();
  let active = true;
  const old = readingSnapshot(tab, url, () => active);
  active = false;
  await expect(old).rejects.toThrow();
  await expect(save()).resolves.toMatchObject({ body: "正文" });
  tab.reader = { text: "原文", translated: "译文" };
  await expect(save()).resolves.toEqual({ body: "原文", url, title: "标题", truncated: false });
  expect(extract).toHaveBeenCalledTimes(3);
});
test("Markdown 输出保留摘录和原文，网页标记作为文本", () => {
  const output = readingMarkdown({
    id: "a",
    title: "文章\n标题",
    url,
    body: "原文\n\n![img](https://example.org/a)\n<script>",
    truncated: true,
    savedAt: 1,
    tags: ["历史"],
    note: "笔记内容",
    highlights: [{ start: 0, end: 2 }],
    done: false,
    progress: 0,
  });
  for (const part of [
    "# 文章 标题",
    "<" + url + ">",
    "历史",
    "笔记内容",
    "> 原文",
    "&lt;script&gt;",
    "60,000",
  ])
    expect(output).toContain(part);
  expect(output).not.toMatch(/!\[|<script>/);
});
test("IPC 不接受任意正文、伪造的编辑字段和无效范围", () => {
  const id = "a82de507-da7b-4697-9aa8-12e7b751c194";
  expect(() => parseArguments("reading:save", ["default", 1, url, "body"])).toThrow();
  expect(() => parseArguments("reading:save", ["default", 1, "file:///a"])).toThrow();
  for (const edit of [
    { type: "annotate", note: "", tags: ["a,b"] },
    { type: "done", value: true, url },
    { type: "progress", value: 10001 },
    { type: "highlight", start: 2.5, end: 4 },
  ])
    expect(() => parseArguments("reading:edit", ["default", id, edit])).toThrow();
});

test("备份保留文字和位置，拒绝格式错误、额外字段、无效地址和越界摘录", () => {
  const entry = {
    title: "标题",
    url,
    body: "abcde",
    truncated: false,
    savedAt: 42,
    done: false,
    progress: 5678,
    note: "备注",
    tags: ["tag"],
    highlights: [{ start: 0, end: 3 }],
  };
  const { text, count } = serializeReadingArchive([entry]);
  expect(count).toBe(1);
  expect(parseReadingArchive(text)).toEqual([entry]);
  const envelope = JSON.parse(text);
  for (const bad of [
    "{",
    JSON.stringify({ ...envelope, version: 2 }),
    JSON.stringify({ ...envelope, articles: [] }),
  ])
    expect(() => parseReadingArchive(bad)).toThrow();
  for (const delta of [
    { id: "old-id" },
    { url: "file:///tmp" },
    { url: "https://u:p@example.org/" },
    { body: " " },
    { progress: 10001 },
    { note: "x".repeat(10001) },
    { tags: ["x,y"] },
    { highlights: [{ start: 2, end: 6 }] },
    {
      highlights: [
        { start: 1, end: 4 },
        { start: 3, end: 5 },
      ],
    },
  ])
    expect(() =>
      parseReadingArchive(
        JSON.stringify({ ...envelope, articles: [entry, { ...entry, ...delta }] }),
      ),
    ).toThrow(/第 2 篇/);
});
test("备份只能由系统对话框选取，批量操作拒绝空选择、重复 ID 和非法标签", () => {
  const id = "a82de507-da7b-4697-9aa8-12e7b751c194";
  for (const action of [
    { type: "import", path: "file.json" },
    { type: "export", ids: [] },
    { type: "import", articles: [] },
  ])
    expect(() => parseArguments("reading:archive", ["default", action])).toThrow();
  for (const ids of [[], [id, id], ["invalid"]])
    expect(() => parseArguments("reading:batch", ["default", ids, { type: "remove" }])).toThrow();
  expect(() =>
    parseArguments("reading:batch", ["default", [id], { type: "tag", tag: "a，b" }]),
  ).toThrow();
  expect(() => parseArguments("reading:refresh", ["default", 1, url, id, "body"])).toThrow();
});
