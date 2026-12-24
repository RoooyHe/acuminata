import { test, expect, _electron as electron, type ElectronApplication } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("单分类同步范围可持久化且不自动开启采集", async () => {
  const root = path.join(__dirname, "..");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-scope-"));
  let app: ElectronApplication | undefined;
  async function open() {
    app = await electron.launch({
      args: [path.join(root, "out/main/index.js"), "--user-data-dir=" + path.join(dir, "profile")],
      timeout: 12000,
      cwd: root,
      env: {
        ...process.env,
        ACUMINATA_DB_PATH: path.join(dir, "tracker.db"),
        ACUMINATA_APP_ROOT: root,
        ACUMINATA_CLASH_DIR: path.join(dir, "clash"),
        ACUMINATA_ADAPTER_DIR: path.join(dir, "adapters"),
      },
    });
    const win = await app.firstWindow({ timeout: 10000 });
    win.setDefaultTimeout(6500);
    await win.waitForSelector("body[data-app-ready='1']");
    await win.evaluate(() => (window as any).electronAPI.setBrowserMode("settings"));
    await win.locator('[data-target="center"]').press("Enter");
    return win;
  }
  try {
    const first = await open();
    await first.getByRole("button", { name: "登记后先选分类" }).press("Enter");
    const select = first.locator("#center").getByRole("combobox", { name: "同步范围" });
    await select.press("Enter");
    await first.getByRole("option", { name: "国产视频", exact: true }).press("Enter");
    await expect(select).toHaveText("国产视频");
    await expect(first.locator("#center tbody tr")).toHaveCount(1);
    await expect(first.locator("#center")).toContainText("同步已关闭");
    await first.getByRole("button", { name: "标签整理", exact: true }).press("Enter");
    await expect(first.locator("#center")).toContainText("多选时只显示同时符合的作品");
    await expect(first.locator("#center")).toContainText("这个分组暂无标签");
    await expect(first.locator("#center")).toContainText("本地分词");
    await expect(first.locator("#center")).toContainText("MiniMax-M4 全站标签清洗");
    const status = await first.evaluate(() =>
      (window as any).electronAPI.metadataControl("tagsStatus"),
    );
    expect(status).toMatchObject({ model: "MiniMax-M4", enabled: false, pending: 0 });
    await app!.close();
    app = undefined;
    const second = await open();
    const again = second.locator("#center").getByRole("combobox", { name: "同步范围" });
    await expect(again).toHaveText("国产视频");
    await again.press("Enter");
    await second.getByRole("option", { name: "全部分类", exact: true }).press("Enter");
    await expect(second.locator("#center tbody tr")).toHaveCount(8);
  } finally {
    await app?.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
