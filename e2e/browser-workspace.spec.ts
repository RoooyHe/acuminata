import {
  type ElectronApplication,
  type Page,
  test,
  expect,
  _electron as electron,
} from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import type { TabCommand } from "../src/shared/tab-command";

function controls(win: Page, app: ElectronApplication, dir: string, origin: string) {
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

  win.setDefaultTimeout(5000);
  const views = () =>
    app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]
        .contentView.children.filter((v) => v.getVisible())
        .map((v) => ({ id: (v as Electron.WebContentsView).webContents.id, ...v.getBounds() }))
        .sort((a, b) => a.x - b.x),
    );

  return { win, app, dir, origin, views, visit, command, active, loaded, state };
}
async function withWorkspace(run: (context: ReturnType<typeof controls>) => Promise<void>) {
  const root = path.join(__dirname, "..");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-workspace-"));
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      `<title>Page ${req.url}</title><p>Acuminata test</p><p>Acuminata again</p><a href="/linked">next</a>`,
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

    await run(controls(win, app, dir, origin));
  } finally {
    await app.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
}
test("书签管理在窄窗口固定筛选区，支持文件夹、排序、分页和删除确认", async () =>
  withWorkspace(async ({ win, app, dir, origin }) => {
    const source = path.join(dir, "bookmarks.html");
    const items = Array.from(
      { length: 101 },
      (_, i) => '<DT><A HREF="' + origin + "/page-" + i + '">Page ' + i + "</A>",
    ).join("\n");
    fs.writeFileSync(
      source,
      "<DL><DT><H3>参考</H3><DL>" +
        items +
        '</DL><DT><A HREF="' +
        origin +
        '/a">Alpha</A><DT><A HREF="' +
        origin +
        '/z">Zulu</A></DL>',
    );
    await app.evaluate(({ BrowserWindow, dialog }, file) => {
      const shell = BrowserWindow.getAllWindows()[0];
      shell.webContents.setBackgroundThrottling(false);
      shell.setSize(750, 500);
      Object.assign(dialog, {
        showOpenDialog: async () => ({ filePaths: [file], canceled: false }),
      });
    }, source);
    await win.locator("#browserBookmarkBar").getByText("全部书签").click();
    const panel = win.locator("#bookmarks");
    const search = panel.getByLabel("搜索书签");
    const folder = panel.getByLabel("筛选文件夹");
    const list = panel.locator("#bookmarksContainer");
    const rows = list.locator("[data-bookmark-id]");
    await expect(panel.getByText("还没有书签")).toBeVisible();
    await panel.getByRole("button", { name: "导入 HTML" }).click();
    await expect(rows).toHaveCount(100);
    await list.getByRole("button", { name: /显示更多/ }).click();
    await expect(rows).toHaveCount(103);
    await expect(search).toBeInViewport({ ratio: 1 });
    await expect(folder).toBeInViewport({ ratio: 1 });
    await rows.nth(100).getByText("参考").click();
    await expect(folder).toContainText("参考");
    await expect(panel.getByRole("status")).toHaveText("101 / 103 条");
    await expect(rows).toHaveCount(100);
    await expect(rows.first()).toBeInViewport({ ratio: 1 });
    await search.fill("PAGE-100");
    await expect(rows).toHaveCount(1);
    await search.press("Escape");
    await expect(search).toHaveValue("");
    await rows.first().getByText("参考").click();
    await expect(folder).toContainText("全部书签");
    const sort = panel.getByLabel("书签排序");
    await sort.click();
    await win.getByRole("option", { name: "最近添加" }).click();
    await expect(rows.first()).toContainText("Zulu");
    await sort.click();
    await win.getByRole("option", { name: "按标题" }).click();
    await expect(rows.first()).toContainText("Alpha");
    await folder.click();
    await win.getByRole("option", { name: /书签栏/ }).click();
    await expect(rows).toHaveCount(2);
    await search.fill("参考");
    await list.getByRole("button", { name: "清除筛选" }).click();
    await expect(search).toBeFocused();
    await expect(folder).toContainText("全部书签");
    const row = rows.first();
    await row.getByText("编辑").click();
    await row.getByLabel("书签标题").fill("改动");
    await win.keyboard.press("Escape");
    await expect(row).toContainText("Alpha");
    const remove = row.getByRole("button", { name: "删除", exact: true });
    await remove.click();
    await expect(row.getByText("确认删除")).toBeVisible();
    await win.keyboard.press("Escape");
    await expect(remove).toBeFocused();
    await expect(row).toContainText("Alpha");
    await remove.click();
    await row.getByText("确认删除").click();
    await expect(panel.getByRole("status")).toHaveText("共 102 条");
    await expect(row).toContainText("Page 0");
    await expect(panel.locator("header")).toBeInViewport({ ratio: 1 });
    expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  }));

