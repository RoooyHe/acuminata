import { describe, expect, it } from "vitest";
import { destination, newTabTiles, searchUrl } from "./newtab-model";

const visit = (url: string, visits = 1) => ({ url, visits });

describe("newTabTiles", () => {
  it("按普通网页访问次数排行并归并同源页面", () => {
    const tiles = newTabTiles([
      visit("https://a.test/"),
      visit("https://b.test/page", 3),
      visit("https://b.test/other"),
    ]);
    expect(tiles).toEqual([
      { host: "b.test", url: "https://b.test" },
      { host: "a.test", url: "https://a.test" },
    ]);
  });

  it("同访问次数时按最近访问顺序，并保持本机地址的协议和端口", () => {
    const tiles = newTabTiles(
      [
        visit("http://127.0.0.1:8000/one"),
        visit("https://b.test"),
        visit("http://127.0.0.1:8001/two"),
      ],
      2,
    );
    expect(tiles.map((tile) => tile.url)).toEqual(["http://127.0.0.1:8000", "https://b.test"]);
  });
});

describe("searchUrl", () => {
  it("地址栏和新标签页对自定义查询编码，输入网址保持直达", () => {
    const engines = [
      { id: "test", name: "搜索", template: "https://search.test/find?q=%s&lang=zh" },
    ];
    expect(destination("a / b&c", "test", engines)).toBe(
      "https://search.test/find?q=a%20%2F%20b%26c&lang=zh",
    );
    expect(destination("example.com", "test", engines)).toBe("example.com");
  });
  it("按引擎拼地址并转义", () => {
    expect(searchUrl("google", "a b&c")).toBe("https://www.google.com/search?q=a%20b%26c");
    expect(searchUrl("yandex", "中文")).toBe("https://yandex.com/search/?text=%E4%B8%AD%E6%96%87");
    expect(searchUrl("bing", " x ")).toBe("https://www.bing.com/search?q=x");
  });

  it("没听过的引擎用默认的，空词不发请求", () => {
    expect(searchUrl("baidu", "x")).toBe("https://yandex.com/search/?text=x");
    expect(searchUrl("google", "   ")).toBe("");
  });
});

it("地址直达、关键词搜索、非网页协议留给内核拒绝", () => {
  for (const url of [
    "localhost:8888/a",
    "example.org/path",
    "https://a.test",
    "file:///local",
    "127.0.0.1:80",
    "[::1]:80",
    "例子.中国",
  ])
    expect(destination(url, "bing")).toBe(url);
  expect(destination("天气 上海", "bing")).toBe(searchUrl("bing", "天气 上海"));
  expect(destination("  ", "bing")).toBe("");
});
