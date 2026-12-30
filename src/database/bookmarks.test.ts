import { test, expect } from "vitest";
import { RecordStore } from "./record-store.ts";

test("批量导入保留同目录原书签，移动时检查冲突", async () => {
  const store = new RecordStore(":memory:", undefined, { adapters: [] });
  await store.init();
  try {
    const url = "https://example.test/";
    const original = store.addBookmark({ url, title: "原始" });
    const entry = { url, title: "导入", folder: "工作" };
    expect(store.importBookmarks([{ ...entry, folder: "" }, entry, entry])).toBe(1);
    expect(store.importBookmarks([entry])).toBe(0);
    expect(store.getBookmarks("")[0].title).toBe("原始");
    expect(() => store.updateBookmark(original.id, "迁移", "工作")).toThrow("已有");
    store.updateBookmark(original.id, "新标题", "学习");
    expect(store.getBookmarks("学习")[0]).toMatchObject({ id: original.id, title: "新标题", url });
    expect(store.getBookmarks("")).toEqual([]);
  } finally {
    store.close();
  }
});
