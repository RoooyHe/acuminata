import { test, expect, _electron as electron } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";

test("稍后读保存原文，断网后阅读、标注、搜索和导出，隔离用户", async () => {
  const root = path.join(__dirname, "..");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-reading-"));
  const file = path.join(dir, "article.md");
  const backup = path.join(dir, "reading.json");
  let revised = false;
  const server = http.createServer((_req, res) => {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.end(
      "<title>离线样本</title><article><p>📖 正文起点</p><form>排除表单<input value='草稿'></form><p hidden>不可见</p><aside>侧栏</aside>" +
        (revised ? "<p>修订内容</p>" : "") +
        "<p>段落　山川与河流</p>".repeat(180) +
        "<p>末尾检索</p></article>",
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing server");
  const url = "http://127.0.0.1:" + address.port + "/page";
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
    win.setDefaultTimeout(7000);
    await win.waitForSelector("body[data-app-ready='1']");
    await app.evaluate(({ dialog }, file) => {
      Object.assign(dialog, { showSaveDialog: async () => ({ filePath: file, canceled: false }) });
    }, file);
    await win.evaluate((url) => window.electronAPI.navigateBrowser(url), url);
    await expect
      .poll(() =>
        win.evaluate(async () => {
          const state = await window.electronAPI.getBrowserState();
          const tab = state.tabs.find((t) => t.id === state.activeTabId);
          return !tab?.isLoading && tab?.url;
        }),
      )
      .toBe(url);
    const { profileId, activeTabId } = await win.evaluate(() =>
      window.electronAPI.getBrowserState(),
    );
    await expect(
      win.evaluate(
        ({ profileId, activeTabId, url }) =>
          window.electronAPI.saveReadingArticle(profileId, activeTabId, url + "?stale"),
        { profileId, activeTabId, url },
      ),
    ).rejects.toThrow();
    const button = (name: string) => win.getByRole("button", { name, exact: true });
    await button("网页工具").click();
    await button("加入稍后读").click();
    await expect(button("已保存 · 查看")).toBeVisible();
    revised = true;
    await win.evaluate(() => window.electronAPI.browserAction("reload"));
    await expect
      .poll(() =>
        win.evaluate(async () => {
          const state = await window.electronAPI.getBrowserState();
          return state.tabs.find((t) => t.id === state.activeTabId)?.isLoading;
        }),
      )
      .toBe(false);
    if (!(await button("阅读与翻译").isVisible())) await button("网页工具").click();
    await win.getByText("阅读与翻译", { exact: true }).click();
    await win.locator("#article-reader").getByText("加入稍后读").click();
    await expect(button("已在稍后读 · 查看")).toBeVisible();
    await expect(win.locator("#article-reader")).toContainText("修订内容");
    win.once("dialog", (dialog) => dialog.accept());
    await button("更新副本").click();
    await expect(button("已更新 · 查看")).toBeVisible();
    server.closeAllConnections();
    server.close();
    await win.evaluate(() => window.dispatchEvent(new Event("offline")));
    await button("已更新 · 查看").click();
    const panel = win.locator("#reading");
    const body = panel.locator("#offline-body");
    await expect(body).toContainText("末尾检索");
    await expect(body).toContainText("修订内容");
    await expect(body).not.toContainText(/排除表单|侧栏|不可见|草稿/);
    await body.evaluate((el) => {
      const r = document.createRange();
      r.setStart(el.firstChild!, 3);
      r.setEnd(el.firstChild!, 7);
      const s = window.getSelection()!;
      s.removeAllRanges();
      s.addRange(r);
    });
    await button("摘录选中内容").click();
    await expect(body.locator("mark")).toHaveText("正文起点");
    await button("放大正文字号").click();
    await expect(body).toHaveCSS("font-size", "18px");
    await button("缩小正文字号").click();
    await app.evaluate(({ BrowserWindow }) => {
      const shell = BrowserWindow.getAllWindows()[0].webContents;
      const modifiers: Electron.InputEvent["modifiers"] = [
        process.platform === "darwin" ? "meta" : "control",
      ];
      shell.sendInputEvent({ type: "keyDown", keyCode: "F", modifiers });
      shell.sendInputEvent({ type: "keyUp", keyCode: "F", modifiers });
    });
    const find = panel.getByLabel("在正文中查找");
    await expect(find).toBeFocused();
    await find.fill("📖 正文");
    await expect(body.locator("[data-reading-match]")).toHaveCount(2);
    await expect(body.locator("mark")).toHaveText("正文起点");
    await find.fill("山川");
    await expect(panel.getByText("1 / 180", { exact: true })).toBeVisible();
    await find.press("Shift+Enter");
    await expect(panel.getByText("180 / 180", { exact: true })).toBeVisible();
    await find.press("Enter");
    await expect(panel.getByText("1 / 180", { exact: true })).toBeVisible();
    await find.press("Escape");
    await expect(body.locator("[data-reading-match]")).toHaveCount(0);
    await panel.getByLabel("阅读笔记").fill("第二次阅读");
    await panel.getByLabel("文章标签").fill("自然，地理,自然");
    await panel.getByLabel("文章标签").press("Tab");
    await expect(button("笔记已保存")).toBeVisible();
    const region = panel.getByRole("region", { name: "离线阅读" });
    await region.evaluate((el) => {
      el.scrollTop = (el.scrollHeight - el.clientHeight) * 0.5;
    });
    await expect(panel.getByText("50%", { exact: true })).toBeVisible();
    await button("导出 Markdown").click();
    await expect
      .poll(() => fs.existsSync(file) && fs.readFileSync(file, "utf8"))
      .toContain("第二次阅读");
    expect(fs.readFileSync(file, "utf8")).toContain("> 正文起点");
    await button("标为已读").click();
    await expect(button("标为未读")).toBeVisible();
    await button("返回稍后读").click();
    await expect(panel.locator("li")).toHaveCount(1);
    await expect(panel.locator("li")).toContainText("#自然　#地理");
    await app.evaluate(({ dialog }, file) => {
      Object.assign(dialog, {
        showSaveDialog: async () => ({ filePath: file, canceled: false }),
        showOpenDialog: async () => ({ filePaths: [file], canceled: false }),
      });
    }, backup);
    await button("#自然").click();
    await expect(button("清除标签筛选")).toBeVisible();
    await button("清除标签筛选").click();
    await button("批量管理").click();
    await button("本页全选").click();
    await panel.getByLabel("批量标签").fill("本周");
    await button("添加标签").click();
    await expect(button("#本周")).toBeVisible();
    await button("批量管理").click();
    await panel.getByLabel("选择 离线样本").check();
    await button("导出所选").click();
    await expect
      .poll(() => fs.existsSync(backup) && fs.readFileSync(backup, "utf8"))
      .toContain("本周");
    const saved = JSON.parse(fs.readFileSync(backup, "utf8")).articles;
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      tags: ["自然", "地理", "本周"],
      note: "第二次阅读",
      highlights: [{ start: 3, end: 7 }],
    });
    await panel.getByLabel("批量标签").fill("本周");
    await button("移除标签").click();
    await expect(button("#本周")).toHaveCount(0);
    await button("未读").click();
    await expect(panel.getByText("没有匹配的文章")).toBeVisible();
    await button("有批注").click();
    const search = panel.getByLabel("搜索稍后读");
    await search.fill("无匹配");
    await expect(panel.getByText("没有匹配的文章")).toBeVisible();
    await search.fill("末尾检索");
    await panel.getByText("离线样本", { exact: true }).click();
    await expect
      .poll(() =>
        region.evaluate((el) =>
          Math.round((100 * el.scrollTop) / (el.scrollHeight - el.clientHeight)),
        ),
      )
      .toBe(50);
    await expect(body.locator("mark")).toHaveText("正文起点");
    if (!(await button("删除摘录 1").isVisible())) await button("笔记与摘录").click();
    await button("删除摘录 1").click();
    await expect(body.locator("mark")).toHaveCount(0);
    await win.evaluate(() => window.dispatchEvent(new Event("online")));
    const other = await win.evaluate(() => window.electronAPI.createProfile("分开阅读"));
    await win.evaluate((id) => window.electronAPI.switchProfile(id), other.id);
    const list = (p: string) =>
      win.evaluate(
        (id) => window.electronAPI.getReadingList(id, { search: "", page: 0, filter: "all" }),
        p,
      );
    expect((await list(other.id)).total).toBe(0);
    await expect(list(profileId)).rejects.toThrow();
    await win.evaluate((id) => window.electronAPI.switchProfile(id), profileId);
    expect((await list(profileId)).items[0]).toMatchObject({
      done: true,
      highlightCount: 0,
      hasNote: true,
      tags: ["自然", "地理"],
    });
    await win.locator("#browserBookmarkBar").getByText("稍后读", { exact: true }).click();
    const remove = button("移除 离线样本");
    win.once("dialog", (dialog) => dialog.dismiss());
    await remove.click();
    expect((await list(profileId)).total).toBe(1);
    win.once("dialog", (dialog) => dialog.accept());
    await remove.click();
    await expect(panel.locator("li")).toHaveCount(0);
    expect((await list(profileId)).total).toBe(0);
    await button("导入备份").click();
    await expect(panel.locator("li")).toHaveCount(1);
    const restored = (await list(profileId)).items[0];
    expect(restored).toMatchObject({
      highlightCount: 1,
      hasNote: true,
      done: true,
      tags: ["自然", "地理", "本周"],
    });
    await button("导入备份").click();
    await expect(button("导入备份")).toBeEnabled();
    expect((await list(profileId)).total).toBe(1);
    await button("批量管理").click();
    await button("本页全选").click();
    win.once("dialog", (dialog) => dialog.accept());
    await button("移除所选").click();
    await expect(panel.locator("li")).toHaveCount(0);
    fs.writeFileSync(
      backup,
      JSON.stringify({
        format: "acuminata.reading",
        version: 1,
        articles: [saved[0], { ...saved[0], url: "file:///x" }],
      }),
    );
    await expect(
      win.evaluate(
        (id) => window.electronAPI.readingArchiveFile(id, { type: "import" }),
        profileId,
      ),
    ).rejects.toThrow();
    expect((await list(profileId)).total).toBe(0);
  } finally {
    await app.close();
    if (server.listening) {
      server.closeAllConnections();
      server.close();
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
