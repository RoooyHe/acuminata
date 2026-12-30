import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, expect, vi } from "vitest";
import { createDesktop } from "./desktop.ts";

vi.mock("electron", () => ({
  app: { isPackaged: true, getVersion: () => "1.0.0", isDefaultProtocolClient: () => false },
  shell: {},
}));
vi.mock("electron-updater", async () => ({
  default: {
    autoUpdater: Object.assign(new (await import("node:events")).EventEmitter(), {
      checkForUpdates: vi.fn(),
    }),
  },
}));

test.runIf(process.platform === "win32")(
  "unsigned packages stay offline and signed builds download on stable releases",
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-feed-"));
    const saved = Object.getOwnPropertyDescriptor(process, "resourcesPath");
    Object.defineProperty(process, "resourcesPath", { value: dir, configurable: true });
    vi.useFakeTimers();
    try {
      const desktop = createDesktop(() => {});
      const config = { provider: "github", owner: "RoooyHe", repo: "acuminata" };
      const file = path.join(dir, "app-update.yml");
      fs.writeFileSync(file, JSON.stringify(config));
      await desktop.start();
      expect(desktop.status().update).toBe("disabled");
      const updater = (await import("electron-updater")).default.autoUpdater;
      expect(updater).toBeInstanceOf(EventEmitter);
      vi.mocked(updater.checkForUpdates).mockImplementation(async () => {
        const events: EventEmitter = updater;
        events.emit("update-available");
        events.emit("update-downloaded");
        return {} as any;
      });
      fs.writeFileSync(file, JSON.stringify({ ...config, publisherName: ["Fixture"] }));
      await desktop.start();
      await vi.advanceTimersByTimeAsync(1);
      expect(updater.checkForUpdates).toHaveBeenCalledOnce();
      expect(updater.autoInstallOnAppQuit).toBe(true);
      expect(updater.allowPrerelease).toBe(false);
      expect(desktop.status().update).toBe("downloaded");
      await desktop.check();
      expect(updater.checkForUpdates).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      if (saved) Object.defineProperty(process, "resourcesPath", saved);
      else Reflect.deleteProperty(process, "resourcesPath");
      fs.rmSync(dir, { recursive: true, force: true });
    }
  },
);
