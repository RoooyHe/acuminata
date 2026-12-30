const assert = require("assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { app, BrowserWindow } = require("electron");
const { createBrowser } = require("../src/main/browser/index");
const { loadAdapters } = require("../src/modules/adapters/loader.ts");
const { registerMediaScheme, parseProxyUrl } = require("../src/main/media/proxy.ts");

const FIXTURES = path.join(__dirname, "fixtures", "media");
const TIMEOUT_MS = 180000;
const LATE_PLAYBACK_DELAY_MS = 11000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

registerMediaScheme();
// 测试是 `electron test/native-takeover.electron.js` 起的：getAppPath() 是 test/，
// 站点页的预加载脚本（播放门加速 + 自动点按钮）会指空。指回仓库根，播放门场景才和真实应用一致。
app.setAppPath(path.join(__dirname, ".."));
// CI and unattended runs can be backgrounded; Chromium must not suspend the fixture's only video.
app.commandLine.appendSwitch("disable-background-media-suspend");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
// 隐藏/被遮挡的窗口里 Chromium 会把定时器压到一秒一次；播放门的倒计时靠秒级定时器。
app.commandLine.appendSwitch("disable-background-timer-throttling");

async function checkScenario(sitePage, requests, scenario) {
  const failures = [];
  const expect = (condition, message) => {
    if (!condition) failures.push(`${scenario.name}: ${message}`);
  };
  const playingBefore = requests.filter((url) => url.startsWith("/playing")).length;
  sitePage.open(`${scenario.origin}${scenario.path}`);
  const contents = sitePage.webContents;
  sitePage.view.setBounds({ x: 0, y: 0, width: 1000, height: 700 });

  const loadDeadline = Date.now() + 20000;
  while (
    (requests.filter((url) => url.startsWith("/playing")).length === playingBefore ||
      contents.isLoading()) &&
    Date.now() < loadDeadline
  ) {
    await sleep(50);
  }

  const after = await contents.executeJavaScript(`(async () => {
    const original = document.getElementById("site-player");
    const read = () => {
      const native = document.querySelector("video[data-acuminata-native-player]");
      const originalRect = original.getBoundingClientRect();
      const nativeRect = native && native.getBoundingClientRect();
      const thirdParty = document.getElementById("third-party");
      const thirdPartyToo = document.getElementById("third-party-too");
      return {
        originalConnected: original.isConnected,
        originalPaused: original.paused,
        originalTime: original.currentTime,
        originalCurrentSrc: original.currentSrc,
        originalReadyState: original.readyState,
        originalNetworkState: original.networkState,
        originalVisibility: getComputedStyle(original).visibility,
        originalRect: {
          x: originalRect.x, y: originalRect.y,
          width: originalRect.width, height: originalRect.height,
        },
        thirdPartyVisibility: thirdParty ? getComputedStyle(thirdParty).visibility : null,
        thirdPartyTooVisibility: thirdPartyToo ? getComputedStyle(thirdPartyToo).visibility : null,
        native: native ? {
          paused: native.paused,
          ended: native.ended,
          time: native.currentTime,
          src: native.src,
          controls: native.controls,
          muted: native.muted,
          error: native.error && native.error.message,
          parentId: native.parentElement.id,
          visibility: getComputedStyle(native).visibility,
          rect: {
            x: nativeRect.x, y: nativeRect.y,
            width: nativeRect.width, height: nativeRect.height,
          },
        } : null,
      };
    };
    const deadline = Date.now() + 20000;
    let first = read();
    while (Date.now() < deadline) {
      first = read();
      if (
        first.originalPaused && first.originalNetworkState === HTMLMediaElement.NETWORK_NO_SOURCE &&
        first.native && !first.native.paused && first.native.time > 0
      ) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    return { before: window.beforeNativeTakeover, first, second: read() };
  })()`);
  const before = after.before;

  const sameRect = (a, b) =>
    !!a && !!b && ["x", "y", "width", "height"].every((key) => Math.abs(a[key] - b[key]) < 1);

  expect(before && !before.paused && before.time > 0, "original was not playing before takeover");
  expect(before && !before.error, "original playback failed: " + (before && before.error));
  expect(
    before && before.currentSrc === `${scenario.origin}/watch` && before.sourceAttribute === null,
    "resource did not come from currentSrc on an extensionless <source>: " + JSON.stringify(before),
  );
  expect(after.first.originalConnected, "original was removed from layout");
  expect(
    after.first.originalPaused &&
      after.first.originalReadyState === 0 &&
      after.first.originalNetworkState === 3,
    "original was not paused and unloaded",
  );
  expect(after.first.originalVisibility === "hidden", "original remains visible");
  expect(sameRect(before && before.rect, after.first.originalRect), "original layout box changed");
  expect(after.first.native && !after.first.native.error, "native playback failed");
  expect(
    after.first.native && !after.first.native.paused && !after.first.native.ended,
    "native player is not playing",
  );
  expect(after.first.native && after.first.native.controls, "native controls are unavailable");
  expect(
    after.first.native && after.first.native.visibility === "visible",
    "native player is hidden",
  );
  expect(
    after.first.native && before && after.first.native.muted === before.muted,
    "native muted state differs from the original",
  );
  expect(
    sameRect(before && before.rect, after.first.native && after.first.native.rect),
    "native geometry differs",
  );
  expect(
    after.second.originalTime === after.first.originalTime,
    "original time advanced after takeover",
  );
  expect(
    after.second.native && after.second.native.time > after.first.native.time,
    "native time did not advance",
  );

  if (scenario.name === "adapter hide+mount") {
    expect(
      after.first.native && after.first.native.parentId === "native-mount",
      "native player did not use the first matching mount fallback",
    );
    expect(
      after.first.thirdPartyVisibility === "hidden" &&
        after.first.thirdPartyTooVisibility === "hidden",
      "adapter hide rule did not hide every matching element",
    );
  } else {
    expect(
      after.first.native && after.first.native.parentId === "original-parent",
      "generic fallback did not use the original video parent",
    );
    expect(after.first.thirdPartyVisibility !== "hidden", "generic fallback applied custom hiding");
  }

  if (scenario.name === "malformed playback") {
    expect(
      scenario.warnings.length === 1 &&
        scenario.warnings[0].file === "broken.json" &&
        typeof scenario.warnings[0].message === "string" &&
        scenario.warnings[0].message.length > 0,
      "invalid selector did not emit one adapter warning: " + JSON.stringify(scenario.warnings),
    );
  } else {
    expect(scenario.warnings.length === 0, "valid playback emitted a warning");
  }

  if (after.second.native) {
    const proxied = parseProxyUrl(new URL(after.second.native.src));
    expect(
      proxied &&
        proxied.scope === "app" &&
        proxied.mediaKey &&
        proxied.upstream === `${scenario.origin}/watch`,
      "native player did not use the original currentSrc through app scope",
    );
  } else {
    failures.push(`${scenario.name}: native player is missing after playback`);
  }

  if (failures.length) {
    console.error("before: " + JSON.stringify(before));
    console.error("after: " + JSON.stringify(after));
  }
  return { failures, after, before };
}

function frameTree(frame, out = []) {
  out.push(frame);
  for (const child of frame.frames || []) frameTree(child, out);
  return out;
}

/** 站点播放器所在的 frame（iframe）里的播放器状态。 */
async function readFramePlayerState(contents) {
  for (const frame of frameTree(contents.mainFrame)) {
    if (frame === contents.mainFrame) continue;
    const state = await frame
      .executeJavaScript(
        `(() => {
        const site = document.querySelector("video");
        const native = document.querySelector("video[data-acuminata-native-player]");
        return {
          hasSite: !!site,
          siteSrc: site ? site.currentSrc : null,
          sitePaused: site ? site.paused : null,
          siteVisibility: site ? getComputedStyle(site).visibility : null,
          nativeSrc: native ? native.src : null,
          nativeTime: native ? native.currentTime : null,
          nativeError: native && native.error ? native.error.message : null,
          configUrl:
            window.parent && window.parent.MacPlayer ? window.parent.MacPlayer.PlayUrl : null,
          hlsDestroyed: window.hlsDestroyed === true,
        };
      })()`,
      )
      .catch(() => null);
    if (state && state.hasSite) return state;
  }
  return null;
}

/**
 * 站点播放器在 iframe 里、<video> 上只有 blob: 地址（hls.js 那类 MSE 播放器）、
 * 真实地址在父页面的播放器配置里——这个形状下也要接管成原生播放器。
 */
/** 等站点页真的导航到目标地址（上一个场景的页面还在时不能开始看状态）。 */
async function waitForNavigation(contents, path) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (contents.getURL().includes(path) && !contents.isLoading()) return true;
    await sleep(50);
  }
  return false;
}

