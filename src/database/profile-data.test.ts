import { expect, test } from "vitest";
import { RecordStore } from "./record-store.ts";
import { importProfileData } from "./profile-data.ts";

test("legacy profile data migrates once and unowned works and bookmarks stay in the original database", async () => {
  const source = new RecordStore(":memory:", undefined, { adapters: [] });
  const target = new RecordStore(":memory:", undefined, { adapters: [] });
  await source.init();
  await target.init();
  try {
    const { id } = source.createProfile("工作");
    const url = "https://example.test/work";
    source.writeBrowserData(id, "history", [{ url }]);
    source.addBookmark({ url, title: "默认" });
    source.addWatchlist({ domain: "example.test", label: "测试", color: "#fff" });
    source.recordVisit({
      url,
      domain: "example.test",
      matchedRule: "example.test",
      title: "Test",
      timestamp: Date.now(),
      tabId: 1,
    });
    const job = source.startDownload({ profileId: id, url });
    source.finishDownload(job.id, "completed");
    expect(source.getDownloads()).toEqual([]);
    source.clearDownloads();
    importProfileData(source, target, id);
    expect(target.getDownloads(10, id)[0].id).toBe(job.id);
    expect(target.getBookmarks()).toEqual([]);
    expect(target.getAllRecords()).toEqual([]);
    expect(source.getAllRecords()).toHaveLength(1);
    expect(target.readBrowserData(id, "history", [])).toEqual([{ url }]);
    target.clearDownloads(id);
    target.writeBrowserData(id, "history", []);
    importProfileData(source, target, id);
    expect(target.getDownloads(10, id)).toEqual([]);
    expect(target.readBrowserData(id, "history", [])).toEqual([]);
  } finally {
    source.close();
    target.close();
  }
});
