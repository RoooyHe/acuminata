// 浏览器基础三件套：书签、下载、Profile。只用各自的表。
import assert from "assert";
import { test } from "vitest";
import { openDatabase } from "./db.ts";
import { BookmarkStore } from "./bookmarks.ts";
import { DownloadStore } from "./downloads.ts";
import { ProfileStore, DEFAULT_PROFILE_ID } from "./profiles.ts";

async function run() {
  const db = await openDatabase(":memory:");
  db.migrate();

  // ── 书签 ──
  const events: string[] = [];
  const bookmarks = new BookmarkStore(db, (type: string) => events.push(type));
  assert.strictEqual(bookmarks.list().length, 0, "空库没有书签");
  const first = bookmarks.add({ url: "https://bilibili.com/v/1", title: "B站" });
  assert.strictEqual(bookmarks.list().length, 1);
  assert.strictEqual(bookmarks.findByUrl("https://bilibili.com/v/1")?.id, first.id);
  // 重复收藏同一个地址 = 更新标题，不多出一条。
  bookmarks.add({ url: "https://bilibili.com/v/1", title: "B站（改名）" });
  assert.strictEqual(bookmarks.list().length, 1, "同一地址不重复");
  assert.strictEqual(bookmarks.list()[0].title, "B站（改名）");
  // 文件夹是另一摞。
  bookmarks.add({ url: "https://bilibili.com/v/1", title: "B站", folder: "稍后看" });
  assert.strictEqual(bookmarks.list("").length, 1, "书签栏只有一条");
  assert.strictEqual(bookmarks.list("稍后看").length, 1, "文件夹里一条");
  bookmarks.remove(first.id);
  assert.strictEqual(bookmarks.list("").length, 0, "删掉了");
  assert.ok(events.includes("bookmarksUpdated"), "改动会广播");

  // ── 下载 ──
  const downloads = new DownloadStore(db, () => {});
  const job = downloads.start({
    url: "https://example.com/a.mp4",
    filename: "a.mp4",
    totalBytes: 100,
  });
  assert.strictEqual(job.state, "in-progress");
  downloads.progress(job.id, 40);
  assert.strictEqual(downloads.list()[0].receivedBytes, 40, "进度落库");
  downloads.finish(job.id, "completed", { savePath: "/tmp/a.mp4" });
  const done = downloads.list()[0];
  assert.strictEqual(done.state, "completed");
  assert.strictEqual(done.savePath, "/tmp/a.mp4");
  assert.ok(done.finishedAt > 0, "终态带完成时间");
  downloads.start({ url: "https://example.com/pending" });
  downloads.clear();
  assert.strictEqual(downloads.list()[0].state, "in-progress");
  downloads.interruptPending();
  assert.strictEqual(downloads.list()[0].state, "interrupted");
  downloads.clear();
  assert.strictEqual(downloads.list().length, 0, "清空");

  // ── Profile ──
  const profiles = new ProfileStore(db, () => {});
  profiles.seedDefaults();
  assert.strictEqual(profiles.list().length, 1, "首次启动给一个默认 Profile");
  assert.strictEqual(profiles.list()[0].id, DEFAULT_PROFILE_ID);
  // 默认 Profile 沿用历史 partition：老用户的 Cookie 还在。
  assert.strictEqual(profiles.list()[0].partition, "persist:acuminata");
  const work = profiles.create("工作");
  assert.strictEqual(profiles.list().length, 2);
  assert.notStrictEqual(work.partition, "persist:acuminata", "新 Profile 是另一个 session");
  assert.strictEqual(profiles.remove(DEFAULT_PROFILE_ID), false, "默认 Profile 删不掉");
  assert.strictEqual(profiles.remove(work.id), true);
  assert.strictEqual(profiles.list().length, 1);

  console.log("browser basics store tests passed");
}

test("browser basics store", run);