test("新标签页保留每位用户的显示偏好，极简模式不覆盖自定义布局", async () =>
  withWorkspace(async ({ win, app, visit, state }) => {
    await app.evaluate(({ BrowserWindow }) => {
      const shell = BrowserWindow.getAllWindows()[0];
      shell.webContents.setBackgroundThrottling(false);
      shell.setSize(750, 500);
    });
    await visit("/start");
    const original = (await state()).profileId;
    const newTab = () => win.locator("#browserNewTab").click();
    await newTab();
    const page = win.locator("#newtab");
    const search = page.locator("#newtabSearch");
    const links = page.getByRole("navigation", { name: "快捷访问" });
    const minimal = page.getByRole("button", { name: "极简模式" });
    const customize = page.getByRole("button", { name: "自定义新标签页" });
    const tile = page.locator(".newtab-tile");
    await expect(tile).toHaveCount(1);
    await expect(customize).toBeInViewport({ ratio: 1 });
    const waves = page.locator(":scope > [aria-hidden=true] > svg");
    const waveHeight = () => waves.evaluate((svg) => svg.getBoundingClientRect().height);
    const compactHeight = await waveHeight();
    await expect(waves.locator("path").first()).toHaveCSS("vector-effect", "non-scaling-stroke");
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1280, 900));
    await expect.poll(waveHeight).toBeGreaterThan(compactHeight);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(750, 500));
    await expect.poll(waveHeight).toBe(compactHeight);
    await search.fill("draft");
    await page.getByRole("button", { name: "清空搜索内容" }).click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await search.fill("example");
    await links.getByRole("button", { name: "稍后读" }).click();
    await expect(win.locator("#reading")).toBeVisible();
    await win.locator("#browserSettings").click();
    await expect(search).toHaveValue("example");
    await customize.click();
    const popup = page.getByRole("dialog", { name: "自定义新标签页" });
    await expect(popup).toBeInViewport({ ratio: 1 });
    for (const name of ["时钟和日期", "常用站点", "背景波纹"])
      await popup.getByRole("switch", { name }).click();
    await win.keyboard.press("Escape");
    await expect(popup).toBeHidden();
    await expect(tile).toHaveCount(0);
    await expect(waves).toHaveCount(0);
    await expect(page.locator("time")).toHaveCount(0);
    await minimal.click();
    await expect(page.locator("time")).toBeVisible();
    await expect(links).toBeHidden();
    await minimal.click();
    await expect(links).toBeVisible();
    await expect(page.locator("time")).toHaveCount(0);
    await newTab();
    await expect(search).toHaveValue("");
    await expect(tile).toHaveCount(0);
    const other = await win.evaluate(() => window.electronAPI.createProfile("首页测试"));
    await win.evaluate((id) => window.electronAPI.switchProfile(id), other.id);
    await expect(page.locator("time")).toBeVisible();
    await win.evaluate((id) => window.electronAPI.switchProfile(id), original);
    await newTab();
    await expect(page.locator("time")).toHaveCount(0);
    await customize.click();
    await popup.getByRole("switch", { name: "常用站点" }).click();
    await popup.getByRole("button", { name: "关闭自定义" }).click();
    await expect(tile).toHaveCount(1);
  }));