async function checkFrameScenario(sitePage, scenario) {
  const failures = [];
  const expect = (condition, message) => {
    if (!condition) failures.push(`${scenario.name}: ${message}`);
  };
  sitePage.open(`${scenario.origin}${scenario.path}`);
  sitePage.view.setBounds({ x: 0, y: 0, width: 1000, height: 700 });
  const contents = sitePage.webContents;
  await waitForNavigation(contents, scenario.path);
  const deadline = Date.now() + 30000;
  let state = null;
  while (Date.now() < deadline) {
    state = await readFramePlayerState(contents);
    if (state && state.nativeSrc && state.nativeTime > 0) break;
    await sleep(100);
  }
  expect(!!state, "站点播放器所在的 frame 没找到");
  if (state) {
    expect(!!state.nativeSrc, "接管后没有原生播放器");
    expect(state.nativeTime > 0, "原生播放器没有在播放");
    expect(!state.nativeError, "原生播放器播放出错: " + state.nativeError);
    expect(state.sitePaused, "站点播放器没有停下");
    expect(state.siteVisibility === "hidden", "站点播放器仍然可见");
    expect(state.hlsDestroyed, "适配器的 stop 表达式没有执行");
    const proxied = state.nativeSrc ? parseProxyUrl(new URL(state.nativeSrc)) : null;
    expect(
      proxied && proxied.scope === "app" && proxied.upstream === `${scenario.origin}/watch`,
      "原生播放器没有走 app 作用域的代理拿真实地址: " + state.nativeSrc,
    );
  }
  return { failures, state };
}

