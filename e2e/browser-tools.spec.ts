import { test, expect, _electron as electron } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import type { TabCommand } from "../src/shared/tab-command";

test("阅读翻译、打印和 PDF、标签休眠、快捷键与下载控制", async () => {
  const root = path.join(__dirname, "..");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-tools-"));
  const pdf = path.join(dir, "paper.pdf");
  let downloads = 0;
  const translations: string[] = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/api/chat") {
      let body = "";
      req.on("data", (chunk) => (body += chunk));
      req.on("end", () => {
        translations.push(body);
        res.end(JSON.stringify({ message: { content: "本地测试译文" } }));
      });
      return;
    }
    if (req.url === "/paper.pdf") {
      res.setHeader("Content-Type", "application/pdf");
      res.end(fs.readFileSync(pdf));
      return;
    }
    if (req.url === "/download") {
      downloads++;
      res.writeHead(200, {
        "Content-Disposition": "attachment; filename=test.bin",
        "Content-Length": 1048576,
        "Content-Type": "application/octet-stream",
      });
      if (downloads === 1) {
        const timer = setInterval(() => res.write(Buffer.alloc(1024)), 40);
        res.on("close", () => clearInterval(timer));
      } else res.end(Buffer.alloc(1048576));
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      `<title>Page ${req.url}</title><article><p>Acuminata test</p><p>Acuminata again</p><form>Excluded<input value="draft"></form><p hidden>Invisible</p></article>`,
    );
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
    win.setDefaultTimeout(6500);
    const first = await visit("/article");
    await win.evaluate(
      (endpoint) =>
        window.electronAPI.setAiConfig({
          provider: "ollama",
          model: "fixture",
          apiKey: "",
          endpoint,
        }),
      origin,
    );
    await app.evaluate(({ dialog }, pdf) => {
      Object.assign(dialog, {
        showMessageBox: async () => ({ response: 0 }),
        showSaveDialog: async () => ({ filePath: pdf, canceled: false }),
        showOpenDialog: async () => ({ filePaths: [pdf], canceled: false }),
      });
    }, pdf);
    await win.getByRole("button", { name: "网页工具", exact: true }).click();
    await win.getByText("阅读与翻译", { exact: true }).click();
    const reader = win.locator("#article-reader");
    await expect(reader).toContainText("Acuminata test");
    await expect(reader).not.toContainText(/Excluded|Invisible|draft/);
    await command(first, { type: "translate", language: "简体中文" });
    expect(translations).toHaveLength(0);
    await app.evaluate(({ dialog }) => {
      Object.assign(dialog, { showMessageBox: async () => ({ response: 1 }) });
    });
    await reader.getByText("翻译正文").click();
    await expect(reader).toContainText("本地测试译文");
    expect(translations).toHaveLength(1);
    expect(translations[0]).not.toMatch(/Excluded|draft|Invisible|tools/);
    await reader.getByText("退出阅读").click();
    await expect(reader).toBeHidden();
    await command(first, { type: "savePdf" });
    expect(fs.readFileSync(pdf).subarray(0, 5).toString()).toBe("%PDF-");
    // 验证打印会请求系统确认，不向真实打印机发作业。
    await app.evaluate(({ webContents }, id) => {
      const wc = webContents.fromId(id)!;
      wc.print = (options, callback) => {
        if (options?.silent !== false) throw new Error("静默打印");
        callback?.(true, "");
      };
    }, first);
    await shortcut("P");
    await command(first, { type: "print" });
    await command(first, { type: "openPdf" });
    const embedded = async () =>
      app.evaluate(
        ({ webContents }, id) =>
          webContents.fromId(id)!.mainFrame.framesInSubtree.map((f) => f.url),
        (await active()).id,
      );
    const checkPdf = async () =>
      expect
        .poll(async () => {
          const frames = await embedded();
          return (
            frames.length >= 3 &&
            frames[1].startsWith("chrome-extension:") &&
            frames[0] === frames[2]
          );
        })
        .toBe(true);
    await expect.poll(async () => (await active()).pdf).toBe(true);
    await checkPdf();
    expect((await active()).title).toBe("paper.pdf");
    await win.evaluate(() => window.electronAPI.newBrowserTab());
    await visit("/paper.pdf");
    await checkPdf();
    expect(
      (await win.evaluate(() => window.electronAPI.getBrowserHistory())).some((e) =>
        e.url.startsWith("acuminata-pdf:"),
      ),
    ).toBe(false);
    await win.evaluate(() => window.electronAPI.newBrowserTab());
    const other = await visit("/other");
    // Playwright 的调试连接使所有 WebContents 报告正在捕获，单独模拟这两个标签退出捕获。
    await app.evaluate(
      ({ webContents }, ids) => {
        for (const id of ids) webContents.fromId(id)!.isBeingCaptured = () => false;
      },
      [first, other],
    );
    await command(first, { type: "sleep" });
    const asleep = (await state()).tabs[0];
    expect(asleep.sleeping).toBe(true);
    expect(asleep.id).not.toBe(first);
    expect(await app.evaluate(({ webContents }, id) => !!webContents.fromId(id), first)).toBe(
      false,
    );
    await app.evaluate(
      ({ webContents }, id) =>
        webContents.fromId(id)!.executeJavaScript('document.querySelector("input").value="edited"'),
      other,
    );
    const before = await win.evaluate(() => window.electronAPI.getBrowserHistory());
    await win.evaluate((id) => window.electronAPI.activateBrowserTab(id), asleep.id);
    await loaded(origin + "/article");
    await expect(command(other, { type: "sleep" })).rejects.toThrow();
    expect(await win.evaluate(() => window.electronAPI.getBrowserHistory())).toEqual(before);
    await win.locator("#browserSettings").click();
    await win
      .getByRole("navigation", { name: "设置分组" })
      .getByRole("button", { name: "浏览器", exact: true })
      .click();
    await expect
      .poll(async () =>
        win.evaluate(async () =>
          (await window.electronAPI.getTabMemory("default")).some((row) => row.workingSetKb > 0),
        ),
      )
      .toBe(true);
    await win.getByLabel("引擎名称").fill("Fixture");
    await win.getByLabel("搜索网址模板").fill("https://fixture.test/search?q=%s");
    await win.getByText("添加并使用", { exact: true }).click();
    await expect.poll(async () => (await state()).preferences.engines.length).toBe(1);
    await win.getByLabel("快捷键组合").fill("Ctrl+Shift+K");
    await win.getByText("保存快捷键", { exact: true }).click();
    await expect.poll(async () => (await state()).preferences.keys.reader).toBe("Ctrl+Shift+K");
    await win.getByLabel("启用鼠标手势").click();
    await expect.poll(async () => (await state()).preferences.gestures).toBe(true);
    await win.locator("#browserSettings").click();
    await shortcut("K", true);
    await expect(reader).toBeVisible();
    await reader.getByText("退出阅读").click();
    const count = (await state()).tabs.length;
    await app.evaluate(({ webContents }, id) => {
      const wc = webContents.fromId(id)!;
      wc.focus();
      wc.sendInputEvent({ type: "mouseDown", button: "right", x: 180, y: 230, clickCount: 1 });
      wc.sendInputEvent({ type: "mouseMove", x: 180, y: 120, modifiers: ["rightbuttondown"] });
      wc.sendInputEvent({ type: "mouseUp", button: "right", x: 180, y: 120, clickCount: 1 });
    }, asleep.id);
    await expect.poll(async () => (await state()).tabs.length).toBe(count + 1);
    await expect(win.locator("#newtabEngine")).toContainText("Fixture");
    await app.evaluate(
      ({ webContents }, { id, dir, url }) => {
        const wc = webContents.fromId(id)!;
        let index = 0;
        wc.session.on("will-download", (_, item) =>
          item.setSavePath(dir + "/download-" + ++index + ".bin"),
        );
        wc.downloadURL(url);
      },
      { id: asleep.id, dir, url: origin + "/download" },
    );
    const jobs = () => win.evaluate(() => window.electronAPI.getDownloads(100));
    await expect.poll(async () => !!(await jobs())[0]?.receivedBytes).toBe(true);
    await win.locator("#browserDownloads").click();
    const panel = win.locator("#downloadsContainer");
    await panel.getByRole("button", { name: "暂停", exact: true }).click();
    await expect(panel).toContainText("已暂停");
    await panel.getByText("继续", { exact: true }).click();
    await expect(panel).toContainText("下载中");
    await panel.getByText("取消", { exact: true }).click();
    await expect(panel).toContainText("已取消");
    await panel.getByText("重试", { exact: true }).click();
    await expect(panel).toContainText("已完成");
    expect(fs.statSync(path.join(dir, "download-2.bin")).size).toBe(1048576);
    await app.evaluate(({ shell }) => {
      Object.assign(shell, {
        showItemInFolder: (file: string) => {
          Object.assign(shell, { shownDownload: file });
        },
      });
    });
    await win.locator("#browserToolbar").getByRole("button", { name: "快速查找" }).click();
    const finder = win.locator("#quick");
    const query = finder.getByLabel("搜索本机内容");
    await query.fill("@下载 download-2.bin");
    await expect(finder.getByRole("option")).toHaveCount(1);
    await expect(finder.getByRole("option")).toContainText("已完成");
    await query.press("Enter");
    await expect
      .poll(() =>
        app.evaluate(({ shell }) =>
          (shell as typeof shell & { shownDownload?: string }).shownDownload?.replaceAll("\\", "/"),
        ),
      )
      .toBe(path.join(dir, "download-2.bin").replaceAll("\\", "/"));
    await query.fill("@下载 127.0.0.1");
    await expect(finder.getByRole("option")).toHaveCount(2);
    await finder.getByRole("option").filter({ hasText: "已取消" }).click({ button: "right" });
    await expect(finder.getByRole("button", { name: "重试下载" })).toBeVisible();
    const profile = await win.evaluate(() => window.electronAPI.createProfile("empty"));
    await win.evaluate((id) => window.electronAPI.switchProfile(id), profile.id);
    expect((await state()).preferences.engines).toEqual([]);
    expect(await jobs()).toHaveLength(0);
    expect(
      await win.evaluate((id) => window.electronAPI.searchDownloads(id, "", 0), profile.id),
    ).toEqual({ items: [], total: 0 });
    await win.evaluate(() => window.electronAPI.switchProfile("default"));
    expect((await state()).preferences.keys.reader).toBe("Ctrl+Shift+K");
  } finally {
    await app.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