test("设置搜索定位到选项，窄窗口保留导航和表单草稿", async () =>
  withWorkspace(async ({ win, app, visit }) => {
    await app.evaluate(({ BrowserWindow }) => {
      const shell = BrowserWindow.getAllWindows()[0];
      shell.webContents.setBackgroundThrottling(false);
      shell.setSize(750, 500);
    });
    await visit("/settings");
    await win.locator("#browserSettings").click();
    const panel = win.locator("#settings");
    const nav = panel.getByRole("navigation", { name: "设置分组" });
    const tab = (name: string) => nav.getByRole("button", { name, exact: true });
    const search = panel.getByRole("textbox", { name: "搜索设置" });
    await expect(tab("浏览器")).toHaveAttribute("aria-pressed", "true");
    await expect(nav.getByRole("button")).toHaveCount(8);
    const header = await nav.boundingBox();
    for (const button of await nav.getByRole("button").all()) {
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
      await expect(button).toBeInViewport({ ratio: 1 });
      expect(
        await panel.evaluate((el) => {
          const cards = [
            ...el.querySelectorAll<HTMLElement>('[id^="setting-"][data-slot="card"]:not([hidden])'),
          ];
          return cards.length > 0 && cards.every((card) => card.clientWidth === card.scrollWidth);
        }),
      ).toBe(true);
    }
    await expect(panel.locator("#setting-backup #btnBackup")).toBeVisible();
    await expect(panel.locator("#setting-clear #btnClear")).toBeVisible();
    await tab("站点").click();
    const draft = panel.locator("#inputDomain");
    await draft.fill("draft.example");
    await search.fill("draft.example");
    await expect(panel.getByRole("status")).toContainText("没有匹配");
    await search.press("Escape");
    await expect(search).toBeFocused();
    await expect(draft).toHaveValue("draft.example");
    await search.fill("权限");
    await search.press("ArrowDown");
    await expect(panel.getByRole("button", { name: /隐私与权限.*站点权限/ })).toBeFocused();
    await win.keyboard.press("Enter");
    await expect(panel.locator("#setting-permissions")).toBeFocused();
    await expect(tab("隐私与权限")).toHaveAttribute("aria-pressed", "true");
    await search.fill("浏览器 快捷键");
    await search.press("Enter");
    await expect(panel.locator("#setting-shortcuts")).toBeFocused();
    await expect(panel.getByLabel("快捷键组合")).toBeInViewport({ ratio: 1 });
    expect(await nav.boundingBox()).toEqual(header);
    await search.fill("代理");
    await panel.getByRole("button", { name: /网络.*代理内核/ }).click();
    await expect(panel.locator("#inputClashSource")).toBeVisible();
    await tab("站点").click();
    await expect(draft).toHaveValue("draft.example");
  }));

test("侧栏分组、快捷键定位、图标模式和用户偏好", async () =>
  withWorkspace(async ({ win, app, state, visit }) => {
    // 页面可见比例依赖渲染帧。窗口被其他应用遮住时也要让 Electron 更新布局。
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].webContents.setBackgroundThrottling(false),
    );
    await visit("/sidebar");
    const nav = win.getByRole("navigation", { name: "工作区导航" });
    const action = (name: string) => nav.getByRole("button", { name, exact: true });
    const current = nav.locator('.nav-item[aria-current="page"]');
    await win.locator("#browserSettings").press("Enter");
    await expect(current).toHaveAttribute("data-target", "settings");
    await expect(nav.locator(".nav-item")).toHaveCount(14);
    await expect(action("总览")).toBeInViewport({ ratio: 1 });
    const fullWidth = await nav.evaluate((el) => el.clientWidth);
    await action("媒体库").click();
    await expect(action("作品库")).toBeHidden();
    await action("浏览器").press("Enter");
    await expect(action("下载")).toBeHidden();
    await app.evaluate(({ BrowserWindow }) => {
      const shell = BrowserWindow.getAllWindows()[0].webContents;
      const modifiers: Electron.InputEvent["modifiers"] = [
        process.platform === "darwin" ? "meta" : "control",
      ];
      shell.sendInputEvent({ type: "keyDown", keyCode: "J", modifiers });
      shell.sendInputEvent({ type: "keyUp", keyCode: "J", modifiers });
    });
    await expect(action("下载")).toHaveAttribute("aria-current", "page");
    await expect(action("浏览器")).toHaveAttribute("aria-expanded", "true");
    await expect(action("媒体库")).toHaveAttribute("aria-expanded", "false");
    await action("快速查找").click();
    const field = win.locator("#quick input").first();
    await expect(field).toBeFocused();
    await field.press("Escape");
    await expect(current).toHaveAttribute("data-target", "downloads");
    await action("收起导航栏").click();
    expect(await nav.evaluate((el) => el.clientWidth)).toBeLessThan(fullWidth);
    await expect(action("作品库")).toHaveAttribute("title", "作品库");
    await expect(nav.locator(".nav-item:visible")).toHaveCount(14);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(750, 500));
    await action("总览").click();
    await expect(current).toHaveAttribute("data-target", "overview");
    await expect(current).toBeInViewport({ ratio: 1 });
    for (const name of ["返回浏览", "快速查找", "AI 智能助理", "设置"])
      await expect(action(name)).toBeInViewport({ ratio: 1 });
    await action("返回浏览").click();
    await expect(nav).toBeHidden();
    const original = (await state()).profileId;
    const other = await win.evaluate(() => window.electronAPI.createProfile("另一位用户"));
    for (const id of [other.id, original]) {
      await win.evaluate((id) => window.electronAPI.switchProfile(id), id);
      await win.locator("#browserSettings").press("Enter");
      await expect(action(id === original ? "展开导航栏" : "收起导航栏")).toBeVisible();
      await action("返回浏览").click();
      await expect(nav).toBeHidden();
    }
  }));

