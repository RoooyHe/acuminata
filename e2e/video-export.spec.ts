import { test, expect, _electron as electron, type ElectronApplication } from "@playwright/test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";

const ROOT = path.join(__dirname, "..");

test("播放器下载以网页标题导出独立 MP4", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ac-video-e2e-"));
  let app: ElectronApplication | undefined;
  const server = http.createServer((req, res) => {
    if (req.url === "/media.m3u8") {
      res.writeHead(200, { "content-type": "application/vnd.apple.mpegurl" });
      res.end(
        [
          "#EXTM3U",
          "#EXT-X-VERSION:3",
          "#EXT-X-TARGETDURATION:1",
          "#EXTINF:1,\n/segment-0.ts\n#EXTINF:1,\n/segment-1.ts",
          "#EXT-X-ENDLIST",
          "",
        ].join("\n"),
      );
    } else if (/^\/segment-[01]\.ts$/.test(req.url || "")) {
      res.writeHead(200, { "content-type": "video/mp2t" });
      res.end(fs.readFileSync(path.join(ROOT, "test", "fixtures", "media", req.url!.slice(1))));
    } else {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(
        '<title>演示: 视频/片段</title><video muted autoplay controls src="/media.m3u8"></video>',
      );
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no server");
  const url = "http://127.0.0.1:" + address.port + "/video";
  try {
    app = await electron.launch({
      args: [path.join(ROOT, "out/main/index.js"), "--user-data-dir=" + path.join(dir, "profile")],
      cwd: ROOT,
      env: {
        ...process.env,
        ACUMINATA_DB_PATH: path.join(dir, "tracker.db"),
        ACUMINATA_APP_ROOT: ROOT,
        ACUMINATA_CLASH_DIR: path.join(dir, "clash"),
        ACUMINATA_ADAPTER_DIR: path.join(dir, "adapters"),
      },
      timeout: 15000,
    });
    const win = await app.firstWindow({ timeout: 12000 });
    await win.waitForSelector("body[data-app-ready='1']", { timeout: 8000 });
    await win.evaluate(async (url) => {
      const api = (window as any).electronAPI;
      await api.loadAdapterPackage(
        JSON.stringify({
          format: "acuminata.ata",
          version: 1,
          name: "Video",
          sites: ["127.0.0.1"],
          capabilities: [{ id: "playerTakeover" }],
        }),
        "fixture.ata",
      );
      await api.openUrl(url);
    }, url);
    const native = () =>
      app!.evaluate(async ({ webContents }, url) => {
        const tab = webContents.getAllWebContents().find((w) => w.getURL() === url);
        return tab?.executeJavaScript(
          'document.querySelector("video[data-acuminata-native-player]")?.src',
        );
      }, url);
    await expect.poll(native, { timeout: 10000 }).toMatch(/^acuminata:\/\/app\/media/);
    const src = await native();
    const file = path.join(dir, "独立文件.mp4");
    await app.evaluate(
      ({ dialog, webContents }, { file, url, src }) => {
        (dialog as any).showSaveDialog = async (_win, options) => {
          (globalThis as any).suggested = options.defaultPath;
          return { canceled: false, filePath: file };
        };
        (dialog as any).showMessageBox = async (_win, options) => {
          (globalThis as any).failure = options.detail;
          return { response: 0 };
        };
        const tab = webContents.getAllWebContents().find((w) => w.getURL() === url)!;
        tab.session.once("will-download", (ev, item) => {
          if (!ev.defaultPrevented) item.setSavePath(file + ".unexpected");
        });
        tab.downloadURL(src);
      },
      { file, url, src },
    );
    await expect
      .poll(() => app!.evaluate(() => (globalThis as any).suggested), { timeout: 8000 })
      .toBeTruthy();
    expect(path.basename(await app.evaluate(() => (globalThis as any).suggested))).toBe(
      "演示 视频 片段.mp4",
    );
    await expect
      .poll(
        () =>
          win.evaluate(async () => (await (window as any).electronAPI.getDownloads())[0]?.state),
        { timeout: 10000 },
      )
      .toBe("completed");
    expect(fs.readFileSync(file).toString("ascii", 4, 8)).toBe("ftyp");
    expect(fs.existsSync(file + ".unexpected")).toBe(false);
  } finally {
    await app?.close();
    server.closeAllConnections();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
