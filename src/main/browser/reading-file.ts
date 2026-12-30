import { dialog, type BrowserWindow } from "electron";
import { open, writeFile } from "node:fs/promises";
import { archiveBytes, parseReadingArchive, serializeReadingArchive } from "./reading-archive.ts";
import type { ReadingArchive } from "../../shared/reading-list.ts";
import { readingMarkdown } from "./reading-markdown.ts";
import type { RecordStore } from "../../database/record-store.ts";
export function readingArchiveFile(window: BrowserWindow, store: RecordStore, live: () => boolean) {
  const filters = [{ name: "Acuminata 稍后读", extensions: ["json"] }];
  function check() {
    if (!live() || window.isDestroyed()) throw new Error("用户已切换，请重试");
  }
  return async (action: ReadingArchive) => {
    check();
    if (action.type === "export") {
      const { filePath, canceled } = await dialog.showSaveDialog(window, {
        title: "导出稍后读备份",
        defaultPath: "Acuminata-reading.json",
        filters,
      });
      if (canceled || !filePath) return null;
      check();
      const { text, count } = serializeReadingArchive(store.readingEntries(action.ids));
      await writeFile(filePath, text, "utf8");
      return { count, skipped: 0 };
    }
    const { filePaths, canceled } = await dialog.showOpenDialog(window, {
      title: "导入稍后读备份",
      filters,
      properties: ["openFile"],
    });
    if (canceled || !filePaths.length) return null;
    check();
    const file = await open(filePaths[0], "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > archiveBytes)
        throw new Error("请使用 32 MB 以内的稍后读备份");
      const entries = parseReadingArchive(
        new TextDecoder("utf-8", { fatal: true }).decode(await file.readFile()),
      );
      check();
      return store.importReadingEntries(entries);
    } finally {
      await file.close();
    }
  };
}
export function readingFile(window: BrowserWindow, store: RecordStore, live: () => boolean) {
  return async (id: string) => {
    if (!live()) throw new Error("用户已切换");
    const { filePath, canceled } = await dialog.showSaveDialog(window, {
      title: "导出稍后读文章",
      defaultPath: "Acuminata-article.md",
      filters: [{ name: "Markdown", extensions: ["md"] }],
    });
    if (canceled || !filePath) return false;
    if (!live() || window.isDestroyed()) throw new Error("用户已切换，未导出");
    await writeFile(filePath, readingMarkdown(store.getReadingArticle(id)), "utf8");
    return true;
  };
}