test("窄窗口保留书签入口，工具与用户列表共用一行", async () =>
  withWorkspace(async ({ win, app, views, visit, origin, state }) => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(750, 550));
    await visit("/toolbar");
    const more = win.getByRole("button", { name: "网页工具", exact: true });
    const tools = win.locator("#browserTools");
    const bookmarks = win.locator("#browserBookmarkBar");
    const profile = win.locator("#browserProfile");
    await expect(profile).toHaveCount(0);
    await expect(win.locator("#browserPrivate, #browserHistory")).toHaveCount(0);
    await win.evaluate(async (origin) => {
      for (let i = 0; i < 12; i++)
        await window.electronAPI.addBookmark(origin + "/" + i, "测试滚动的书签 " + i, "");
    }, origin);
    const last = bookmarks.locator(".bookmark-item").last();
    await expect(bookmarks.locator(".bookmark-item")).toHaveCount(12);
    await last.scrollIntoViewIfNeeded();
    // 横向滚动位置取整，末尾书签的边框可能有不到一个像素落在滚动区外。
    await expect(last).toBeInViewport({ ratio: 0.99 });
    for (const name of ["全部书签", "标签管理", "稍后读"])
      await expect(bookmarks.getByText(name)).toBeInViewport({ ratio: 1 });
    await more.click();
    await expect(bookmarks).toHaveCount(0);
    await expect(tools.locator("#browserPrivate")).toBeInViewport({ ratio: 1 });
    expect(await tools.evaluate((el) => el.clientWidth === el.scrollWidth)).toBe(true);
    expect((await views())[0].y).toBe(116);
    await tools.locator("#browserHistory").press("Escape");
    await expect(more).toBeFocused();
    await expect(bookmarks).toBeVisible();
    await more.click();
    await tools.getByText("页内查找与缩放").click();
    await expect(win.locator("#browserFindInput")).toBeFocused();
    await win.locator("#browserFindInput").press("Escape");
    await win.locator("#browserLogo").click();
    await expect(win.locator("#browserAddress")).toHaveAttribute(
      "placeholder",
      "搜索已打开的标签页",
    );
    await win.locator("#browserAddress").press("Escape");
    const other = await win.evaluate(() => window.electronAPI.createProfile("工作"));
    await more.click();
    await profile.click();
    await expect(tools).toHaveCount(0);
    await win.getByRole("group", { name: "切换用户" }).getByText("工作", { exact: true }).click();
    await expect.poll(async () => (await state()).profileId).toBe(other.id);
    await expect(bookmarks.locator(".bookmark-item")).toHaveCount(0);
  }));

