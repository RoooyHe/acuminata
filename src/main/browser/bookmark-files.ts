import { dialog, type BrowserWindow } from "electron";
import { open, writeFile } from "node:fs/promises";
import type { RecordStore } from "../../database/record-store.ts";
import { parseBookmarks, exportBookmarks, webUrl } from "./bookmark-html.ts";

const filters = [{ name: "HTML 书签", extensions: ["html", "htm"] }];
export function bookmarkFiles(window: BrowserWindow, store: RecordStore, live: () => boolean) {
  const check = () => {
    if (!live()) throw new Error("用户已切换，请重试");
  };
  return async (action: "import" | "export") => {
    check();
    if (action === "export") {
      const { canceled, filePath } = await dialog.showSaveDialog(window, {
        filters,
        defaultPath: "Acuminata-bookmarks.html",
      });
      if (canceled || !filePath) return null;
      check();
      const rows = store.getBookmarks();
      await writeFile(filePath, exportBookmarks(rows), "utf8");
      const count = rows.filter((row) => webUrl(row.url)).length;
      return { count, skipped: rows.length - count };
    }
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      filters,
      properties: ["openFile"],
    });
    if (canceled || !filePaths.length) return null;
    const file = await open(filePaths[0], "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
        throw new Error("请选择 16 MB 以内的 HTML 书签文件");
      const html = await file.readFile("utf8");
      check();
      const { entries, skipped } = parseBookmarks(html);
      if (!entries.length) throw new Error("未找到可导入的 HTTP 或 HTTPS 书签");
      const count = store.importBookmarks(entries);
      return { count, skipped: skipped + entries.length - count };
    } finally {
      await file.close();
    }
  };
}
