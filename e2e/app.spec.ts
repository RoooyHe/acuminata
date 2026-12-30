import { test, expect, _electron as electron, type ElectronApplication } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import nativePlayer from "../src/injected/native-player.js";

const ROOT = path.join(__dirname, "..");

test("普通浏览、Profile 隔离、视频包接管与停用", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-e2e-"));
  const env = {
    ...process.env,
    ACUMINATA_DB_PATH: path.join(dir, "tracker.db"),
    ACUMINATA_APP_ROOT: ROOT,
    ACUMINATA_CLASH_DIR: path.join(dir, "clash"),
    ACUMINATA_ADAPTER_DIR: path.join(dir, "adapters"),
  };
  const segments = [0, 1].map((index) =>
    fs.readFileSync(path.join(ROOT, "test", "fixtures", "media", `segment-${index}.ts`)),
  );
  const server = http.createServer((req, res) => {
    if (req.url === "/download") {
      res.setHeader("Content-Disposition", "attachment; filename=browser-test.txt");
      res.end("hello browser");
      return;
    }
    if (req.url === "/media.m3u8") {
      res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
      res.end(
        [
          "#EXTM3U",
          "#EXT-X-VERSION:3",
          "#EXT-X-TARGETDURATION:2",
          "#EXT-X-PLAYLIST-TYPE:VOD",
          ...Array.from(
            { length: 10 },
            () => "#EXT-X-DISCONTINUITY\n#EXTINF:1.0,\n/segment-0.ts\n#EXTINF:1.0,\n/segment-1.ts",
          ),
          "#EXT-X-ENDLIST",
        ].join("\n"),
      );
      return;
    }
    if (req.url === "/segment-0.ts" || req.url === "/segment-1.ts") {
      res.setHeader("Content-Type", "video/mp2t");
      res.end(segments[req.url === "/segment-0.ts" ? 0 : 1]);
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    if (req.url === "/video") {
      res.end(`<title>Fixture video</title>
        <video controls autoplay muted src="/media.m3u8" style="width:480px;height:270px"></video>`);
      return;
    }
    res.end('<title>Fixture page</title><a id="open" target="_blank" href="/popup">Open</a>');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Fixture server did not bind");
  const origin = `http://127.0.0.1:${address.port}`;
  let app: ElectronApplication | undefined;

  const launch = () =>
    electron.launch({
      args: [path.join(ROOT, "out/main/index.js"), `--user-data-dir=${path.join(dir, "profile")}`],
      timeout: 15000,
      cwd: ROOT,
      env,
    });
  try {
    app = await launch();
    const win = await app.firstWindow({ timeout: 15000 });
    win.on("pageerror", (error) => console.error(error));
    await win.waitForSelector("body[data-app-ready='1']", { timeout: 8000 });
    const committed = async (url: string) => {
      await expect
        .poll(
          () =>
            win.evaluate(async (target) => {
              const state = await (window as any).electronAPI.getBrowserState();
              return state.tabs.some(
                (tab: any) =>
                  tab.id === state.activeTabId &&
                  tab.url === target &&
                  !tab.isLoading &&
                  !tab.error,
              );
            }, url),
          { timeout: 8000, message: `等待标签页加载 ${url}` },
        )
        .toBe(true);
    };
    const navigate = async (url: string) => {
      await win.locator("#browserAddress").fill(url);
      await win.locator("#browserAddress").press("Enter");
      await committed(url);
    };
    const inspectSite = (url: string, script: string) =>
      app!.evaluate(
        async ({ webContents }, request) => {
          const contents = webContents
            .getAllWebContents()
            .find((entry) => entry.getURL() === request.url);
          return contents?.executeJavaScript(request.script);
        },
        { url, script },
      );

    await expect(win.locator("#browserAddress")).toBeFocused();
    await win.getByRole("button", { name: "极简模式" }).press("Enter");
    await expect(win.getByRole("navigation", { name: "快捷访问" })).toBeHidden();
    await win.getByRole("button", { name: "极简模式" }).press("Enter");
    await expect(win.getByRole("navigation", { name: "快捷访问" })).toBeVisible();
    // 用 Electron 输入事件走主进程的 before-input-event（DOM 按键不会经过这里）。
    const shortcut = (keyCode: string) =>
      app!.evaluate(({ BrowserWindow }, keyCode) => {
        const shell = BrowserWindow.getAllWindows()[0].webContents;
        shell.sendInputEvent({
          type: "keyDown",
          keyCode,
          modifiers: [process.platform === "darwin" ? "meta" : "control"],
        });
        shell.sendInputEvent({ type: "keyUp", keyCode });
      }, keyCode);
    await shortcut("T");
    await expect(win.locator("#browserTabs [data-tab-id]")).toHaveCount(2);
    await shortcut("W");
    await expect(win.locator("#browserTabs [data-tab-id]")).toHaveCount(1);
    await expect(win.locator("#browserAddress")).toBeFocused();
    expect(
      await win.evaluate(() =>
        (window as any).electronAPI
          .getAdapterPackages()
          .then((packages: any[]) => packages.filter((pkg) => pkg.file.endsWith(".ata"))),
      ),
    ).toEqual([]);
    // 新标签页和地址栏都支持直达。用独立的临时路径代替系统保存对话框。
    await win.locator("#newtabSearch").fill(`${origin}/plain`);
    await win.locator("#newtabSearch").press("Enter");
    await committed(`${origin}/plain`);
    const savePath = path.join(dir, "browser-test.txt");
    await app.evaluate(
      ({ webContents }, { origin, savePath }) => {
        const tab = webContents.getAllWebContents().find((w) => w.getURL() === `${origin}/plain`)!;
        tab.session.once("will-download", (_, item) => item.setSavePath(savePath));
        tab.downloadURL(`${origin}/download`);
        tab.sendInputEvent({
          type: "keyDown",
          keyCode: "J",
          modifiers: [process.platform === "darwin" ? "meta" : "control"],
        });
      },
      { origin, savePath },
    );
    const downloads = win.locator("#downloadsContainer");
    await expect(downloads).toContainText("已完成");
    await expect(downloads).toContainText(savePath);
    expect(fs.readFileSync(savePath, "utf8")).toBe("hello browser");
    await win.locator("#agentWorkspace").getByRole("button", { name: "返回浏览" }).click();
    await inspectSite(`${origin}/plain`, 'document.getElementById("open").click()');
    await committed(`${origin}/popup`);
    const popupState = await win.evaluate(() => (window as any).electronAPI.getBrowserState());
    expect(popupState.tabs, JSON.stringify(popupState)).toHaveLength(2);
    await expect(win.locator("#browserTabs [data-tab-id]")).toHaveCount(2);
    await navigate(`${origin}/second`);
    await win.locator("#browserBack").click();
    await committed(`${origin}/popup`);
    await win.locator("#browserForward").click();
    await committed(`${origin}/second`);
    await win.getByRole("button", { name: "网页工具", exact: true }).click();
    await win.locator("#browserHistory").click();
    await expect(
      win.locator("#browser-history").getByText(`${origin}/plain`, { exact: true }),
    ).toBeVisible();
    await expect(
      win.locator("#browser-history").getByText(`${origin}/popup`, { exact: true }),
    ).toBeVisible();
    expect(await win.evaluate(() => (window as any).electronAPI.getRecords())).toEqual([]);
    await win.evaluate(async () => {
      const api = (window as any).electronAPI;
      await api.createProfile("Test profile");
      const profiles = await api.getProfiles();
      await api.switchProfile(profiles.find((profile: any) => profile.name === "Test profile").id);
    });
    expect(await win.evaluate(() => (window as any).electronAPI.getBrowserHistory())).toEqual([]);
    await win.evaluate(() => (window as any).electronAPI.switchProfile("default"));
    await expect(win.locator("#browserTabs [data-tab-id]")).toHaveCount(2);

    await navigate(`${origin}/video`);
    expect(
      await inspectSite(
        `${origin}/video`,
        '!!document.querySelector("[data-acuminata-native-player]")',
      ),
    ).toBe(false);
    await expect
      .poll(() => inspectSite(`${origin}/video`, 'document.querySelector("video").currentTime'))
      .toBeGreaterThan(0);
    const failedTakeover = await inspectSite(
      `${origin}/video`,
      `(async () => {
      const original = document.querySelector("video");
      const src = original.currentSrc;
      const result = await (${nativePlayer.takeoverNativePlayer.toString()})({
        index: 0, src, nativeSrc: "/unsupported-media",
      });
      return { fallback: result.fallback, originalPreserved: original.currentSrc === src && !original.paused };
    })()`,
    );
    expect(failedTakeover).toEqual({ fallback: true, originalPreserved: true });
    await win.evaluate(() =>
      (window as any).electronAPI.loadAdapterPackage(
        JSON.stringify({
          format: "acuminata.ata",
          version: 1,
          name: "Fixture video package",
          sites: ["127.0.0.1"],
          capabilities: [{ id: "playerTakeover" }],
        }),
        "fixture.ata",
      ),
    );
    await expect(win.getByText("Acuminata 播放器", { exact: true })).toBeVisible({
      timeout: 20_000,
    });
    const native = 'document.querySelector("video[data-acuminata-native-player]")';
    await inspectSite(`${origin}/video`, `${native}.currentTime = 8`);
    await expect
      .poll(() =>
        win.evaluate(async () => {
          const entries = await (window as any).electronAPI.getContinueWatching();
          return entries[0]?.position || 0;
        }),
      )
      .toBeGreaterThanOrEqual(8);
    const videoTabId = await win.evaluate(() =>
      (window as any).electronAPI.getBrowserState().then((state: any) => state.activeTabId),
    );
    await win.locator("#browserNewTab").click();
    await win.evaluate((id) => (window as any).electronAPI.closeBrowserTab(id), videoTabId);
    await expect(win.getByRole("heading", { name: "继续观看" })).toBeVisible();
    await win.getByRole("button", { name: /Fixture video\s+0:/ }).click();
    await expect(win.getByText("Acuminata 播放器", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
    await expect
      .poll(() =>
        inspectSite(
          `${origin}/video`,
          `Math.max(...Array.from(document.querySelectorAll("video"), (video) => video.currentTime))`,
        ),
      )
      .toBeGreaterThanOrEqual(8);
    await win.evaluate(() =>
      (window as any).electronAPI.setAdapterPackageEnabled("fixture.ata", false),
    );
    await expect(win.getByText("Acuminata 播放器", { exact: true })).toHaveCount(0);
    await committed(`${origin}/video`);
    expect(await inspectSite(`${origin}/video`, `!!(${native})`)).toBe(false);

    await app.close();
    app = await launch();
    const reopened = await app.firstWindow({ timeout: 15000 });
    await reopened.waitForSelector("body[data-app-ready='1']");
    await expect(reopened.locator("#browserAddress")).toHaveValue(`${origin}/video`);
    expect(
      await reopened.evaluate(async () => {
        const packages = await (window as any).electronAPI.getAdapterPackages();
        return packages.find((pkg: any) => pkg.file === "fixture.ata")?.enabled;
      }),
    ).toBe(false);
    await reopened.evaluate(() =>
      (window as any).electronAPI.setAdapterPackageEnabled("fixture.ata", true),
    );
    await expect(reopened.getByText("Acuminata 播放器", { exact: true })).toBeVisible({
      timeout: 15_000,
    });
  } finally {
    await app?.close();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