test("分组折叠、双视图焦点、集合恢复、重复项与用户隔离", async () =>
  withWorkspace(async ({ win, app, views, visit, command, active, loaded, state, origin }) => {
    const first = await visit("/first");
    await command(first, { type: "mute" });
    await win.locator("#browserNewTab").click();
    const second = await visit("/second");
    const manage = () => win.locator("#browserBookmarkBar").getByText("标签管理").click();
    const panel = win.locator("#tabs");
    await manage();
    await panel.getByText("全选", { exact: true }).click();
    await panel.getByLabel("标签组名称").fill("对照");
    await panel.getByText("加入分组").click();
    const group = win.locator("#browserTabs").getByRole("button", { name: /对照/ });
    await group.click();
    await expect(win.locator("#browserTabs [data-tab-id]")).toHaveCount(1);
    await expect(win.locator('[data-tab-id="' + second + '"]')).toBeVisible();
    await panel.getByRole("button", { name: "网页集合", exact: true }).click();
    await expect(panel.getByLabel("集合名称")).toBeFocused();
    await panel.getByLabel("集合名称").fill("项目资料");
    await panel.getByRole("button", { name: /保存.*2/ }).click();
    await expect(panel.getByText(/项目资料/)).toBeVisible();
    await panel.getByText("分屏", { exact: true }).click();
    await expect.poll(views).toMatchObject([
      { id: second, x: 0, y: 116 },
      { id: first, y: 116 },
    ]);
    const halves = await views();
    expect(Math.abs(halves[0].width - halves[1].width)).toBeLessThanOrEqual(1);
    expect(halves[1].x).toBe(halves[0].width + 2);
    await expect(win.locator("#browserTabs [data-tab-id]")).toHaveCount(2);
    await win.getByText("40 / 60").click();
    await win.getByText("交换", { exact: true }).click();
    const changed = await views();
    expect(changed[0].id).toBe(first);
    expect(changed[0].width).toBeLessThan(changed[1].width);
    await app.evaluate(({ webContents }, id) => webContents.fromId(id)!.focus(), first);
    await expect.poll(async () => (await state()).activeTabId).toBe(first);
    await expect(win.locator("#browserAddress")).toHaveValue(origin + "/first");
    await command(first, { type: "sleepOthers" });
    expect((await state()).tabs.some((t) => t.sleeping)).toBe(false);
    await win.evaluate(() => window.electronAPI.setBrowserMode("settings"));
    expect(await views()).toHaveLength(0);
    await win.evaluate(() => window.electronAPI.setBrowserMode("browser"));
    expect(await views()).toHaveLength(2);
    await win.getByText("退出分屏").click();
    await expect.poll(views).toMatchObject([{ id: first, x: 0 }]);
    await manage();
    await panel.getByText("恢复集合").click();
    await loaded(origin + "/second");
    const restored = await state();
    expect(restored.tabs).toHaveLength(4);
    expect(restored.tabs[2]).toMatchObject({
      url: origin + "/first",
      muted: true,
      group: "对照 · 2",
      folded: true,
      sleeping: true,
    });
    expect(restored.tabs[3].id).toBe(restored.activeTabId);
    await command(restored.tabs[2].id, { type: "split" });
    await expect.poll(async () => (await views()).length).toBe(2);
    await win.evaluate((id) => window.electronAPI.closeBrowserTab(id), restored.activeTabId);
    await loaded(origin + "/first");
    expect((await state()).split).toBeUndefined();
    await manage();
    await panel.getByText(/选中重复项/).click();
    await expect(panel.getByRole("checkbox").first()).toBeChecked();
    win.once("dialog", (dialog) => dialog.accept());
    await panel.getByText(/关闭所选/).click();
    await expect.poll(async () => (await state()).tabs.length).toBe(2);
    expect((await state()).tabs.map((t) => t.id)).toEqual([second, restored.tabs[2].id]);
    const other = await win.evaluate(() => window.electronAPI.createProfile("Other"));
    await win.evaluate((id) => window.electronAPI.switchProfile(id), other.id);
    expect(await win.evaluate((id) => window.electronAPI.getTabCollections(id), other.id)).toEqual(
      [],
    );
    await expect(
      win.evaluate(() => window.electronAPI.getTabCollections("default")),
    ).rejects.toThrow();
    await win.evaluate(() => window.electronAPI.switchProfile("default"));
    expect((await state()).tabs.map((t) => t.group)).toEqual(["对照", "对照 · 2"]);
    expect(await win.evaluate(() => window.electronAPI.getTabCollections("default"))).toMatchObject(
      [{ name: "项目资料" }],
    );
    await win.locator("#browserNewTab").click();
    const added = (await state()).activeTabId;
    await win
      .locator('[data-tab-id="' + added + '"]')
      .dragTo(win.locator('#browserTabs button[title="对照"]'));
    await expect.poll(async () => (await active()).group).toBe("对照");
    await command(added, { type: "pin" });
    expect((await active()).group).toBeUndefined();
  }));

