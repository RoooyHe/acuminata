import { expect, test } from "vitest";
import { suggestions } from "./suggestions.ts";

test("本地建议优先切换标签，跳过不支持的地址和重复建议", () => {
  const page = { url: "https://example.test/a", title: "Example" };
  const book = { ...page, url: "https://example.test/b" };
  const tabs = [
    { ...page, id: 1 },
    { ...page, id: 2 },
    { ...page, id: 3 },
  ];
  const bookmarks = [
    page,
    book,
    { ...page, url: "javascript:void(0)" },
    { ...page, url: "http://[" },
  ];
  const history = [page, book, { ...page, url: "https://example.test/c" }];
  expect(
    suggestions("EXAMPLE", false, 1, tabs, bookmarks, history).map((s) => [s.kind, s.url]),
  ).toEqual([
    ["标签页", page.url],
    ["书签", book.url],
    ["历史", history[2].url],
  ]);
  expect(suggestions("", true, 1, tabs, bookmarks, history).map((s) => s.tabId)).toEqual([2, 3]);
  expect(suggestions("", false, 1, tabs, bookmarks, history)).toEqual([]);
});
