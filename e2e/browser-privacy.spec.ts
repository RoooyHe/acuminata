import { test, expect, _electron as electron } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";

test("普通页隔离、离开确认、延迟恢复和按用户清理", async () => {
  const root = path.join(__dirname, "..");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-privacy-"));
  const requests: string[] = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url || "");
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(`<title>Document ${req.url}</title>
      <p>Fixture article</p>
      <button aria-disabled="true" onclick="window.clicked=true">Continue</button>
      <script>
        const button = document.querySelector("button");
        setTimeout(() => button.setAttribute("aria-disabled", "false"), 5);
        window.originalTimer = String(window.setInterval).includes("[native code]");
      </script>`);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing address");
  const origin = `http://127.0.0.1:${address.port}`;
  const app = await electron.launch({
    args: [path.join(root, "out/main/index.js"), `--user-data-dir=${path.join(dir, "profile")}`],
    cwd: root,
    env: {
      ...process.env,
      ACUMINATA_DB_PATH: path.join(dir, "tracker.db"),
      ACUMINATA_APP_ROOT: root,
      ACUMINATA_CLASH_DIR: path.join(dir, "clash"),
      ACUMINATA_ADAPTER_DIR: path.join(dir, "adapters"),
    },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector("body[data-app-ready='1']");
    const state = () => win.evaluate(() => window.electronAPI.getBrowserState());
    const history = () => win.evaluate(() => window.electronAPI.getBrowserHistory());
    const records = () => win.evaluate(() => window.electronAPI.getRecords());
    const loaded = async (url: string) => {
      await expect
        .poll(async () => {
          const s = await state();
          const tab = s.tabs.find((t) => t.id === s.activeTabId);
          return tab?.url === url && !tab.isLoading && !!tab.recordId;
        })
        .toBe(true);
    };
    await win.evaluate(async (origin) => {
      await window.electronAPI.addToWatchlist({
        domain: "127.0.0.1",
        label: "Local",
        color: "#fff",
      });
      await window.electronAPI.navigateBrowser(origin + "/one");
    }, origin);
    await loaded(origin + "/one");
    await win.evaluate(async (url) => {
      await window.electronAPI.newBrowserTab();
      await window.electronAPI.navigateBrowser(url);
    }, origin + "/two");
    await loaded(origin + "/two");
    const before = await state();
    const doc = await app.evaluate(async ({ webContents, dialog }, id) => {
      const tab = webContents.fromId(id)!;
      dialog.showMessageBoxSync = () => 0;
      return tab.executeJavaScript(
        `(() => {
        localStorage.setItem("draft", "original");
        document.cookie = "fixture=present";
        window.onbeforeunload = (event) => { event.preventDefault(); event.returnValue = "stay"; };
        return [window.originalTimer, !!window.clicked, typeof window.electronAPI, typeof require];
      })()`,
        true,
      );
    }, before.activeTabId);
    expect(doc).toEqual([true, false, "undefined", "undefined"]);
    const profile = await win.evaluate(() => window.electronAPI.createProfile("Other"));
    await win.evaluate((id) => window.electronAPI.closeBrowserTab(id), before.activeTabId);
    expect((await state()).activeTabId).toBe(before.activeTabId);
    await win.evaluate((id) => window.electronAPI.switchProfile(id), profile.id);
    expect((await state()).profileId).toBe("default");
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1;
    });
    const visits = await records();
    const entries = await history();
    await win.evaluate((url) => window.electronAPI.addBookmark(url, "Default only", ""), origin);
    await win.evaluate((id) => window.electronAPI.switchProfile(id), profile.id);
    expect((await state()).profileId).toBe(profile.id);
    expect(await records()).toEqual([]);
    expect(await win.evaluate(() => window.electronAPI.getBookmarks(""))).toEqual([]);
    await win.evaluate((url) => window.electronAPI.addBookmark(url, "Other only", ""), origin);
    expect(await history()).toEqual([]);
    await expect(
      win.evaluate(() => window.electronAPI.clearBrowserData("default", "history", 0)),
    ).rejects.toThrow();
    requests.length = 0;
    await win.evaluate(() => window.electronAPI.switchProfile("default"));
    expect(
      (await win.evaluate(() => window.electronAPI.getBookmarks(""))).map((b) => b.title),
    ).toEqual(["Default only"]);
    await loaded(origin + "/two");
    expect(requests).not.toContain("/one");
    await win.evaluate(async () => {
      const state = await window.electronAPI.getBrowserState();
      await window.electronAPI.activateBrowserTab(state.tabs[0].id);
    });
    await loaded(origin + "/one");
    expect(await records()).toEqual(visits);
    expect(await history()).toEqual(entries);
    for (let i = 0; i < 2; i++) {
      const opened = app.waitForEvent("window");
      await win.getByRole("button", { name: "网页工具", exact: true }).click();
      await win.locator("#browserPrivate").click();
      const incognito = await opened;
      await expect(incognito.getByRole("heading", { name: "隐私浏览" })).toBeVisible();
      expect(
        await incognito.evaluate(() => [
          typeof window.electronAPI.organizeTabs,
          typeof window.electronAPI.getTabCollections,
          typeof window.electronAPI.tabCollectionFile,
          typeof window.electronAPI.getReadingList,
          typeof window.electronAPI.getReadingArticle,
          typeof window.electronAPI.saveReadingArticle,
          typeof window.electronAPI.editReadingArticle,
          typeof window.electronAPI.exportReadingArticle,
          typeof window.electronAPI.refreshReadingArticle,
          typeof window.electronAPI.batchReadingArticles,
          typeof window.electronAPI.readingArchiveFile,
          typeof window.electronAPI.openBrowserResult,
          typeof window.electronAPI.searchDownloads,
        ]),
      ).toEqual(Array(13).fill("undefined"));
      await expect(incognito.getByText("稍后读")).toHaveCount(0);
      await expect(incognito.getByText("标签管理")).toHaveCount(0);
      await expect(incognito.getByRole("button", { name: "快速查找" })).toHaveCount(0);
      const more = incognito.getByRole("button", { name: "网页工具", exact: true });
      await more.click();
      await expect(incognito.locator("#browserTools")).toBeVisible();
      await expect(
        incognito.locator("#browserPrivate, #browserHistory, #browserProfile"),
      ).toHaveCount(0);
      await expect(incognito.getByText("加入稍后读")).toHaveCount(0);
      await more.click();
      await app.evaluate(({ BrowserWindow }) => {
        const shell = BrowserWindow.getAllWindows().find((w) =>
          w.webContents.getURL().includes("?private"),
        )!.webContents;
        const modifiers: Electron.InputEvent["modifiers"] = [
          process.platform === "darwin" ? "meta" : "control",
        ];
        shell.sendInputEvent({ type: "keyDown", keyCode: "K", modifiers });
        shell.sendInputEvent({ type: "keyUp", keyCode: "K", modifiers });
      });
      await expect(incognito.locator("#browserAddress")).toHaveAttribute(
        "placeholder",
        "搜索已打开的标签页",
      );
      await incognito.locator("#browserAddress").fill("Default only");
      await incognito.locator("#browserAddress").press("Enter");
      await expect(incognito.locator("#address-options")).toHaveText("没有匹配的其他标签页");
      await expect(incognito.locator("#quick")).toHaveCount(0);
      await incognito.locator("#browserAddress").press("Escape");
      expect(await incognito.evaluate(() => typeof window.electronAPI.getRecords)).toBe(
        "undefined",
      );
      const url = origin + "/private";
      expect(await incognito.evaluate(() => typeof window.electronAPI.bookmarkFile)).toBe(
        "undefined",
      );
      await incognito.locator("#browserAddress").fill("Default only");
      await expect(incognito.locator("#address-options")).toHaveCount(0);
      await incognito.evaluate(async () => {
        const api = window.electronAPI;
        const { activeTabId } = await api.getBrowserState();
        await api.browserTabCommand(activeTabId, { type: "reopen" });
      });
      await expect(incognito.locator("[data-tab-id]")).toHaveCount(1);
      await incognito.locator("#browserAddress").fill(url);
      await incognito.locator("#browserAddress").press("Enter");
      await expect
        .poll(() =>
          incognito.evaluate(async () => {
            const { tabs } = await window.electronAPI.getBrowserState();
            return !tabs[0].isLoading && tabs[0].url;
          }),
        )
        .toBe(url);
      const privateStorage = await app.evaluate(async ({ webContents }, target) => {
        const tab = webContents.getAllWebContents().find((tab) => tab.getURL() === target)!;
        return [
          tab.session.isPersistent(),
          await tab.executeJavaScript(`(() => {
          const prior = [localStorage.getItem("draft"), document.cookie];
          localStorage.setItem("draft", "private");
          document.cookie = "temporary=yes";
          return prior;
        })()`),
        ];
      }, url);
      expect(privateStorage).toEqual([false, [null, ""]]);
      await incognito.evaluate(async () => {
        const api = window.electronAPI;
        const { activeTabId } = await api.getBrowserState();
        await api.browserTabCommand(activeTabId, { type: "reader" });
        await api.browserTabCommand(activeTabId, { type: "translate", language: "English" });
      });
      await expect(incognito.locator("#article-reader")).toContainText("Fixture article");
      await expect(incognito.getByRole("button", { name: "翻译正文" })).toHaveCount(0);
      expect(
        await incognito.evaluate(async () => {
          const api = window.electronAPI;
          const { tabs } = await api.getBrowserState();
          return [
            typeof api.controlDownload,
            typeof api.setBrowserPreferences,
            !!tabs[0].reader?.translated,
          ];
        }),
      ).toEqual(["undefined", "undefined", false]);
      const closed = incognito.waitForEvent("close");
      await app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()
          .find((w) => w.webContents.getURL().includes("?private"))!
          .close(),
      );
      await closed;
      expect(await history()).toEqual(entries);
      expect(await records()).toEqual(visits);
    }
    await win.locator("#browserSettings").click();
    await win.getByRole("button", { name: "隐私与权限" }).click();
    await expect(win.getByText("当前用户还没有站点权限记录")).toBeVisible();
    win.on("dialog", (dialog) => dialog.accept());
    await win.getByRole("button", { name: "清除网页历史" }).click();
    await expect.poll(history).toEqual([]);
    expect(await records()).toEqual(visits);
    const storage = () =>
      app.evaluate(
        ({ webContents }, url) =>
          webContents
            .getAllWebContents()
            .find((tab) => tab.getURL() === url)!
            .executeJavaScript('[localStorage.getItem("draft"), document.cookie]'),
        origin + "/one",
      );
    expect(await storage()).toEqual(["original", "fixture=present"]);
    await win.getByRole("button", { name: "清除Cookie 和站点数据" }).click();
    await expect.poll(storage).toEqual([null, ""]);
    await win.locator("#browserSettings").click();
    await app.evaluate(
      ({ webContents }, id) => {
        webContents.fromId(id)!.forcefullyCrashRenderer();
      },
      (await state()).activeTabId,
    );
    await expect(win.locator("#browserError")).toContainText("页面进程已退出");
    await win.locator("#browserReload").click();
    await loaded(origin + "/one");
    expect(await records()).toEqual(visits);
    expect(await history()).toEqual([]);
  } finally {
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBoxSync = () => 1;
    });
    await app.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