test("多组分屏随用户恢复，集合增删、部分打开和文件往返", async () =>
  withWorkspace(async ({ win, app, dir, origin, views, visit, command, state, loaded }) => {
    const first = await visit("/one");
    const file = path.join(dir, "collections.json");
    await app.evaluate(
      ({ dialog, Menu, webContents }, { first, file, url }) => {
        Object.assign(dialog, {
          showSaveDialog: async () => ({ canceled: false, filePath: file }),
          showOpenDialog: async () => ({ canceled: false, filePaths: [file] }),
        });
        const popup = Menu.prototype.popup;
        Menu.prototype.popup = function () {
          Menu.prototype.popup = popup;
          const item = this.items.find((i) => i.label === "在右侧分屏打开链接");
          if (!item) throw Error("missing split menu");
          item.click();
        };
        webContents.fromId(first)!.emit("context-menu", {}, { linkURL: url });
      },
      { first, file, url: origin + "/linked" },
    );
    await expect.poll(async () => (await views()).length).toBe(2);
    const slider = win.getByRole("slider", { name: "左侧宽度" });
    await slider.press("ArrowRight");
    await expect.poll(async () => (await state()).split?.ratio).toBe(51);
    const second = (await state()).split!.right;
    expect((await state()).tabs[1].url).toBe(origin + "/linked");
    await win.locator("#browserNewTab").click();
    const third = await visit("/three");
    await win.locator("#browserNewTab").click();
    const fourth = await visit("/four");
    await command(third, { type: "split" });
    await command(fourth, { type: "resizeSplit", ratio: 63 });
    expect((await state()).splits).toHaveLength(2);
    await win.evaluate((id) => window.electronAPI.activateBrowserTab(id), second);
    expect((await state()).split).toEqual({ left: first, right: second, ratio: 51 });
    await expect.poll(views).toMatchObject([{ id: first }, { id: second }]);
    const other = await win.evaluate(() => window.electronAPI.createProfile("Empty"));
    await win.evaluate((id) => window.electronAPI.switchProfile(id), other.id);
    expect((await state()).splits).toEqual([]);
    await win.evaluate(() => window.electronAPI.switchProfile("default"));
    await loaded(origin + "/linked");
    await expect.poll(async () => (await views()).length).toBe(2);
    const restored = await state();
    expect(restored.split).toMatchObject({ ratio: 51, right: restored.activeTabId });
    expect(restored.splits).toHaveLength(2);
    expect(restored.tabs.map((t) => t.sleeping)).toEqual([false, false, true, true]);
    await win.evaluate((id) => window.electronAPI.activateBrowserTab(id), restored.tabs[2].id);
    await loaded(origin + "/three");
    await expect.poll(async () => (await state()).tabs[3].url).toBe(origin + "/four");
    expect((await state()).split?.ratio).toBe(63);
    const manage = () =>
      win.getByRole("group", { name: "分屏工具" }).getByLabel("标签管理").click();
    await manage();
    const panel = win.locator("#tabs");
    const list = () => win.evaluate(() => window.electronAPI.getTabCollections("default"));
    await panel.getByLabel("集合名称").fill("比较");
    await panel.getByText("保存 (4)", { exact: true }).click();
    await expect(panel.locator("summary")).toContainText("2 组分屏");
    await panel.getByText("导出全部").click();
    await expect.poll(() => fs.existsSync(file) && fs.statSync(file).size > 0).toBe(true);
    expect(JSON.parse(fs.readFileSync(file, "utf8")).collections[0].splits).toEqual([
      { left: 0, right: 1, ratio: 51 },
      { left: 3, right: 2, ratio: 63 },
    ]);
    await panel.getByText("导入 JSON").click();
    await expect(panel.locator("summary")).toHaveCount(2);
    expect((await state()).tabs).toHaveLength(4);
    await panel.getByLabel("搜索网页集合").fill("比较 · 2");
    await expect(panel.locator("summary")).toHaveCount(1);
    await panel.locator("summary").click();
    await panel.locator("details input").last().check();
    win.once("dialog", (dialog) => dialog.accept());
    await panel.getByText("从集合移除").click();
    await expect(panel.locator("summary")).toContainText("3 页");
    expect((await list())[0].splits).toEqual([{ left: 0, right: 1, ratio: 51 }]);
    await panel.getByRole("checkbox", { name: "选择 Page /four", exact: true }).check();
    await panel.getByText("追加所选标签 (1)").click();
    await expect(panel.locator("summary")).toContainText("4 页");
    await panel.locator("details input").nth(0).check();
    await panel.locator("details input").nth(1).check();
    await panel.getByText("打开所选 (2)").click();
    await expect.poll(async () => (await state()).tabs.length).toBe(6);
    await expect.poll(async () => (await views()).length).toBe(2);
    expect((await state()).split?.ratio).toBe(51);
    expect((await state()).splits).toHaveLength(3);
    const before = await list();
    fs.writeFileSync(file, "{}");
    await expect(
      win.evaluate(() => window.electronAPI.tabCollectionFile("default", { type: "import" })),
    ).rejects.toThrow();
    expect(await list()).toEqual(before);
  }));