/**
 * 站点有播放门（倒计时 + aria-disabled）时：倒计时被跳过、门被替用户点开，
 * 然后照常接管成原生播放器（ADR-0014）。
 */
async function checkGateScenario(sitePage, scenario) {
  const failures = [];
  const expect = (condition, message) => {
    if (!condition) failures.push(`${scenario.name}: ${message}`);
  };
  const started = Date.now();
  sitePage.open(`${scenario.origin}${scenario.path}`);
  sitePage.view.setBounds({ x: 0, y: 0, width: 1000, height: 700 });
  const contents = sitePage.webContents;
  await waitForNavigation(contents, scenario.path);
  const deadline = Date.now() + 30000;
  let state = null;
  while (Date.now() < deadline) {
    state = await readFramePlayerState(contents);
    if (state && state.nativeSrc && state.nativeTime > 0) break;
    await sleep(50);
  }
  const elapsed = Date.now() - started;
  const gateClicked = await contents
    .executeJavaScript("String(window.gateClicked)")
    .catch((e) => "ERR " + e.message);
  expect(gateClicked === "true", `播放门没有被替用户点开（gateClicked=${gateClicked}）`);
  expect(elapsed < 2500, `倒计时没有被跳过（接管用了 ${elapsed}ms）`);
  expect(!!state, "站点播放器所在的 frame 没找到");
  if (state) {
    expect(!!state.nativeSrc, "接管后没有原生播放器");
    expect(state.nativeTime > 0, "原生播放器没有在播放");
    expect(!state.nativeError, "原生播放器播放出错: " + state.nativeError);
    expect(state.sitePaused, "站点播放器没有停下");
    const proxied = state.nativeSrc ? parseProxyUrl(new URL(state.nativeSrc)) : null;
    expect(
      proxied && proxied.scope === "app" && proxied.upstream === `${scenario.origin}/watch`,
      "原生播放器没有走 app 作用域的代理: " + state.nativeSrc,
    );
  }
  return { failures, state, elapsed };
}
async function main() {
  await app.whenReady();
  app.on("window-all-closed", () => {});

  const seg0 = fs.readFileSync(path.join(FIXTURES, "segment-0.ts"));
  const seg1 = fs.readFileSync(path.join(FIXTURES, "segment-1.ts"));
  const requests = [];
  let origin = "";

  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url.startsWith("/player.html") || req.url.startsWith("/adapter.html")) {
      const custom = req.url.startsWith("/adapter.html");
      const delay = custom ? 0 : LATE_PLAYBACK_DELAY_MS;
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html><head></head>
        <body style="margin: 20px">
          ${
            custom
              ? `<div id="native-mount" class="MacPlayer" style="margin-left: 30px">
            <div id="original-parent" style="margin-left: 15px">`
              : `<div id="original-parent">`
          }
            <video id="site-player" muted style="width: 480px; height: 270px">
              <source id="site-source" type="application/vnd.apple.mpegurl">
            </video>
          </div>
          ${
            custom
              ? `<div id="third-party" class="dplayer">third-party player</div>
            <div id="third-party-too" class="artplayer">second third-party player</div>
          </div>
          <script>var maccms = {};</script>`
              : ""
          }
          <script>
            const sitePlayer = document.getElementById("site-player");
            window.beforeNativeTakeover = null;
            function recordOriginalPlayback() {
              if (window.beforeNativeTakeover) return;
              if (!sitePlayer.paused && sitePlayer.currentTime > 0) {
                const rect = sitePlayer.getBoundingClientRect();
                window.beforeNativeTakeover = {
                  paused: sitePlayer.paused,
                  time: sitePlayer.currentTime,
                  currentSrc: sitePlayer.currentSrc,
                  sourceAttribute: sitePlayer.getAttribute("src"),
                  muted: sitePlayer.muted,
                  error: sitePlayer.error && sitePlayer.error.message,
                  rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                };
                fetch("/playing");
                clearInterval(playbackObserver);
              }
            }
            const playbackObserver = setInterval(recordOriginalPlayback, 1);
            setTimeout(() => {
              document.getElementById("site-source").src = "/watch";
              sitePlayer.load();
              sitePlayer.play();
              recordOriginalPlayback();
            }, ${delay});
          </script>
        </body></html>`);
      return;
    }
    if (req.url.startsWith("/gate-player.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html><head></head>
        <body style="margin: 0">
          <div id="slot" style="width: 640px; height: 360px; background: #000"></div>
          <a id="gate" aria-disabled="true" href="javascript:;">请稍候 3</a>
          <script>
            var maccms = {};
            const gate = document.getElementById("gate");
            let count = 3;
            const timer = setInterval(() => {
              count--;
              gate.innerHTML = "请稍候 " + count;
              if (count <= 0) {
                clearInterval(timer);
                gate.setAttribute("aria-disabled", "false");
                gate.innerHTML = "▶ 播放";
              }
            }, 1000);
            gate.addEventListener("click", () => {
              window.gateClicked = true;
              const frame = document.createElement("iframe");
              frame.src = "/plain-player.html";
              frame.style.cssText = "width: 640px; height: 360px; border: 0";
              document.getElementById("slot").appendChild(frame);
            });
          </script>
        </body></html>`);
      return;
    }
    if (req.url.startsWith("/plain-player.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html><head></head>
        <body style="margin: 0; background: #000">
          <video id="site" src="/watch" muted style="width: 640px; height: 360px"></video>
          <script>document.getElementById("site").play().catch(() => {});</script>
        </body></html>`);
      return;
    }
    if (req.url.startsWith("/iframe-player.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html><head></head>
        <body style="margin: 0">
          <script>var maccms = {};</script>
          <script>
            window.MacPlayer = {
              PlayUrl: "${origin}/watch",
              FullUrl: "${origin}/watch",
              JsonUrl: "${origin}/watch",
              PlayType: "auto",
            };
          </script>
          <iframe id="player" src="/mse-player.html"
            style="width: 640px; height: 360px; border: 0"></iframe>
        </body></html>`);
      return;
    }
    if (req.url.startsWith("/mse-player.html")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(`<!doctype html>
        <html><head></head>
        <body style="margin: 0; background: #000">
          <div id="playerCnt"></div>
          <script>
            const dp = { hls: { destroy() { window.hlsDestroyed = true; } } };
            const siteVideo = document.createElement("video");
            siteVideo.muted = true;
            siteVideo.style.width = "640px";
            siteVideo.style.height = "360px";
            document.getElementById("playerCnt").appendChild(siteVideo);
            // MSE 播放器：<video> 上只有 blob: 地址，真实地址在父页面的播放器配置里。
            siteVideo.src = "blob:${origin}/fake-mse-source";
            // 假装这个 MSE 播放器正在放（接管后才算停下）。
            let playing = true;
            Object.defineProperty(siteVideo, "paused", { get: () => !playing });
            Object.defineProperty(siteVideo, "ended", { value: false });
            Object.defineProperty(siteVideo, "currentTime", { value: 3 });
            Object.defineProperty(siteVideo, "readyState", { value: 4 });
            siteVideo.pause = function () { playing = false; };
            window.siteVideo = siteVideo;
          </script>
        </body></html>`);
      return;
    }
    if (req.url === "/playing") {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.url === "/watch") {
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      res.end(
        [
          "#EXTM3U",
          "#EXT-X-VERSION:3",
          "#EXT-X-TARGETDURATION:1",
          "#EXT-X-MEDIA-SEQUENCE:0",
          "#EXT-X-PLAYLIST-TYPE:VOD",
          "#EXTINF:1.00000,",
          `${origin}/segment-0.ts`,
          "#EXTINF:1.00000,",
          `${origin}/segment-1.ts`,
          "#EXT-X-ENDLIST",
          "",
        ].join("\n"),
      );
      return;
    }
    if (req.url === "/segment-0.ts" || req.url === "/segment-1.ts") {
      const body = req.url === "/segment-1.ts" ? seg1 : seg0;
      const range = req.headers.range;
      if (range) {
        const match = /bytes=(\d+)-(\d*)/.exec(range);
        const start = Number(match[1]);
        const end = match[2] ? Number(match[2]) : body.length - 1;
        const slice = body.subarray(start, end + 1);
        res.writeHead(206, {
          "Content-Type": "video/mp2t",
          "Content-Range": `bytes ${start}-${end}/${body.length}`,
          "Accept-Ranges": "bytes",
          "Content-Length": slice.length,
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, {
        "Content-Type": "video/mp2t",
        "Accept-Ranges": "bytes",
        "Content-Length": body.length,
      });
      res.end(body);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;

  let adapters = [];
  let warnings = [];
  const hostWindow = new BrowserWindow({
    show: true,
    width: 1000,
    height: 700,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const sitePage = createBrowser({
    hostWindow,
    getAdapters: () => adapters,
    getWatchlist: () => [],
    onVisit: () => null,
    onAdapterWarning: (file, message) => warnings.push({ file, message }),
  });
  hostWindow.on("resize", () => {
    if (!sitePage.view) return;
    const { width, height } = hostWindow.getContentBounds();
    sitePage.view.setBounds({ x: 0, y: 0, width, height });
  });

  // 能力只由 .ata 包授予：测试里的包按这个形状给。
  const declared = ({ file, sites, options }) => ({
    file,
    format: "ata",
    sites,
    capabilities: [{ id: "playerTakeover", options }],
  });

  const scenarios = [
    {
      // 声明了「播放器接管」但不给选项：通用接管。
      name: "generic fallback",
      path: "/player.html",
      adapters: [declared({ file: "generic.ata", sites: ["127.0.0.1"] })],
    },
    {
      name: "adapter hide+mount",
      path: "/adapter.html",
      adapters: [
        declared({
          file: "maccms.ata",
          sites: ["127.0.0.1"],
          options: {
            mount: ["#MacPlayer", ".MacPlayer"],
            hide: [".dplayer", ".artplayer", "#MacPlayer > iframe", ".MacPlayer > iframe"],
            stop: "dp.hls && dp.hls.destroy()",
          },
        }),
        {
          file: "unrelated.json",
          detect: { pageGlobal: "unrelatedplatform" },
          collect: [{ field: "broken", selector: "[", attr: "text" }],
        },
      ],
    },
    {
      name: "malformed playback",
      path: "/adapter.html?malformed=1",
      adapters: [
        {
          ...declared({
            file: "broken.json",
            sites: ["127.0.0.1"],
            options: { hide: ["["], mount: ".MacPlayer" },
          }),
          detect: { pageGlobal: "maccms" },
        },
      ],
    },
  ];

  const failures = [];
  for (const scenario of scenarios) {
    adapters = scenario.adapters;
    warnings = [];
    Object.assign(scenario, { origin, warnings });
    const result = await checkScenario(sitePage, requests, scenario);
    failures.push(...result.failures);
    if (!result.failures.length) {
      console.log(
        `  ✓ ${scenario.name}: native app player advanced ` +
          `${(result.after.second.native.time - result.after.first.native.time).toFixed(2)}s ` +
          `in 0.40s at ${result.before.rect.width}x${result.before.rect.height}`,
      );
    }
  }

  const frameScenario = {
    name: "iframe + MSE player",
    path: "/iframe-player.html",
    adapters: [
      {
        ...declared({
          file: "maccms.ata",
          sites: ["127.0.0.1"],
          options: { hide: [".dplayer"], mount: [], stop: "dp.hls && dp.hls.destroy()" },
        }),
        detect: { pageGlobal: "maccms" },
      },
    ],
  };
  adapters = frameScenario.adapters;
  warnings = [];
  frameScenario.origin = origin;
  const frameResult = await checkFrameScenario(sitePage, frameScenario);
  failures.push(...frameResult.failures);
  if (!frameResult.failures.length) {
    console.log("  ✓ iframe + MSE player: native app player took over inside the frame");
  }

  const gateScenario = {
    name: "play gate",
    path: "/gate-player.html",
    adapters: [declared({ file: "generic.ata", sites: ["127.0.0.1"] })],
  };
  adapters = gateScenario.adapters;
  warnings = [];
  gateScenario.origin = origin;
  const gateResult = await checkGateScenario(sitePage, gateScenario);
  failures.push(...gateResult.failures);
  if (!gateResult.failures.length) {
    console.log(
      `  ✓ play gate: gate clicked and native app player took over in ${gateResult.elapsed}ms`,
    );
  }

  // 接管之后视图缩小：原生播放器跟着原播放器（只是藏起来）的布局盒走。
  adapters = [declared({ file: "generic.ata", sites: ["127.0.0.1"] })];
  sitePage.open(`${origin}/player.html`);
  sitePage.view.setBounds({ x: 0, y: 0, width: 1000, height: 700 });
  const resizeDeadline = Date.now() + 20000;
  let nativeReady = false;
  while (!nativeReady && Date.now() < resizeDeadline) {
    nativeReady = await sitePage.webContents.executeJavaScript(
      `!!document.querySelector("video[data-acuminata-native-player]")`,
    );
    if (!nativeReady) await sleep(100);
  }
  sitePage.view.setBounds({ x: 0, y: 0, width: 600, height: 400 });
  await sleep(800);
  const resized = await sitePage.webContents.executeJavaScript(`(() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; };
    const n = document.querySelector("video[data-acuminata-native-player]");
    const o = document.querySelector("video:not([data-acuminata-native-player])");
    return n && o ? { native: box(n), original: box(o) } : null;
  })()`);
  const sameBox = (a, b) =>
    ["x", "y", "width", "height"].every((key) => Math.abs(a[key] - b[key]) < 1);
  if (resized && sameBox(resized.native, resized.original) && resized.native.width < 900) {
    console.log("  ✓ resized view: native player followed the original layout box");
  } else {
    failures.push("resized view: native player did not follow: " + JSON.stringify(resized));
  }

  // 没声明「播放器接管」的站点不接管：原播放器照常播。
  adapters = [];
  const undeclaredPlaying = requests.filter((url) => url.startsWith("/playing")).length;
  sitePage.open(`${origin}/player.html`);
  let undeclaredNative = false;
  const undeclaredDeadline = Date.now() + 15000;
  while (Date.now() < undeclaredDeadline) {
    undeclaredNative = await sitePage.webContents.executeJavaScript(
      `!!document.querySelector("video[data-acuminata-native-player]")`,
    );
    if (undeclaredNative) break;
    await sleep(100);
  }
  const undeclaredPlayed =
    requests.filter((url) => url.startsWith("/playing")).length > undeclaredPlaying;
  if (!undeclaredNative && undeclaredPlayed) {
    console.log("  ✓ undeclared site: original kept playing, no takeover");
  } else {
    failures.push(`undeclared site: native=${undeclaredNative} originalPlayed=${undeclaredPlayed}`);
  }

  // 「存到本机」不依赖接管：没声明能力时也认得出媒体地址，页面里也不出现原生播放器。
  const detected = await sitePage.openForMedia(`${origin}/player.html`);
  const detectedNative = await sitePage.webContents.executeJavaScript(
    `!!document.querySelector("video[data-acuminata-native-player]")`,
  );
  if (detected && detected.src === `${origin}/watch` && !detectedNative) {
    console.log("  ✓ local copy detection works without a declared takeover");
  } else {
    failures.push(
      "local copy detection without takeover: " + JSON.stringify({ detected, detectedNative }),
    );
  }

  adapters = [declared({ file: "generic.ata", sites: ["127.0.0.1"] })];
  const pending = sitePage.openForMedia(`${origin}/player.html?pending-close=1`);
  const pendingContents = sitePage.webContents;
  sitePage.newTab();
  const survivingContents = sitePage.webContents;
  sitePage.closeTab(pendingContents.id);
  await assert.rejects(pending, /已取消/);
  const destroyedDeadline = Date.now() + 5000;
  while (!pendingContents.isDestroyed() && Date.now() < destroyedDeadline) await sleep(50);
  if (pendingContents.isDestroyed() && !survivingContents.isDestroyed()) {
    console.log("  ✓ closing a tab rejects only its pending media detection");
  } else {
    failures.push("close cancellation: wrong contents was destroyed");
  }

  server.close();

  if (failures.length) {
    console.error("NATIVE TAKEOVER TEST FAILED");
    for (const failure of failures) console.error("  ✗ " + failure);
    console.error("requests: " + JSON.stringify(requests));
    return 1;
  }

  console.log(
    "NATIVE TAKEOVER TEST PASSED: generic, adapter hide+mount, malformed-selector fallback, iframe + MSE player, play gate, resize, undeclared site, and local-copy detection",
  );
  return 0;
}

const watchdog = setTimeout(() => {
  console.error("NATIVE TAKEOVER TEST FAILED: timed out after " + TIMEOUT_MS + "ms");
  app.exit(1);
}, TIMEOUT_MS);

main()
  .then((code) => {
    clearTimeout(watchdog);
    app.exit(code);
  })
  .catch((error) => {
    clearTimeout(watchdog);
    console.error("NATIVE TAKEOVER TEST FAILED: " + (error && error.stack ? error.stack : error));
    app.exit(1);
  });
