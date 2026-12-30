import { app, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { load } from "js-yaml";
import type { DesktopStatus } from "../../shared/desktop.ts";

export function createDesktop(changed: () => void) {
  const windows = process.platform === "win32";
  let update: DesktopStatus["update"] = "disabled";
  function set(value: DesktopStatus["update"]) {
    update = value;
    changed();
  }
  function status(): DesktopStatus {
    return {
      windows,
      installed: app.isPackaged,
      version: app.getVersion(),
      update,
      isDefault:
        windows && ["http", "https"].every((protocol) => app.isDefaultProtocolClient(protocol)),
    };
  }
  // 仅允许带发布者签名校验的 NSIS 安装版访问正式更新源。
  function signedFeed() {
    if (!windows || !app.isPackaged) return false;
    try {
      const config = load(
        fs.readFileSync(path.join(process.resourcesPath, "app-update.yml"), "utf8"),
      ) as any;
      return (
        config?.provider === "github" &&
        config.owner === "RoooyHe" &&
        config.repo === "acuminata" &&
        [config.publisherName].flat().some((name) => typeof name === "string" && name.trim())
      );
    } catch {
      return false;
    }
  }
  async function check() {
    if (!["ready", "current", "failed"].includes(update)) return;
    set("checking");
    try {
      const { autoUpdater } = (await import("electron-updater")).default;
      const result = await autoUpdater.checkForUpdates();
      if (!result) set("failed");
      else if (result.downloadPromise) await result.downloadPromise;
    } catch {
      set("failed");
    }
  }
  async function start() {
    if (!signedFeed()) return;
    const { autoUpdater } = (await import("electron-updater")).default;
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.on("error", () => set("failed"));
    autoUpdater.on("update-not-available", () => set("current"));
    autoUpdater.on("update-available", () => set("downloading"));
    autoUpdater.on("update-downloaded", () => set("downloaded"));
    set("ready");
    void check();
    setInterval(check, 6 * 3600000).unref();
  }
  return {
    start,
    check,
    status,
    async defaults() {
      if (!windows || !app.isPackaged) throw new Error("请先安装 Windows 版本");
      await shell.openExternal("ms-settings:defaultapps");
    },
  };
}