test("快速查找跨来源检索、键盘导航、恢复集合和用户隔离", async () =>
  withWorkspace(async ({ win, app, views, visit, loaded, state, origin }) => {
    const first = await visit("/finder-first");
    await win.evaluate(() => window.electronAPI.newBrowserTab());
    await visit("/past-only");
    const second = await visit("/finder-second");
    const { profileId } = await state();
    await win.evaluate(
      async ({ origin, first, second, profileId }) => {
        const api = window.electronAPI;
        await api.addBookmark(origin + "/finder-first", "Finder bookmark", "项目");
        await api.addBookmark(origin + "/new-book", "Local reference", "资料目录");
        await api.organizeTabs(profileId, { type: "save", ids: [first, second], name: "测试集合" });
        const { id } = await api.saveReadingArticle(profileId, second, origin + "/finder-second");
        await api.editReadingArticle(profileId, id, {
          type: "annotate",
          tags: ["归档"],
          note: "独有笔记",
        });
      },
      { origin, first, second, profileId },
    );
    const shortcut = () =>
      app.evaluate(({ BrowserWindow }) => {
        const shell = BrowserWindow.getAllWindows()[0].webContents;
        const modifiers: Electron.InputEvent["modifiers"] = [
          process.platform === "darwin" ? "meta" : "control",
        ];
        shell.sendInputEvent({ type: "keyDown", keyCode: "K", modifiers });
        shell.sendInputEvent({ type: "keyUp", keyCode: "K", modifiers });
      });
    const palette = win.locator("#quick");
    const field = palette.getByRole("combobox", { name: "搜索本机内容" });
    const results = palette.getByRole("option");
    const choose = (name: string) => palette.getByRole("button", { name, exact: true }).click();
    const open = () =>
      win.locator("#browserToolbar").getByRole("button", { name: "快速查找", exact: true }).click();
    await shortcut();
    await expect(field).toBeFocused();
    await expect.poll(views).toHaveLength(0);
    await field.fill("finder");
    await expect(results.filter({ hasText: "离线阅读" })).toHaveCount(1);
    await expect(results.filter({ hasText: "标签页" })).toHaveCount(2);
    await expect(results.filter({ hasText: "书签" })).toHaveCount(0);
    await choose("书签");
    await expect(results).toHaveCount(1);
    await expect(results.first()).toContainText("Finder bookmark");
    await choose("标签页");
    await field.press("ArrowDown");
    await expect(results.nth(1)).toHaveAttribute("aria-selected", "true");
    await field.press("ArrowUp");
    await field.press("Enter");
    await expect.poll(async () => (await state()).activeTabId).toBe(first);
    await open();
    await field.fill("past-only");
    await choose("网页历史");
    await expect(results).toHaveCount(1);
    await field.press("Escape");
    await expect(palette).toHaveCount(0);
    expect((await state()).activeTabId).toBe(first);
    await open();
    await field.fill("资料目录");
    await expect(results.filter({ hasText: "Local reference" })).toHaveCount(1);
    await field.press("Enter");
    await loaded(origin + "/new-book");
    await open();
    await win.evaluate(() => window.dispatchEvent(new Event("offline")));
    await field.fill("独有笔记");
    await expect(results).toHaveCount(1);
    await field.press("Enter");
    await expect(win.locator("#offline-body")).toContainText("Acuminata test");
    await shortcut();
    await expect(field).toBeFocused();
    await field.fill("Acuminata again");
    await expect(results.filter({ hasText: "离线阅读" })).toHaveCount(1);
    await field.press("Escape");
    await expect(win.locator("#offline-body")).toBeVisible();
    await win.evaluate(() => window.dispatchEvent(new Event("online")));
    await open();
    await field.fill(">下载");
    await expect(results).toHaveCount(1);
    await field.press("Enter");
    await expect(win.locator("#downloads")).toBeVisible();
    await open();
    await field.fill("测试集合");
    await expect(results).toHaveCount(1);
    win.once("dialog", (d) => d.dismiss());
    await field.press("Enter");
    await expect(field).toBeVisible();
    expect((await state()).tabs).toHaveLength(2);
    win.once("dialog", (d) => d.accept());
    await results.first().click();
    await expect.poll(async () => (await state()).tabs.length).toBe(4);
    await open();
    await field.fill("独有笔记");
    await expect(results).toHaveCount(1);
    const profile = await win.evaluate(() =>
      window.electronAPI.createProfile("Other quick search"),
    );
    await win.evaluate((id) => window.electronAPI.switchProfile(id), profile.id);
    await expect(palette).toHaveCount(0);
    await open();
    await expect(field).toHaveValue("");
    await field.fill("独有笔记");
    await expect(palette.getByText("没有匹配的本机内容")).toBeVisible();
    await field.fill("finder");
    await expect(palette.getByText("没有匹配的本机内容")).toBeVisible();
  }));

