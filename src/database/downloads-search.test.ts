import { expect, test, vi } from "vitest";
import { RecordStore } from "./record-store.ts";
import { downloadPageSize } from "../shared/browser-search.ts";
test("按用户分页搜索全部下载，超过最近 500 条的任务仍可精确定位", async () => {
  const store = new RecordStore(":memory:", vi.fn(), { adapters: [] });
  await store.init();
  try {
    const url = "https://files.test/report";
    const clock = vi.spyOn(Date, "now");
    try {
      clock.mockReturnValue(10);
      store.startDownload({
        url,
        filename: "第一份_%报表",
        savePath: "C:/归档/x.pdf",
        profileId: "one",
      });
      const first = store.getDownloads(1, "one")[0];
      store.finishDownload(first.id, "completed");
      clock.mockReturnValue(20);
      for (let i = 0; i < 501; i++)
        store.startDownload({ url, filename: "report-" + i, profileId: "one" });
      store.startDownload({ url, filename: "第一份_%报表", profileId: "two" });
      expect(store.getDownloads(500, "one").some((r) => r.id === first.id)).toBe(false);
      expect(store.getDownload(first.id, "one").state).toBe("completed");
      expect(store.getDownload(first.id, "two")).toBeUndefined();
      expect(store.searchDownloads("one", "_%", 0).items.map((row) => row.id)).toEqual([first.id]);
      expect(store.searchDownloads("one", "归档", 0).total).toBe(1);
      const page = store.searchDownloads("one", "FILES.TEST", 0);
      const next = store.searchDownloads("one", "FILES.TEST", 1);
      expect(page.total).toBe(502);
      expect(page.items).toHaveLength(downloadPageSize);
      expect(new Set([...page.items, ...next.items].map((r) => r.id)).size).toBe(
        downloadPageSize * 2,
      );
      expect(store.searchDownloads("two", "", 0).total).toBe(1);
    } finally {
      clock.mockRestore();
    }
  } finally {
    store.close();
  }
});
