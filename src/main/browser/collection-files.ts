import { dialog, type BrowserWindow } from "electron";
import { open, writeFile } from "node:fs/promises";
import { fileLimit, parseCollections, serializeCollections } from "./collection-json.ts";
import type { TabCollection, CollectionFile } from "../../shared/tab-workspace.ts";

const filters = [{ name: "Acuminata 网页集合", extensions: ["json"] }];
export function collectionFiles(
  window: BrowserWindow,
  browser: {
    collections: (profile: string) => TabCollection[];
    importCollections: (profile: string, entries: Omit<TabCollection, "id">[]) => number;
  },
  live: () => boolean,
) {
  function check() {
    if (!live() || window.isDestroyed()) throw new Error("用户已切换，请重试");
  }
  return async (profile: string, action: CollectionFile) => {
    check();
    if (action.type === "export") {
      const { canceled, filePath } = await dialog.showSaveDialog(window, {
        filters,
        defaultPath: "Acuminata-collections.json",
      });
      if (canceled || !filePath) return null;
      check();
      const entries = browser.collections(profile).filter((e) => !action.id || e.id === action.id);
      if (!entries.length) throw new Error("没有可以导出的集合");
      await writeFile(filePath, serializeCollections(entries), "utf8");
      return entries.length;
    }
    const { canceled, filePaths } = await dialog.showOpenDialog(window, {
      filters,
      properties: ["openFile"],
    });
    if (canceled || !filePaths.length) return null;
    check();
    const file = await open(filePaths[0], "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > fileLimit) throw new Error("请选择 16 MB 以内的集合文件");
      const entries = parseCollections(await file.readFile("utf8"));
      check();
      return browser.importCollections(profile, entries);
    } finally {
      await file.close();
    }
  };
}