test("快速查找的结果操作、集合选页与键盘翻页", async () =>
  withWorkspace(async ({ win, visit, state, loaded, origin }) => {
    const a = await visit("/source");
    await win.evaluate(() => window.electronAPI.newBrowserTab());
    const b = await visit("/other");
    const { profileId } = await state();
    await win.evaluate(
      async ({ a, b, origin, profileId }) => {
        const api = window.electronAPI;
        await api.organizeTabs(profileId, { type: "save", ids: [a, b], name: "分批恢复" });
        await api.addBookmark(origin + "/result", "打开示例", "文件夹");
        for (let i = 0; i < 31; i++) await api.addBookmark(origin + "/p" + i, "翻页 " + i, "批量");
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: async (url: string) => {
              document.body.dataset.testCopy = url;
            },
          },
        });
      },
      { a, b, origin, profileId },
    );
    const palette = win.locator("#quick");
    const field = palette.getByLabel("搜索本机内容");
    const results = palette.getByRole("option");
    const open = () =>
      win.locator("#browserToolbar").getByRole("button", { name: "快速查找" }).click();
    const action = (name: string) => palette.getByRole("button", { name, exact: true }).click();
    await open();
    await field.fill("@书签 翻页");
    await expect(results).toHaveCount(30);
    await field.press("PageDown");
    await expect(results).toHaveCount(1);
    await field.press("PageUp");
    await expect(results).toHaveCount(30);
    await field.fill("@tabs source");
    await expect(results).toHaveCount(1);
    await action("固定标签");
    await expect.poll(async () => (await state()).tabs.find((t) => t.id === a)?.pinned).toBe(true);
    await action("静音");
    await expect.poll(async () => (await state()).tabs.find((t) => t.id === a)?.muted).toBe(true);
    await field.fill("@书签 文件夹");
    await expect(results).toHaveCount(1);
    await action("复制网址");
    await expect(win.locator("body")).toHaveAttribute("data-test-copy", origin + "/result");
    await expect(
      win.evaluate(
        ({ profileId, a, origin }) =>
          window.electronAPI.openBrowserResult(profileId, a, origin + "/bad", "new"),
        { profileId, a, origin },
      ),
    ).rejects.toThrow();
    await expect(
      win.evaluate(
        ({ profileId, b }) =>
          window.electronAPI.openBrowserResult(profileId, b, "file:///a", "new"),
        { profileId, b },
      ),
    ).rejects.toThrow();
    expect((await state()).tabs).toHaveLength(2);
    await field.press("Control+Enter");
    await loaded(origin + "/result");
    expect((await state()).tabs).toHaveLength(3);
    expect((await state()).tabs.find((t) => t.id === b)?.url).toBe(origin + "/other");
    const left = (await state()).activeTabId;
    await open();
    await field.fill("@网页历史 source");
    await expect(results).toHaveCount(1);
    await field.press("Shift+Enter");
    await loaded(origin + "/source");
    const split = await state();
    expect(split.split).toMatchObject({ left, right: split.activeTabId });
    await open();
    await field.fill("@网页集合 分批恢复");
    await expect(results).toHaveCount(1);
    await action("选择网页");
    const subset = palette.getByLabel("筛选集合内网页");
    await subset.fill("other");
    await action("选择匹配项");
    await subset.fill("source");
    await expect(palette.getByText("已选 1 页")).toBeVisible();
    await action("打开所选网页");
    await expect.poll(async () => (await state()).tabs.length).toBe(5);
    await loaded(origin + "/other");
    await open();
    await field.fill("@网页集合 分批恢复");
    await action("选择网页");
    await subset.press("Escape");
    await expect(field).toHaveValue("@网页集合 分批恢复");
    await field.fill(">静音");
    await expect(results).toHaveCount(1);
    await field.press("Enter");
    await expect
      .poll(async () => {
        const s = await state();
        return s.tabs.find((t) => t.id === s.activeTabId)?.muted;
      })
      .toBe(true);
  }));
