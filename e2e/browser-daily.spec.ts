import { test, expect, _electron as electron } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import type { TabCommand } from "../src/shared/tab-command";

test("标签管理、网页查找、缩放、地址建议与书签迁移", async () => {
  const root = path.join(__dirname, "..");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-daily-"));
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<title>Page ${req.url}</title><p>Acuminata test</p><p>Acuminata again</p>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no server");
  const origin = `http://127.0.0.1:${address.port}`;
  const app = await electron.launch({
    args: [path.join(root, "out/main/index.js"), "--user-data-dir=" + path.join(dir, "profile")],
    cwd: root,
    env: {
      ...process.env,
      ACUMINATA_DB_PATH: path.join(dir, "tracker.db"),
      ACUMINATA_APP_ROOT: root,
      ACUMINATA_ADAPTER_DIR: path.join(dir, "adapters"),
      ACUMINATA_CLASH_DIR: path.join(dir, "clash"),
    },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector("body[data-app-ready='1']");
    const state = () => win.evaluate(() => window.electronAPI.getBrowserState());
    const command = (id: number, action: TabCommand) =>
      win.evaluate(({ id, action }) => window.electronAPI.browserTabCommand(id, action), {
        id,
        action,
      });
    const active = async () => {
      const s = await state();
      return s.tabs.find((t) => t.id === s.activeTabId)!;
    };
    const loaded = async (url: string) =>
      expect
        .poll(async () => {
          const t = await active();
          return !t.isLoading && t.url;
        })
        .toBe(url);
    const visit = async (path: string) => {
      await win.evaluate((url) => window.electronAPI.navigateBrowser(url), origin + path);
      await loaded(origin + path);
      return (await active()).id;
    };
    const shortcut = (keyCode: string, shift = false) =>
      app.evaluate(
        ({ BrowserWindow }, { keyCode, shift }) => {
          const shell = BrowserWindow.getAllWindows()[0].webContents;
          const modifiers: Electron.InputEvent["modifiers"] = [
            process.platform === "darwin" ? "meta" : "control",
          ];
          if (shift) modifiers.push("shift");
          shell.sendInputEvent({ type: "keyDown", keyCode, modifiers });
          shell.sendInputEvent({ type: "keyUp", keyCode });
        },
        { keyCode, shift },
      );
    win.setDefaultTimeout(5000);
    const first = await visit("/first");
    await shortcut("F");
    const find = win.locator("#browserFindInput");
    await find.fill("Acuminata");
    await expect.poll(async () => (await active()).find).toEqual({ current: 1, total: 2 });
    await find.press("Enter");
    await expect.poll(async () => (await active()).find).toEqual({ current: 2, total: 2 });
    await find.press("Shift+Enter");
    await expect.poll(async () => (await active()).find).toEqual({ current: 1, total: 2 });
    await find.fill("absent");
    await expect.poll(async () => (await active()).find?.total).toBe(0);
    await win.getByRole("button", { name: "放大", exact: true }).click();
    await expect.poll(async () => (await active()).zoom).toBe(110);
    const zoom = win.locator('#browserToolbar button[aria-label="页内查找与缩放"]');
    await expect(zoom).toHaveText("110%");
    await shortcut("0");
    await expect.poll(async () => (await active()).zoom).toBe(100);
    await expect(zoom).toHaveCount(0);
    await find.press("Escape");
    await expect(find).toHaveCount(0);
    await win.locator("#browserNewTab").click();
    const second = await visit("/second");
    await app.evaluate(({ Menu }) => {
      const build = Menu.buildFromTemplate;
      Menu.buildFromTemplate = (template) => {
        const menu = build(template);
        if (template[0]?.label === "固定标签页") {
          Menu.buildFromTemplate = build;
          menu.popup = () =>
            template[0].click!(menu.items[0], undefined, {} as Electron.KeyboardEvent);
        }
        return menu;
      };
    });
    await win.locator(`[data-tab-id="${second}"]`).click({ button: "right" });
    await expect.poll(async () => (await active()).pinned).toBe(true);
    await command(second, { type: "mute" });
    expect((await state()).tabs.map((t) => t.id)).toEqual([second, first]);
    expect(
      await app.evaluate(({ webContents }, id) => webContents.fromId(id)!.isAudioMuted(), second),
    ).toBe(true);
    await shortcut("A", true);
    const bar = win.locator("#browserAddress");
    await expect(bar).toHaveAttribute("placeholder", "搜索已打开的标签页");
    await bar.fill("first");
    await bar.press("Enter");
    await expect.poll(async () => (await active()).id).toBe(first);
    await command(first, { type: "duplicate" });
    await loaded(origin + "/first");
    const third = (await active()).id;
    expect(third).not.toBe(first);
    await win.locator(`[data-tab-id="${third}"]`).dragTo(win.locator(`[data-tab-id="${first}"]`));
    await expect
      .poll(async () => (await state()).tabs.map((t) => t.id))
      .toEqual([second, third, first]);
    await command(third, { type: "closeOthers" });
    expect((await state()).tabs.map((t) => t.id)).toEqual([second, third]);
    await shortcut("T", true);
    await expect.poll(async () => (await state()).tabs.length).toBe(3);
    await loaded(origin + "/first");
    await command(second, { type: "closeRight" });
    expect((await state()).tabs.map((t) => t.id)).toEqual([second]);
    const other = await win.evaluate(() => window.electronAPI.createProfile("Other"));
    await win.evaluate((id) => window.electronAPI.switchProfile(id), other.id);
    await command((await active()).id, { type: "reopen" });
    expect((await active()).url).toBe("");
    await win.evaluate(() => window.electronAPI.switchProfile("default"));
    await loaded(origin + "/second");
    expect(await active()).toMatchObject({ pinned: true, muted: true });
    await bar.fill("first");
    await expect(win.getByRole("option", { name: /历史.*first/ })).toBeVisible();
    await bar.press("ArrowDown");
    await bar.press("Enter");
    await loaded(origin + "/first");
    const source = path.join(dir, "import.html"),
      target = path.join(dir, "output.html");
    fs.writeFileSync(
      source,
      `<DL><DT><H3>工作</H3><DL><DT><A HREF="${origin}/notes">笔记</A></DL></DL>`,
    );
    await app.evaluate(
      ({ dialog }, { source, target }) => {
        Object.assign(dialog, {
          showOpenDialog: async () => ({ filePaths: [source], canceled: false }),
          showSaveDialog: async () => ({ filePath: target, canceled: false }),
        });
      },
      { source, target },
    );
    await shortcut("O", true);
    await win.getByRole("button", { name: "导入 HTML" }).click();
    const row = win.locator("#bookmarksContainer [data-bookmark-id]").first();
    await expect(row).toContainText("工作");
    await row.getByText("编辑").click();
    await row.getByLabel("书签标题").fill("我的笔记");
    await row.getByLabel("书签文件夹").fill("");
    await row.getByText("保存").click();
    await expect(win.locator("#browserBookmarkBar")).toContainText("我的笔记");
    await win.getByRole("button", { name: "导出全部" }).click();
    await expect
      .poll(() => fs.existsSync(target) && fs.readFileSync(target, "utf8"))
      .toContain("我的笔记");
    await win.locator("#browserSettings").click();
    await bar.fill("我的笔记");
    await expect(win.getByRole("option", { name: /书签.*我的笔记/ })).toBeVisible();
    await bar.press("Escape");
    await command((await active()).id, { type: "duplicate" });
    await loaded(origin + "/first");
    await win.evaluate((id) => window.electronAPI.closeBrowserTab(id), (await active()).id);
    await win.evaluate(() => window.electronAPI.clearBrowserData("default", "history", 0));
    await command((await active()).id, { type: "reopen" });
    expect((await state()).tabs).toHaveLength(1);
  } finally {
    await app.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
