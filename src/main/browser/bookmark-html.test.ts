import { test, expect } from "vitest";
import { parseBookmarks, exportBookmarks } from "./bookmark-html.ts";

test("HTML 书签保留多层路径和特殊字符，不执行或导入非网页链接", () => {
  const bar = { title: '<文字> " &', url: "https://site.test/?a=1&b=2", folder: "" };
  const nested = { title: "文档", url: "https://example.test/docs", folder: "学习/文档" };
  const sibling = { title: "工具", url: "http://example.test/", folder: "工具" };
  const html = exportBookmarks([bar, nested, sibling]);
  expect(html).not.toContain("<文字>");
  expect(parseBookmarks(html)).toEqual({ entries: [bar, nested, sibling], skipped: 0 });
  const dirty = parseBookmarks(`<DL><p><DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
  <DL><p><DT><A HREF="file:///x">local</A><DT><A HREF="javascript:void(0)">script</A>
  <DT><A HREF="https://name@site.test/">user</A><DT><A HREF="https://example.test">Example</A></DL><p></DL>`);
  expect(dirty).toEqual({
    entries: [{ url: "https://example.test/", title: "Example", folder: "" }],
    skipped: 3,
  });
});
