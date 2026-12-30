// Electron smoke test — boots the REAL app (src/main/index.ts) with the REAL preload and
// the REAL renderer page, against a throwaway database, and asserts:
//   1. window.electronAPI exists and every route is callable
//   2. every invoke channel round-trips (a handler is actually registered)
//   3. the renderer rendered real data read over IPC
//   4. 站点页打开真页面后自动采集、落库并更新渲染器
// Run with: npm run test:smoke

const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { app, BrowserWindow, Menu } = require("electron");
// Keep the fixture rendering when another desktop window covers the test.
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
const { loadPreloadRoutes } = require("./preload-routes");

const SEED_TITLE = "SMOKE 预置访问 α";
const SEED_WORK_TITLE = "SMOKE 预置作品 β";
const SEED_UNATTR_TITLE = "SMOKE 未归类 γ";
const SEED_VISIT_URL_A = "https://bilibili.com/video/smoke";
const SEED_VISIT_URL_B = "https://tvmao.com/kanju/smoke";
const SEED_EDITION = "中文字幕";
const SEED_DWELL_TEXT = "2分5秒";
const SEED_CANDIDATE_TITLE = "SMOKE 候选 ε";
// 站点页要开一个真页面：用本机 HTTP 伺服一份站点页夹具。
// 它的域名（127.0.0.1）因此要登记成站点，访问才落库（兴趣分析只管登记过的站点）。
const SITE_DOMAIN = "127.0.0.1";
const SITE_PATH = "/v/42";
const SITE_TITLE = "《冒烟作品》";
const TIMEOUT_MS = 120000;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-smoke-"));
const dbPath = path.join(tmpDir, "tracker.db");
process.env.ACUMINATA_DB_PATH = dbPath;
process.env.ACUMINATA_LOCAL_COPY_DIR = path.join(tmpDir, "local-copies");
// Clash 内核的工作目录也指到临时目录：冒烟测试不会起真内核，也不碰用户的机场配置。
process.env.ACUMINATA_CLASH_DIR = path.join(tmpDir, "clash");
// 冒烟测试是 `electron test/smoke.electron.js` 起的：getAppPath() 是 test/，
// 资源路径要显式指回仓库根。
process.env.ACUMINATA_APP_ROOT = path.join(__dirname, "..");
// 用户 .ata 包目录也指到临时目录：冒烟测试加载的包不碰真目录。
const adapterDir = path.join(tmpDir, "adapters");
process.env.ACUMINATA_ADAPTER_DIR = adapterDir;
// 站点页要验「链接状态」与「评分」两个能力：给本机站点预置一个包。
// 文件名与后面要加载的 afterRate 包相同——重新加载是原地覆盖，
// matchBySites 取第一个命中的包，所以选项能被后来的那份改掉。
fs.mkdirSync(adapterDir, { recursive: true });
fs.writeFileSync(
  path.join(adapterDir, "smoke-after-rate.ata"),
  JSON.stringify({
    format: "acuminata.ata",
    version: 1,
    name: "冒烟站点包",
    sites: [SITE_DOMAIN],
    capabilities: [{ id: "linkStatus" }, { id: "rating" }, { id: "playerTakeover" }],
  }),
  "utf8",
);
// 媒体代理的 scheme 要在 app ready 之前登记（Chromium 的规矩）。
// 冒烟测试是在 ready 之后才 require src/main/index.ts 的，所以这里先登记一次；
// src/main/index.ts 里那次是第二次，登记函数认得出来，直接跳过。
require("../src/main/media/proxy.ts").registerMediaScheme();

const routes = loadPreloadRoutes().routes;

async function seedDatabase() {
  const { RecordStore } = require("../src/database/record-store.ts");
  const store = new RecordStore(dbPath);
  await store.init();
  store.addWatchlist({ domain: "tvmao.com", label: "电视猫", color: "#fff" });
  // 站点页伺服在本机：登记它的域名，站点页开出来的访问才落库。
  store.addWatchlist({ domain: SITE_DOMAIN, label: "冒烟站点页", color: "#fff" });
  const ts = Date.now();
  // 预置一部作品，两个站点上是**同名版本**：详情必须分别显示各自的站点。
  const visit = store.recordWorkVisit({
    keys: [{ kind: "code", value: "SMOKE-CODE-1", confidence: "high" }],
    title: SEED_WORK_TITLE,
    timestamp: ts,
  });
  store.insertRecord({
    id: "smoke-1",
    url: SEED_VISIT_URL_A,
    title: SEED_TITLE,
    domain: "bilibili.com",
    matchedRule: "bilibili.com",
    tabId: 1,
    timestamp: ts,
    dwellTime: 125000,
    edition: SEED_EDITION,
    workId: visit.work.id,
  });
  store.insertRecord({
    id: "smoke-2",
    url: SEED_VISIT_URL_B,
    title: SEED_TITLE + " · 电视猫",
    domain: "tvmao.com",
    matchedRule: "tvmao.com",
    tabId: 2,
    timestamp: ts - 60000,
    edition: SEED_EDITION,
    workId: visit.work.id,
  });
  // 一条认不出作品的访问：降级路径，必须仍然可见可浏览。
  store.insertRecord({
    id: "smoke-unattributed-1",
    url: "https://bilibili.com/video/orphan",
    title: SEED_UNATTR_TITLE,
    domain: "bilibili.com",
    matchedRule: "bilibili.com",
    tabId: 2,
    timestamp: Date.now(),
    workId: null,
  });
  // 两路身份键指向不同作品：歧义必须在界面上可见，不是只写进控制台。
  store.recordWorkVisit({
    keys: [{ kind: "code", value: "SMOKE-CONFLICT-A", confidence: "high" }],
    title: "SMOKE 歧义甲",
    timestamp: ts - 120000,
  });
  store.recordWorkVisit({
    keys: [{ kind: "cover_hash", value: "c".repeat(32), confidence: "high" }],
    title: "SMOKE 歧义乙",
    timestamp: ts - 120000,
  });
  store.recordWorkVisit({
    keys: [
      { kind: "code", value: "SMOKE-CONFLICT-A", confidence: "high" },
      { kind: "cover_hash", value: "c".repeat(32), confidence: "high" },
    ],
    title: "SMOKE 歧义丙",
    timestamp: ts - 120000,
  });
  // 候选与推荐分表：候选池里的条目在界面上单独一面，不是推荐面板。
  store.importCandidates({
    adapterFile: "smoke.json",
    listName: "冒烟列表",
    domain: "smoke-cand.example",
    matchedRule: "smoke-cand.example",
    groupLabel: "冒烟站",
    entries: [
      {
        url: "https://smoke-cand.example/tv/1/",
        title: SEED_CANDIDATE_TITLE,
        cover: "https://smoke-cand.example/upload/vod/20260101-1/deadbeef.webp",
      },
    ],
  });
  store.importCandidates({
    adapterFile:"1wck.ata",domain:"111.1xck.cc",matchedRule:"111.1xck.cc",
    listName:"样本",groupLabel:"离线样本",
    entries:[{url:"https://111.1xck.cc/v5/999000-1-1.html",title:"原作：小溪 雪山之旅"}],
  });
  // 一条待审批动作：Agent 拦下的敏感网关工具（评分）。界面上要看得见、能拒绝。
  const conversationId = store.createConversation("analysis", "smoke");
  store.insertPendingActions(conversationId, [{ tool: "rate_visit", args: { rating: 4 } }]);
  const pendingId = store.getPendingActions()[0].id;
  fs.writeFileSync(dbPath, Buffer.from(store.export()));
  store.close();
  return pendingId;
}

function waitForWindow() {
  return new Promise((resolve, reject) => {
    const existing = BrowserWindow.getAllWindows()[0];
    if (existing) return resolve(existing);
    const timer = setTimeout(() => reject(new Error("no BrowserWindow was created")), TIMEOUT_MS);
    app.once("browser-window-created", (_, win) => {
      clearTimeout(timer);
      resolve(win);
    });
  });
}

function waitForLoad(win) {
  return new Promise((resolve) => {
    if (!win.webContents.isLoading()) return resolve();
    win.webContents.once("did-finish-load", resolve);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 站点页伺服：在本机开一个 HTTP 口，把站点页夹具发出去。
 * 站点页因此开的是**真页面**（真加载、真执行页内脚本），而不是假的对象。
 *
 * 伺服还发一份清单与两个分片：站点页里的 <video> 拉它们，经媒体代理改写
 * （去广告、地址改绝对）。广告段也备着：它若被请求过，说明广告没被去掉。
 */
function startSiteServer() {
  const html = fs.readFileSync(path.join(__dirname, "fixtures", "site-page.html"), "utf8");
  const seg0 = fs.readFileSync(path.join(__dirname, "fixtures", "media", "segment-0.ts"));
  const seg1 = fs.readFileSync(path.join(__dirname, "fixtures", "media", "segment-1.ts"));
  const requested = [];
  let origin = "";
  let manifest = "";
  const server = http.createServer((req, res) => {
    if(req.url==="/api/generate" && req.method==="POST"){
      let body="";
      req.on("data",data=>body+=data);
      req.on("end",()=>{
        const {model,prompt}=JSON.parse(body);
        const valid=model==="metadata-smoke" && prompt.includes("雪山之旅") && !prompt.includes("111.1xck.cc");
        res.writeHead(valid?200:400,{"Content-Type":"application/json"});
        res.end(JSON.stringify({response:JSON.stringify({items:[{id:0,author:"小溪",tags:["雪山","题外词"]}]})}));
      });
      return;
    }
    requested.push(req.url);
    if (req.url === "/media/index.m3u8") {
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      res.end(manifest);
      return;
    }
    if (req.url.startsWith("/media/segment-")) {
      const body = req.url.endsWith("segment-1.ts") ? seg1 : seg0;
      res.writeHead(200, {
        "Content-Type": "video/mp2t",
        "Accept-Ranges": "bytes",
        "Content-Length": body.length,
      });
      res.end(body);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    const popupUrl = `http://localhost:${server.address().port}/popup`;
    if (req.url === "/popup") {
      res.end("<title>Smoke popup</title>");
      return;
    }
    res.end(
      html.replace(
        "</body>",
        `<a id="sameHostLink" href="/v/43">同站链接</a>` +
          `<a id="popupLink" href="${popupUrl}" target="_blank">popup</a>` +
          `<a id="nonWebLink" href="mailto:smoke@example.com">mail</a></body>`,
      ),
    );
  });
  return new Promise((resolve) => {
    server.listen(0, () => {
      origin = `http://${SITE_DOMAIN}:${server.address().port}`;
      manifest = [
        "#EXTM3U",
        "#EXT-X-VERSION:3",
        "#EXT-X-TARGETDURATION:1",
        "#EXT-X-MEDIA-SEQUENCE:0",
        "#EXT-X-PLAYLIST-TYPE:VOD",
        "#EXTINF:1.00000,",
        `${origin}/media/segment-0.ts`,
        "#EXT-X-DISCONTINUITY",
        "#EXT-X-KEY:METHOD=NONE",
        "#EXTINF:3.00000,",
        "/media/ad-0.ts",
        "#EXT-X-DISCONTINUITY",
        "#EXTINF:1.00000,",
        `${origin}/media/segment-1.ts`,
        "#EXT-X-ENDLIST",
        "",
      ].join("\n");
      resolve({
        server,
        requested,
        manifest,
        seg0,
        seg1,
        url: `${origin}${SITE_PATH}`,
      });
    });
  });
}

/**
 * 站点页通路：界面上的「打开来源」→ 应用内站点页 → 采集 → 落库。
 *
 * 站点页开的是**真页面**（本机 HTTP 伺服），采集因此跑的是页面上真实的
 * collectPage——站点页注入页面与测试使用的是同一个函数（src/injected/collect.js）。
 * 库里多出来的那条访问、它归到的作品、界面上的作品行与统计，都是这条通路的产物。
 */
function activeBrowserTab(state) {
  return state && state.tabs.find((tab) => tab.id === state.activeTabId);
}

async function openSitePageAndWait(win, siteUrl) {
  await submitAddress(win, siteUrl);

  const deadline = Date.now() + 15000;
  let records = [];
  let browserState = null;
  while (Date.now() < deadline) {
    [records, browserState] = await Promise.all([
      win.webContents.executeJavaScript(`window.electronAPI.getRecords()`),
      win.webContents.executeJavaScript(`window.electronAPI.getBrowserState()`),
    ]);
    const active = activeBrowserTab(browserState);
    if (records.some((r) => r.url === siteUrl) && active && active.url === siteUrl) break;
    await sleep(50);
  }

  const mine = records.filter((r) => r.url === siteUrl);
  return {
    count: mine.length,
    record: mine[0] || null,
    browserState,
  };
}

function getSiteView(mainWin, contentsId) {
  const views = mainWin.contentView.children.filter(
    (child) => child.webContents && child.webContents !== mainWin.webContents && child !== ratingOverlayView(mainWin),
  );
  return contentsId
    ? views.find((child) => child.webContents.id === contentsId) || null
    : views[0] || null;
}

function ratingOverlayView(win) {
  return win.contentView.children.find((view) =>
    view.webContents && new URLSearchParams(view.webContents.getURL().split("?")[1]).has("rating-overlay")
  );
}

async function clickTab(win, tabId, close = false) {
  await win.webContents.executeJavaScript(`(() => {
    const selector = ${JSON.stringify(close ? "[data-close-tab-id]" : "[data-tab-id]")};
    const id = ${JSON.stringify(String(tabId))};
    const closing = ${JSON.stringify(close)};
    const button = Array.from(document.querySelectorAll(selector))
      .find((el) => (closing ? el.dataset.closeTabId : el.dataset.tabId) === id);
    if (!button) throw new Error("tab control not found: " + id);
    button.click();
  })()`);
}

async function waitForTabUrl(win, tabId, url) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const state = await win.webContents.executeJavaScript("window.electronAPI.getBrowserState()");
    const tab = state.tabs.find((entry) => entry.id === tabId);
    if (tab && tab.url === url && !tab.isLoading) return state;
    await sleep(50);
  }
  return null;
}

async function rightClickAt(contents, selector) {
  const target = await contents.executeJavaScript(`(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error("context-menu target not found");
    if (element.tagName !== "BODY") element.scrollIntoView({ block: "center" });
    const rect = element.getBoundingClientRect();
    return {
      x: Math.round(element.tagName === "BODY" ? rect.right - 10 : rect.x + rect.width / 2),
      y: Math.round(element.tagName === "BODY" ? rect.top + 10 : rect.y + rect.height / 2),
      href: element.href || "",
    };
  })()`);
  contents.sendInputEvent({ type: "mouseMove", x: target.x, y: target.y });
  contents.sendInputEvent({
    type: "mouseDown",
    x: target.x,
    y: target.y,
    button: "right",
    clickCount: 1,
  });
  contents.sendInputEvent({
    type: "mouseUp",
    x: target.x,
    y: target.y,
    button: "right",
    clickCount: 1,
  });
  return target;
}

async function submitAddress(win, address) {
  await win.webContents.executeJavaScript(`(() => {
    const input = document.getElementById("browserAddress");
    const form = document.getElementById("browserAddressForm");
    if (!input || !form) throw new Error("browser address form is missing");
    input.focus();
    input.value = ${JSON.stringify(address)};
    input.dispatchEvent(new Event("input", { bubbles: true }));
    form.requestSubmit();
  })()`);
}

async function waitForBrowserUrl(win, url) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const state = await win.webContents.executeJavaScript("window.electronAPI.getBrowserState()");
    const active = activeBrowserTab(state);
    if (active && active.url === url && !active.isLoading) return state;
    await sleep(50);
  }
  return null;
}

async function waitForBrowserState(win, predicate) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const state = await win.webContents.executeJavaScript("window.electronAPI.getBrowserState()");
    if (predicate(state)) return state;
    await sleep(50);
  }
  return null;
}

async function clickBrowserAction(win, action, expectedUrl) {
  await win.webContents.executeJavaScript(
    `document.getElementById(${JSON.stringify("browser" + action[0].toUpperCase() + action.slice(1))}).click()`,
  );
  return waitForBrowserUrl(win, expectedUrl);
}

// 界面上没有前进按钮（只有后退）：前进走同一条 IPC，照样验历史。
async function browserAction(win, action, expectedUrl) {
  await win.webContents.executeJavaScript(
    `window.electronAPI.browserAction(${JSON.stringify(action)})`,
  );
  return waitForBrowserUrl(win, expectedUrl);
}

async function setBrowserModeAndWait(win, mode) {
  await win.webContents.executeJavaScript(`document.getElementById("browserSettings").click()`);
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const state = await win.webContents.executeJavaScript("window.electronAPI.getBrowserState()");
    const visible = await win.webContents.executeJavaScript(
      `!document.getElementById("agentWorkspace").hidden`,
    );
    if (state.mode === mode && visible === (mode === "settings")) return state;
    await sleep(50);
  }
  return null;
}

// React 受控输入框：直接赋 value 不触发 onChange，要走原生 setter。
const SET_INPUT = `(selector, value) => {
  const el = document.querySelector(selector);
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}`;

// 界面是 React 渲染的：等它挂上再探（旧的实现是静态 DOM，一上来就在）。
async function waitForAppReady(win) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const ready = await win.webContents.executeJavaScript(`document.body.dataset.appReady === "1"`);
    if (ready) return;
    await sleep(50);
  }
}

let probe = null;

async function probeGlobalHistory(win, siteUrl) {
  return win.webContents.executeJavaScript(`(async () => {
   try {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const deadline = Date.now() + 10000;
    const container = () => document.getElementById("historyContainer");
    const openingVisit = ${JSON.stringify(Boolean(siteUrl))};
    const expectedTitles = openingVisit ? [${JSON.stringify(SITE_TITLE)}] :
      [${JSON.stringify(SEED_TITLE)}, ${JSON.stringify(SEED_UNATTR_TITLE)}];
    document.querySelector('[data-target="history"]').click();
    await window.electronAPI.setBrowserMode("settings");
    (${SET_INPUT})("#historySearchInput", "");
    let initialText = "";
    let initialActive = false;
    let hasDateGroup = false;
    while (Date.now() < deadline) {
      initialText = container() ? container().textContent : "";
      initialActive = document.getElementById("history").classList.contains("active");
      hasDateGroup = !!document.querySelector("#historyContainer .date-group-header");
      if (initialActive && expectedTitles.every((title) => initialText.includes(title))) break;
      await sleep(50);
    }

    if (!openingVisit) {
      (${SET_INPUT})("#historySearchInput", ${JSON.stringify(SEED_UNATTR_TITLE)});
      let searchText = "";
      while (Date.now() < deadline) {
        searchText = container().textContent;
        if (searchText.includes(${JSON.stringify(SEED_UNATTR_TITLE)}) &&
          !searchText.includes(${JSON.stringify(SEED_TITLE)})) break;
        await sleep(50);
      }

      (${SET_INPUT})("#historySearchInput", "没有这条访问");
      let emptyText = "";
      while (Date.now() < deadline) {
        emptyText = container().textContent;
        if (emptyText.includes("没有找到匹配的访问")) break;
        await sleep(50);
      }
      return { initialText, initialActive, hasDateGroup, searchText, emptyText };
    }

    (${SET_INPUT})("#historySearchInput", ${JSON.stringify(SITE_TITLE)});
    let row = null;
    while (!row && Date.now() < deadline) {
      row = Array.from(document.querySelectorAll("#historyContainer [data-url]"))
        .find((el) => decodeURIComponent(el.dataset.url) === ${JSON.stringify(siteUrl)});
      if (!row) await sleep(50);
    }
    if (row) row.click();
    let state = null;
    while (Date.now() < deadline) {
      state = await window.electronAPI.getBrowserState();
      // 状态与界面是两拍：主进程先说「浏览器模式」，React 下一拍才把工作区藏起来。
      // 两样都成立才算点开了。
      if (state.mode === "browser" && state.tabs.find((tab) => tab.id === state.activeTabId).url === ${JSON.stringify(siteUrl)} &&
        document.getElementById("agentWorkspace").hidden) break;
      await sleep(50);
    }
    return {
      initialText,
      initialActive,
      hasDateGroup,
      clicked: !!row,
      state,
      workspaceHidden: document.getElementById("agentWorkspace").hidden,
    };
   } catch (e) {
     return { probeError: String((e && e.message) || e), probeStack: String((e && e.stack) || "").slice(0, 500) };
   }
  })()`);
}

/**
 * 站点页里的视频：清单经媒体代理改写后，广告段不该被拉过（issue #75）。
 */
async function probeSiteMedia(mainWin, siteUrl) {
  const siteView = getSiteView(mainWin);
  if (!siteView || !siteView.webContents.getURL().startsWith(siteUrl)) {
    return { duration: 0, readyState: 0, error: "no embedded site view" };
  }
  const deadline = Date.now() + 15000;
  let out = { duration: 0, readyState: 0, error: "timeout" };
  while (Date.now() < deadline) {
    out = await siteView.webContents.executeJavaScript(`(() => {
      const v = document.querySelector("video[data-acuminata-native-player]") || document.getElementById("player");
      if (!v) return { duration: 0, readyState: 0, error: "no video element" };
      return { duration: v.duration, readyState: v.readyState, error: v.error && v.error.message };
    })()`);
    if (out.readyState >= 1) break;
    await sleep(100);
  }
  return out;
}

async function saveSiteWorkLocalCopy(win, workId) {
  return win.webContents.executeJavaScript(`(async () => {
    const out = { saved: false, detailText: "", worksRowText: "", toast: "", error: "" };
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
      const back = document.getElementById("btnBackToWorks");
      if (back) back.click();
      const rowDeadline = Date.now() + 10000;
      let row = null;
      while (!row && Date.now() < rowDeadline) {
        row = Array.from(document.querySelectorAll("#worksContainer [data-work-id]"))
          .find((el) => el.dataset.workId === ${JSON.stringify(workId)} &&
            el.textContent.includes(${JSON.stringify(SITE_TITLE)}));
        if (!row) await sleep(50);
      }
      if (!row) throw new Error("找不到目标作品行");
      row.click();

      const detailDeadline = Date.now() + 10000;
      let detail = document.getElementById("workDetailView");
      while (Date.now() < detailDeadline) {
        detail = document.getElementById("workDetailView");
        if (detail.style.display !== "none" &&
          document.getElementById("workDetailTitle").textContent.includes(${JSON.stringify(SITE_TITLE)})) break;
        await sleep(50);
      }
      if (detail.style.display === "none") throw new Error("作品详情没有打开");

      const button = document.getElementById("btnSaveLocalCopy");
      button.click();
      const saveDeadline = Date.now() + 35000;
      while (Date.now() < saveDeadline) {
        out.detailText = document.getElementById("workDetailMeta").textContent || "";
        const savedRow = document.querySelector(
          "#worksContainer [data-work-id=" + CSS.escape(${JSON.stringify(workId)}) + "]"
        );
        out.worksRowText = savedRow ? savedRow.textContent : "";
        if (button.textContent === "已存本机" &&
          out.detailText.includes("已存本机")) {
          out.saved = true;
          break;
        }
        await sleep(100);
      }
      if (!out.saved) out.error = "等待已存本机超时";
    } catch (error) {
      out.error = String((error && error.message) || error);
    }
    out.toast = (document.getElementById("toast") || {}).textContent || "";
    return out;
  })()`);
}

function snapshotFiles(root) {
  const files = {};
  if (!root || !fs.existsSync(root)) return files;
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(filename);
      else files[path.relative(root, filename)] = fs.readFileSync(filename);
    }
  }
  walk(root);
  return files;
}

// Runs inside the renderer: the only place where window.electronAPI is real.
function pageProbe(invokeRoutes) {
  return `(async () => {
    const routes = ${JSON.stringify(invokeRoutes)};
    const api = window.electronAPI;
    const out = {
      hasAPI: !!api && typeof api === "object",
      hasSharedUtils: !!window.sharedUtils && typeof window.sharedUtils.formatTime === "function",
      hasWorksView: !!window.worksView && typeof window.worksView.buildWorksView === "function",
      hasAgentView: !!window.agentView && typeof window.agentView.buildAnalysisView === "function",
      missingRoutes: [],
      unregistered: [],
      watchlistText: "",
      watchlistRemoveDomain: "",
      watchlistRemoveInline: false,
      candidatesText: "",
      worksText: "",
      worksRowHtml: "",
      ambiguousText: "",
      backfillText: "",
      reparseText: "",
      worksHealthText: "",
      unattributedText: "",
      sourcesText: "",
      sourcesRowHtml: "",
      visitsText: "",
      visitRowHtml: "",
      detailVisible: false,
      hasOpenLatest: false,
    };
    if (!out.hasAPI) return out;

    for (const r of routes) {
      if (typeof api[r.name] !== "function") out.missingRoutes.push(r.name);
    }

    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const deadline = Date.now() + 10000;

    // Wait for the renderer's async init() to paint the works list.
    const worksRendered = () => {
      const wrk = document.getElementById("worksContainer");
      return !!wrk && wrk.textContent.includes(${JSON.stringify(SEED_WORK_TITLE)});
    };
    while (!worksRendered() && Date.now() < deadline) await sleep(50);
    out.worksText = (document.getElementById("worksContainer") || {}).textContent || "";
    out.worksRowHtml = (document.querySelector("#worksContainer [data-work-id]") || {}).outerHTML || "";
    out.ambiguousText = (document.getElementById("ambiguousWorks") || {}).textContent || "";

    // 从候选池生成推荐后，应直接看到结果。反馈后只保留状态，助理提供返回入口。
    document.querySelector('[data-target="candidates"]').click();
    await sleep(50);
    if (!document.querySelector("#candidates.active #recommendationsContainer") ||
        document.querySelector("#ai-agent #recommendationsContainer")) throw new Error("Unexpected recommendation panel");
    document.getElementById("btnCandidatePool").click();
    await sleep(50);
    const candRendered = () => {
      const c = document.getElementById("candidatesContainer");
      return !!c && c.textContent.includes(${JSON.stringify(SEED_CANDIDATE_TITLE)});
    };
    while (!candRendered() && Date.now() < deadline) await sleep(50);
    out.candidatesText =
      (document.getElementById("candidatesContainer") || {}).textContent || "";

    document.getElementById("btnCandidatesRank").click();
    const recommended = () => Array.from(document.querySelectorAll("#candidates #recommendationsContainer .data-item"))
      .find(row => row.textContent.includes(${JSON.stringify(SEED_CANDIDATE_TITLE)}));
    const recDeadline = Date.now() + 5000;
    while (!recommended()?.querySelector('[data-action="rec-reject"]:enabled') && Date.now() < recDeadline) await sleep(50);
    recommended().querySelector('[data-action="rec-reject"]').click();
    while (!recommended()?.textContent.includes("已拒绝") && Date.now() < recDeadline) await sleep(50);
    if (!recommended()?.textContent.includes("已拒绝") || recommended().querySelector('[data-action="rec-accept"]'))
      throw new Error("Recommendation feedback did not refresh");
    document.getElementById("btnCandidatePool").click();
    document.querySelector('[data-target="ai-agent"]').click();
    await sleep(50);
    Array.from(document.querySelectorAll("#ai-agent button")).find(b => b.textContent === "查看推荐").click();
    await sleep(50);
    if (!document.querySelector("#candidates.active #recommendationsContainer") || !recommended())
      throw new Error("Assistant did not open the shared recommendations");
    document.getElementById("btnCatalogToggle").click();
    const catalogRendered = () => document.getElementById("catalogContainer")?.textContent.includes(${JSON.stringify(SEED_CANDIDATE_TITLE)});
    const catalogDeadline = Date.now() + 5000;
    while (!catalogRendered() && Date.now() < catalogDeadline) await sleep(50);
    await api.editCatalog("https://smoke-cand.example/tv/1/",{rating:4,status:"已看完",authors:["测试作者"],tags:["测试标签"]});
    const edited = () => {
      const text = document.getElementById("catalogContainer")?.textContent || "";
      return ["测试作者","测试标签","已看完","4 星"].every(term=>text.includes(term));
    };
    while (!edited() && Date.now() < catalogDeadline) await sleep(50);
    out.catalogRendered = !!catalogRendered() && edited();
    document.getElementById("btnCandidatePool").click();
    document.querySelector('[data-target="center"]').click();
    const centerDeadline = Date.now()+5000;
    const centerBrowse=()=>Array.from(document.querySelectorAll("#center button")).find(b=>b.textContent.includes("浏览作品库"));
    while(!centerBrowse() && Date.now()<centerDeadline) await sleep(50);
    centerBrowse().click();
    while(!document.querySelector("#centerCatalog") && Date.now()<centerDeadline) await sleep(50);
    if(!document.querySelector("#centerCatalog")) throw new Error("Data center failed to open");
    document.querySelector('[data-target="works"]').click();

    // 「未归类」是一个可浏览的分组：点开它，未归属的访问要列出来。
    out.worksHealthText = (document.getElementById("worksHealth") || {}).textContent || "";
    const group = document.querySelector("#worksHealth [data-action='show-unattributed']");
    if (group) group.click();
    const unattRendered = () => {
      const u = document.getElementById("unattributedContainer");
      return !!u && u.textContent.includes(${JSON.stringify(SEED_UNATTR_TITLE)});
    };
    while (!unattRendered() && Date.now() < deadline) await sleep(50);
    out.unattributedText = (document.getElementById("unattributedContainer") || {}).textContent || "";
    // 回到作品列表，再看作品详情。
    const backToList = document.getElementById("btnUnattributedBack");
    if (backToList) backToList.click();
    while (
      document.getElementById("worksListView").style.display === "none" &&
      Date.now() < deadline
    ) await sleep(50);

    // 点开作品：它的来源（站点 + 版本）与访问都在详情里。
    const row = document.querySelector("#worksContainer [data-work-id]");
    if (row) row.click();
    const detailShown = () => {
      const d = document.getElementById("workDetailView");
      const src = document.getElementById("workSources");
      return (
        !!d && d.style.display !== "none" &&
        !!src && src.textContent.includes(${JSON.stringify(SEED_EDITION)})
      );
    };
    while (!detailShown() && Date.now() < deadline) await sleep(50);

    const detail = document.getElementById("workDetailView");
    const sources = document.getElementById("workSources");
    const visits = document.getElementById("recordsContainer");
    const latest = document.getElementById("btnOpenLatest");
    out.detailVisible = !!detail && detail.style.display !== "none";
    out.sourcesText = sources ? sources.textContent : "";
    out.sourcesRowHtml = (document.querySelector("#workSources [data-open-url]") || {}).outerHTML || "";
    out.visitsText = visits ? visits.textContent : "";
    out.visitRowHtml = (document.querySelector("#recordsContainer [data-url]") || {}).outerHTML || "";
    out.hasOpenLatest = !!latest && latest.style.display !== "none";
    const wl = document.getElementById("watchlist");
    out.watchlistText = wl ? wl.textContent : "";
    // AC3：列表项带稳定的 domain 键，且不带渲染时绑定的内联 handler。
    const removeBtn = document.querySelector(
      "#watchlist [data-action='remove-entry']",
    );
    out.watchlistRemoveDomain = removeBtn ? removeBtn.dataset.domain || "" : "";
    out.watchlistRemoveInline = removeBtn
      ? /onclick=/i.test(removeBtn.outerHTML)
      : false;

    // 评分：左侧「评分」面列出访问，点一颗星，评分就记在那条访问上。
    // （得在通道回环之前：那一轮会调 clearRecords()，访问就没了。）
    const ratingsNav = document.querySelector(".nav-item[data-target='ratings']");
    if (ratingsNav) ratingsNav.click();
    const ratingsRendered = () => {
      const c = document.getElementById("ratingsContainer");
      return !!c && c.textContent.includes(${JSON.stringify(SEED_TITLE)});
    };
    while (!ratingsRendered() && Date.now() < deadline) await sleep(50);
    out.ratingsText = (document.getElementById("ratingsContainer") || {}).textContent || "";
    out.ratingsStarCount = document.querySelectorAll("#ratingsContainer .star").length;
    const fourthStar = document.querySelector("#ratingsContainer .star[data-value='4']");
    if (fourthStar) fourthStar.click();
    await sleep(500);
    const rated = await window.electronAPI.getRecordsPage(1, 50, "rated");
    out.ratedRows = rated.total;
    out.ratedRecord = rated.records[0] || null;
    out.starsOn = document.querySelectorAll("#ratingsContainer .star.on").length;

    // Round-trip every route. A missing handler rejects with distinctive text;
    // channels that need arguments may reject with a handler-level error, which
    // still proves the invoke reached a handler, so only the former is a failure.
    for (const r of routes) {
      if (typeof api[r.name] !== "function") continue;
      try {
        await api[r.name]();
        if (r.name === "newBrowserTab") {
          const browserState = await api.getBrowserState();
          await api.closeBrowserTab(browserState.activeTabId);
        }
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (/No handler registered/i.test(msg)) {
          out.unregistered.push(r.channel + " (" + msg + ")");
        }
      }
    }

    // 回填是一次可观察的操作：按钮点下去，进度与最终计数要落到状态行上。
    const backfillBtn = document.getElementById("btnWorksBackfill");
    const backfillStatus = document.getElementById("worksBackfillStatus");
    if (backfillBtn) {
      backfillBtn.click();
      const backfillDeadline = Date.now() + 10000;
      while (
        backfillStatus &&
        !/回填完成|回填失败/.test(backfillStatus.textContent) &&
        Date.now() < backfillDeadline
      ) {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    out.backfillText = backfillStatus ? backfillStatus.textContent : "";

    // 重新解析也是同一种可观察的操作：适配器改好后点它，全历史重跑。
    const reparseBtn = document.getElementById("btnWorksReparse");
    if (reparseBtn) {
      reparseBtn.click();
      const reparseDeadline = Date.now() + 10000;
      while (
        backfillStatus &&
        !/重新解析完成|重新解析失败/.test(backfillStatus.textContent) &&
        Date.now() < reparseDeadline
      ) {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
    out.reparseText = backfillStatus ? backfillStatus.textContent : "";
    return out;
  })()`;
}

async function main() {
  const seededPendingId = await seedDatabase();
  // 跑**构建产物**（out/main）：冒烟测试要测的是真正会发出去的那份。
  require("../out/main/index.js");

  await app.whenReady();
  const win = await waitForWindow();
  win.show();
  win.focus();

  // Acceptance: the renderer console must be free of errors (e.g. failed IPC).
  // Electron 42 passes the details object first; the positional level/message are
  // deprecated fallbacks.
  const consoleErrors = collectedConsoleErrors;
  win.webContents.on("console-message", (...args) => {
    const details = args[0];
    const level = details && typeof details === "object" ? details.level : args[1];
    const message = details && typeof details === "object" ? details.message : args[2];
    if (level === "error" || level === 3) {
      consoleErrors.push(String(message));
      collectedConsoleErrors.push(String(message));
    }
  });

  await waitForLoad(win);

  let startupBrowser = null;
  const startupDeadline = Date.now() + 5000;
  while (Date.now() < startupDeadline) {
    startupBrowser = await win.webContents.executeJavaScript(`(async () => ({
      state: await window.electronAPI.getBrowserState(),
      toolbar: !!document.getElementById("browserToolbar"),
      addressFocus: document.activeElement === document.getElementById("browserAddress"),
      agentHidden: document.getElementById("agentWorkspace").hidden,
      stripChildren: Array.from(document.getElementById("browserTabStrip").children).map((el) => el.id),
      logoLoaded: document.querySelector("#browserTabSearch #browserLogo")?.complete && document.getElementById("browserLogo").naturalWidth > 0,
      tabListRole: document.getElementById("browserTabs").getAttribute("role"),
      chromeHeight: document.getElementById("browserChrome").getBoundingClientRect().height,
      stripHeight: document.getElementById("browserTabStrip").getBoundingClientRect().height,
      toolbarRow: document.getElementById("browserBack").parentElement.id,
      visibleWindows: 0,
    }))()`);
    if (startupBrowser.addressFocus) break;
    await sleep(50);
  }

  const invokeRoutes = routes
    .filter((r) => r.invoke)
    .map((r) => ({ name: r.name, channel: r.channel }));
  // 旧数据库的作品访问不进入网页历史。
  let newtabTiles = [];
  const newtabDeadline = Date.now() + 300;
  while (newtabTiles.length === 0 && Date.now() < newtabDeadline) {
    newtabTiles = await win.webContents.executeJavaScript(
      `Array.from(document.querySelectorAll("#newtab .newtab-tile")).map((el) => el.textContent)`,
    );
    if (!newtabTiles.length) await sleep(50);
  }

  // 新标签页搜索：敲词回车，当前标签页跳到所选引擎的结果页（引擎记在 localStorage 里，不预设）。
  // 在一个新标签页里做，做完关掉：后面的步骤接着用启动时的那个空白标签页。
  await win.webContents.executeJavaScript(`document.getElementById("browserNewTab").click()`);
  await sleep(300);
  // 只验证搜索导航已发起，不依赖外部引擎能否连接。
  const searchState = await win.webContents.executeJavaScript("window.electronAPI.getBrowserState()");
  const searchView = getSiteView(win, searchState.activeTabId);
  const searchNavigation = new Promise((resolve) => {
    const timer = setTimeout(() => resolve(""), 5000);
    searchView.webContents.once("did-start-navigation", (_event, url) => {
      clearTimeout(timer);
      resolve(url);
    });
  });
  await win.webContents.executeJavaScript(`(() => {
    (${SET_INPUT})("#newtabSearch", "acuminata smoke");
    document.getElementById("newtabSearchForm").requestSubmit();
  })()`);
  const searchedUrl = await searchNavigation;
  await win.webContents.executeJavaScript(`(async () => {
    const s = await window.electronAPI.getBrowserState();
    await window.electronAPI.closeBrowserTab(s.activeTabId);
  })()`);
  await waitForBrowserState(win, (state) => state.tabs.length === 1);

  await setBrowserModeAndWait(win, "settings");
  // 界面是 React 渲染的：等它挂上再探（旧的实现是静态 DOM，一上来就在）。
  await waitForAppReady(win);
  const seededHistoryProbe = await probeGlobalHistory(win, null);
  try {
    probe = await win.webContents.executeJavaScript(pageProbe(invokeRoutes));
    // 路由遍历会主动打开隐私窗口。先验证分区和桥接范围，再恢复单窗口场景。
    const privateWindow = BrowserWindow.getAllWindows().find(
      (candidate) => candidate !== win && candidate.webContents.getURL().includes("?private"),
    );
    if (!privateWindow || privateWindow.webContents.session.isPersistent()) {
      throw new Error("private route did not create an in-memory window");
    }
    await waitForAppReady(privateWindow);
    if (
      !(await privateWindow.webContents.executeJavaScript(
        'typeof window.electronAPI.getBrowserState === "function" && !window.electronAPI.getRecords',
      ))
    )
      throw new Error("unexpected private window API");
    await new Promise((resolve) => {
      privateWindow.once("closed", resolve);
      privateWindow.close();
    });
    win.focus();
  } catch (e) {
    console.error("PROBE ERROR", e.message);
    console.error("CONSOLE ERRORS", JSON.stringify(consoleErrors.slice(0, 6)));
    throw e;
  }

  const site = await startSiteServer();
  const siteVisit = await openSitePageAndWait(win, site.url);
  const siteView = getSiteView(win);
  const siteContentsId = siteView ? siteView.webContents.id : 0;
  const initialLayout = siteView
    ? {
        bounds: siteView.getBounds(),
        content: win.getContentBounds(),
        visible: siteView.getVisible(),
        toolbarHeight: await win.webContents.executeJavaScript(
          `document.getElementById("browserToolbar").getBoundingClientRect().height`,
        ),
        tabStripHeight: await win.webContents.executeJavaScript(
          `document.getElementById("browserTabStrip").getBoundingClientRect().height`,
        ),
        noPreload: await siteView.webContents.executeJavaScript(
          `typeof window.electronAPI === "undefined"`,
        ),
      }
    : null;
  const historyProbe = await probeGlobalHistory(win, site.url);

  // 设置页加载 .ata：包写进用户目录、适配器重读、列表里多一个包。
  const loadedPackages = await win.webContents.executeJavaScript(`(async () => {
    return await window.electronAPI.loadAdapterPackage(JSON.stringify({
      format: "acuminata.ata",
      version: 1,
      name: "冒烟加载的包",
      sites: ["example.com"],
      capabilities: [{ id: "adFilter" }],
    }), "smoke-loaded.ata");
  })()`);
  const loadedPackage = (loadedPackages || []).find((p) => p.file === "smoke-loaded.ata");
  const loadedFileExists = fs.existsSync(path.join(adapterDir, "smoke-loaded.ata"));
  win.setSize(1000, 720);
  await sleep(250);
  const resizedLayout = siteView
    ? {
        bounds: siteView.getBounds(),
        content: win.getContentBounds(),
      }
    : null;

  const popupUrl = `http://localhost:${site.server.address().port}/popup`;
  const beforePopupRecords = await win.webContents.executeJavaScript(
    "window.electronAPI.getRecords()",
  );
  await siteView.webContents.executeJavaScript(`document.getElementById("popupLink").click()`);
  const popupState = await waitForBrowserUrl(win, popupUrl);
  const afterPopupRecords = await win.webContents.executeJavaScript(
    "window.electronAPI.getRecords()",
  );
  const popupProbe = {
    state: popupState,
    sameContents: getSiteView(win, siteContentsId)?.webContents.getURL() === site.url &&
      activeBrowserTab(popupState)?.id !== siteContentsId,
    windowCount: BrowserWindow.getAllWindows().length,
    visibleWindowCount: BrowserWindow.getAllWindows().filter((w) => w.isVisible()).length,
    visitsUnchanged: afterPopupRecords.length === beforePopupRecords.length,
  };

  await submitAddress(win, "file:///tmp/not-a-site.html");
  await sleep(200);
  const invalidAddress = {
    state: await win.webContents.executeJavaScript("window.electronAPI.getBrowserState()"),
    error: await win.webContents.executeJavaScript(
      `(document.getElementById("browserError")||{}).textContent || ""`,
    ),
  };

  await win.webContents.executeJavaScript(
    `window.electronAPI.closeBrowserTab(${activeBrowserTab(popupState).id})`,
  );
  await submitAddress(win, popupUrl);
  await waitForBrowserUrl(win, popupUrl);
  const backState = await clickBrowserAction(win, "back", site.url);
  const forwardState = await browserAction(win, "forward", popupUrl);
  const backAgainState = await clickBrowserAction(win, "back", site.url);
  const loadsBeforeReload = site.requested.filter((url) => url === SITE_PATH).length;
  await win.webContents.executeJavaScript(`document.getElementById("browserReload").click()`);
  const reloadState = await waitForBrowserUrl(win, site.url);
  const reloadDeadline = Date.now() + 5000;
  while (
    site.requested.filter((url) => url === SITE_PATH).length === loadsBeforeReload &&
    Date.now() < reloadDeadline
  )
    await sleep(50);
  const reloaded = site.requested.filter((url) => url === SITE_PATH).length > loadsBeforeReload;

  await siteView.webContents.executeJavaScript(`window.__settingsMarker = "preserved"`);
  const settingsState = await setBrowserModeAndWait(win, "settings");
  const hiddenSite = {
    id: siteView.webContents.id,
    url: siteView.webContents.getURL(),
    visible: siteView.getVisible(),
    marker: await siteView.webContents.executeJavaScript(`window.__settingsMarker`),
  };
  const restoredState = await setBrowserModeAndWait(win, "browser");
  const restoredSite = {
    id: siteView.webContents.id,
    url: siteView.webContents.getURL(),
    visible: siteView.getVisible(),
    marker: await siteView.webContents.executeJavaScript(`window.__settingsMarker`),
  };
  const siteMedia = await probeSiteMedia(win, site.url);
  const adRequested = site.requested.includes("/media/ad-0.ts");
  // 等渲染器把这次广播画完（作品行、统计都该就地更新）。
  const siteDeadline = Date.now() + 5000;
  let siteProbe = null;
  while (Date.now() < siteDeadline) {
    siteProbe = await win.webContents.executeJavaScript(`({
      worksText: (document.getElementById('worksContainer') || {}).textContent || '',
      statTotal: (document.getElementById('statTotal') || {}).textContent || '',
    })`);
    if (siteProbe.worksText.includes(SITE_TITLE)) break;
    await sleep(50);
  }

  const workId = siteVisit.record ? siteVisit.record.workId : "";
  await setBrowserModeAndWait(win, "settings");
  const agentSourceClicked = await win.webContents.executeJavaScript(`(async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const deadline = Date.now() + 10000;
    let row = null;
    while (!row && Date.now() < deadline) {
      row = document.querySelector(
        "#worksContainer [data-work-id=" + CSS.escape(${JSON.stringify(workId)}) + "]"
      );
      if (!row) await sleep(50);
    }
    if (!row) return false;
    row.click();
    let source = null;
    while (!source && Date.now() < deadline) {
      source = Array.from(document.querySelectorAll("#workSources [data-open-url]"))
        .find((el) => decodeURIComponent(el.dataset.openUrl) === ${JSON.stringify(site.url)});
      if (!source) await sleep(50);
    }
    if (!source) return false;
    source.click();
    return true;
  })()`);
  const agentSourceState = await waitForBrowserUrl(win, site.url);
  const agentSourceSameContents =
    getSiteView(win) && getSiteView(win).webContents.id === siteContentsId;
  const beforeSaveRecords = workId
    ? await win.webContents.executeJavaScript("window.electronAPI.getRecords()")
    : [];
  const beforeSaveWorks = workId
    ? await win.webContents.executeJavaScript(
        "window.electronAPI.getWorksPage(1, 50, {site:'all', sort:'score'})",
      )
    : { works: [] };
  const beforeSaveWork = beforeSaveWorks.works.find((work) => work.id === workId);
  const beforeSaveHealth = await win.webContents.executeJavaScript(
    "window.electronAPI.getWorkHealth()",
  );
  await setBrowserModeAndWait(win, "settings");
  const localCopyUi = await saveSiteWorkLocalCopy(win, workId);
  const localSaveState = await win.webContents.executeJavaScript(
    "window.electronAPI.getBrowserState()",
  );
  await setBrowserModeAndWait(win, "settings");
  localCopyUi.detailText = await win.webContents.executeJavaScript(
    `document.getElementById("workDetailMeta").textContent`,
  );
  localCopyUi.worksRowText = await win.webContents.executeJavaScript(`(() => {
    const row = document.querySelector(
      "#worksContainer [data-work-id=" + CSS.escape(${JSON.stringify(workId)}) + "]"
    );
    return row ? row.textContent : "";
  })()`);
  localCopyUi.workspaceVisible = await win.webContents.executeJavaScript(
    `!document.getElementById("agentWorkspace").hidden`,
  );
  const savedDetail = workId
    ? await win.webContents.executeJavaScript(
        `window.electronAPI.getWorkDetail(${JSON.stringify(workId)})`,
      )
    : null;
  const afterSaveRecords = workId
    ? await win.webContents.executeJavaScript("window.electronAPI.getRecords()")
    : [];
  const afterSaveWorks = workId
    ? await win.webContents.executeJavaScript(
        "window.electronAPI.getWorksPage(1, 50, {site:'all', sort:'score'})",
      )
    : { works: [] };
  const afterSaveWork = afterSaveWorks.works.find((work) => work.id === workId);
  const afterSaveHealth = await win.webContents.executeJavaScript(
    "window.electronAPI.getWorkHealth()",
  );
  const savedDirectory =
    savedDetail && savedDetail.localCopy ? savedDetail.localCopy.directory : "";
  const savedFiles = snapshotFiles(savedDirectory);
  const exported = Object.entries(savedFiles).find(([name])=>name.startsWith(SITE_TITLE)&&name.endsWith(".mp4"));
  const savedManifest = savedFiles["index.m3u8"] ? savedFiles["index.m3u8"].toString("utf8") : "";
  const savedSegments = Object.entries(savedFiles)
    .filter(([name]) => name.startsWith("segments" + path.sep) && name.endsWith(".ts"))
    .map(([, body]) => body);

  const requestCountBeforeReuse = site.requested.length;
  const reuseContentsId = getSiteView(win) && getSiteView(win).webContents.id;
  const reuseUrl = getSiteView(win) && getSiteView(win).webContents.getURL();
  const reusedSave =
    savedDetail && savedDetail.localCopy
      ? await win.webContents.executeJavaScript(
          `window.electronAPI.saveLocalCopy(${JSON.stringify(workId)})`,
        )
      : null;
  const afterReuseState = await win.webContents.executeJavaScript(
    "window.electronAPI.getBrowserState()",
  );
  const reuseDidNotNavigate =
    getSiteView(win) &&
    getSiteView(win).webContents.id === reuseContentsId &&
    getSiteView(win).webContents.getURL() === reuseUrl &&
    afterReuseState.mode === "settings";
  const afterReuseFiles = snapshotFiles(savedDirectory);
  const reuseFilesUnchanged =
    Object.keys(savedFiles).length === Object.keys(afterReuseFiles).length &&
    Object.entries(savedFiles).every(
      ([name, body]) => afterReuseFiles[name] && afterReuseFiles[name].equals(body),
    );
  const reuseRequestCountUnchanged = site.requested.length === requestCountBeforeReuse;

  const tabAContents = siteView.webContents;
  await tabAContents.executeJavaScript(`window.__tabMarker = "A"`);
  await win.webContents.executeJavaScript(`document.getElementById("browserNewTab").click()`);
  const newTabState = await waitForBrowserState(
    win,
    (state) =>
      state.tabs.length === 2 && state.activeTabId !== siteContentsId && state.mode === "browser",
  );
  const tabBId = newTabState ? newTabState.activeTabId : 0;
  const newTabFocused = await win.webContents.executeJavaScript(
    `document.activeElement === document.getElementById("browserAddress")`,
  );
  const urlB = site.url.replace(SITE_PATH, "/v/43");
  const secondVisit = await openSitePageAndWait(win, urlB);
  const tabBContents = getSiteView(win, tabBId) && getSiteView(win, tabBId).webContents;
  if (tabBContents) await tabBContents.executeJavaScript(`window.__tabMarker = "B"`);

  const pageRequests = (url) =>
    site.requested.filter((entry) => entry === new URL(url).pathname).length;
  const switchRequestCounts = [pageRequests(site.url), pageRequests(urlB)];
  await clickTab(win, siteContentsId);
  const switchedA = await waitForBrowserState(win, (state) => state.activeTabId === siteContentsId);
  const switchedAProbe = {
    idA: tabAContents.id,
    idB: tabBContents && tabBContents.id,
    urlA: tabAContents.getURL(),
    markerA: await tabAContents.executeJavaScript(`window.__tabMarker`),
    markerB: tabBContents ? await tabBContents.executeJavaScript(`window.__tabMarker`) : null,
    visibleA: getSiteView(win, siteContentsId) && getSiteView(win, siteContentsId).getVisible(),
    visibleB: getSiteView(win, tabBId) && getSiteView(win, tabBId).getVisible(),
    urlB: tabBContents && tabBContents.getURL(),
  };
  await clickTab(win, tabBId);
  const switchedB = await waitForBrowserState(win, (state) => state.activeTabId === tabBId);
  const switchRequestsUnchanged =
    pageRequests(site.url) === switchRequestCounts[0] &&
    pageRequests(urlB) === switchRequestCounts[1];

  const urlBNext = site.url.replace(SITE_PATH, "/v/44");
  await submitAddress(win, urlBNext);
  await waitForTabUrl(win, tabBId, urlBNext);
  const isolatedA = {
    id: tabAContents.id,
    url: tabAContents.getURL(),
    marker: await tabAContents.executeJavaScript(`window.__tabMarker`),
    requests: pageRequests(site.url),
  };
  const tabBackState = await clickBrowserAction(win, "back", urlB);
  const tabForwardState = await browserAction(win, "forward", urlBNext);
  const beforeTabReload = pageRequests(urlBNext);
  await win.webContents.executeJavaScript(`document.getElementById("browserReload").click()`);
  const tabReloadState = await waitForBrowserUrl(win, urlBNext);
  const tabReloadDeadline = Date.now() + 5000;
  while (pageRequests(urlBNext) === beforeTabReload && Date.now() < tabReloadDeadline)
    await sleep(50);
  const isolatedAAfter = {
    id: tabAContents.id,
    url: tabAContents.getURL(),
    marker: await tabAContents.executeJavaScript(`window.__tabMarker`),
    requests: pageRequests(site.url),
  };
  const independentHistory =
    tabBackState &&
    tabForwardState &&
    tabReloadState &&
    pageRequests(urlBNext) > beforeTabReload &&
    JSON.stringify(isolatedAAfter) === JSON.stringify(isolatedA);

  await tabBContents.executeJavaScript(`window.__tabMarker = "B"`);
  // 合成输入事件要落在**有焦点**的视图上：视图没焦点时 Chromium 直接把事件丢了
  // （表现为右键菜单一次都不弹的偶发失败）。等页面自己承认拿到焦点再点。
  win.focus();
  tabBContents.focus();
  const focusDeadline = Date.now() + 5000;
  while (Date.now() < focusDeadline) {
    const ready = await tabBContents.executeJavaScript(
      `document.hasFocus() && document.visibilityState === "visible"`,
    );
    if (ready) break;
    win.focus();
    tabBContents.focus();
    await sleep(100);
  }
  const contextMenus = [];
  const originalMenuPopup = Menu.prototype.popup;
  Menu.prototype.popup = function () {
    contextMenus.push(this);
  };
  let contextLink = { href: popupUrl };
  let contextState = null;
  try {
    // 合成右键偶尔不触发：没弹出菜单就再来一次（最多三次）。
    for (let attempt = 0; attempt < 3 && !contextMenus.length; attempt++) {
      contextLink = await rightClickAt(tabBContents, "#popupLink");
      const menuDeadline = Date.now() + 2000;
      while (!contextMenus.length && Date.now() < menuDeadline) await sleep(50);
    }
    await rightClickAt(tabBContents, "#nonWebLink");
    await sleep(250);
    await rightClickAt(tabBContents, "body");
    await sleep(250);
    const contextItem =
      contextMenus[0] &&
      contextMenus[0].items.find(
        (item) => item.label === "在新标签页中打开链接" && item.visible !== false,
      );
    if (contextItem) {
      contextItem.click();
      contextState = await waitForBrowserState(
        win,
        (state) =>
          state.activeTabId === tabBId &&
          state.tabs.length === 3 &&
          state.tabs.some(
            (tab) =>
              tab.id !== siteContentsId &&
              tab.id !== tabBId &&
              tab.url === contextLink.href &&
              !tab.isLoading,
          ),
      );
    }
  } finally {
    Menu.prototype.popup = originalMenuPopup;
  }
  const contextTab =
    contextState &&
    contextState.tabs.find(
      (tab) => tab.id !== siteContentsId && tab.id !== tabBId && tab.url === contextLink.href,
    );
  const contextView = contextTab && getSiteView(win, contextTab.id);
  const contextMenuProbe = {
    labels: contextMenus[0]
      ? contextMenus[0].items.filter((item) => item.visible !== false).map((item) => item.label)
      : [],
    menuCount: contextMenus.length,
    expectedUrl: contextLink.href,
    state: contextState,
    newTabId: contextTab && contextTab.id,
    newTabUrl: contextView && contextView.webContents.getURL(),
    newTabVisible: contextView && contextView.getVisible(),
    originAlive: !tabBContents.isDestroyed() && tabBContents.getURL() === urlBNext,
    originMarker: await tabBContents.executeJavaScript(`window.__tabMarker`),
    otherAlive: !tabAContents.isDestroyed() && tabAContents.getURL() === site.url,
    otherMarker: await tabAContents.executeJavaScript(`window.__tabMarker`),
    windowCount: BrowserWindow.getAllWindows().length,
  };
  if (contextTab) {
    await win.webContents.executeJavaScript(`window.electronAPI.closeBrowserTab(${contextTab.id})`);
    await waitForBrowserState(
      win,
      (state) => state.activeTabId === tabBId && state.tabs.length === 2,
    );
  }

  // 「链接状态」能力：页面里的同站链接被标上已看/未看（别的站的链接不标）。
  const linkStatusProbe = { badge: "", external: false };
  if (siteView) {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      linkStatusProbe.badge = await siteView.webContents.executeJavaScript(
        `(() => {
          const link = document.getElementById("sameHostLink");
          const badge = link && link.nextElementSibling;
          return badge && badge.dataset && badge.dataset.acuminataStatus === "1"
            ? badge.textContent : "";
        })()`,
      );
      if (linkStatusProbe.badge) break;
      await sleep(100);
    }
    linkStatusProbe.external = await siteView.webContents.executeJavaScript(
      `(() => {
        const link = document.getElementById("popupLink");
        const badge = link && link.nextElementSibling;
        return !!(badge && badge.dataset && badge.dataset.acuminataStatus === "1");
      })()`,
    );
  }

  // 「评分」能力：.ata 包让页面右下角出现评分浮层，点的星记进访问记录。
  const ratingProbe = { stars: 0, rating: 0, total: 0 };
  {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const overlay = ratingOverlayView(win);
      if (overlay?.getVisible()) {
        ratingProbe.stars = await overlay.webContents.executeJavaScript(
          `document.querySelectorAll("#browserRating button").length`,
        );
      }
      if (ratingProbe.stars) break;
      await sleep(100);
    }
    if (ratingProbe.stars) {
      const overlay = ratingOverlayView(win);
      const bounds = overlay.getBounds();
      const content = win.getContentBounds();
      ratingProbe.bottomRight = content.width - bounds.x - bounds.width === 16 &&
        content.height - bounds.y - bounds.height === 16;
      await overlay.webContents.executeJavaScript(
        `document.querySelector('#browserRating [data-rating="4"]').click()`,
      );
      await sleep(600);
      // 分要落在**当前标签页**的那次访问上。
      const siteRecord = await win.webContents.executeJavaScript(`(async () => {
        const state = await window.electronAPI.getBrowserState();
        const tab = state.tabs.find((t) => t.id === state.activeTabId);
        if (!tab) return null;
        const page = await window.electronAPI.getRecordsPage(1, 50, "all");
        const hit = page.records.find((r) => r.url === tab.url);
        return hit ? { url: hit.url, rating: hit.rating } : null;
      })()`);
      ratingProbe.total = siteRecord ? 1 : 0;
      ratingProbe.rating = siteRecord ? siteRecord.rating : 0;
    }
  }

  let nativeBeforeSettings = null;
  if (tabBContents) {
    const nativeDeadline = Date.now() + 10000;
    while (Date.now() < nativeDeadline) {
      const native = await tabBContents.executeJavaScript(`(() => {
        const original = document.getElementById("player");
        if (original) {
          original.muted = true;
          original.play().catch(() => {});
        }
        const video = document.querySelector("video[data-acuminata-native-player]");
        if (!video || !video.currentSrc || video.currentTime <= 0 || video.error) return null;
        video.muted = true;
        video.play().catch(() => {});
        window.__settingsNative = video;
        return { src: video.currentSrc, time: video.currentTime };
      })()`);
      if (native) {
        nativeBeforeSettings = native;
        break;
      }
      await sleep(100);
    }
  }
  const multiSettings = await setBrowserModeAndWait(win, "settings");
  const allViewsHiddenInSettings = win.contentView.children
    .filter((child) => child.webContents && child.webContents !== win.webContents)
    .every((view) => !view.getVisible());
  const settingsUrlBeforeReject = activeBrowserTab(multiSettings).url;
  await submitAddress(win, "file:///tmp/rejected-in-settings.html");
  await sleep(200);
  const rejectedInSettings = await win.webContents.executeJavaScript(`(async () => ({
    state: await window.electronAPI.getBrowserState(),
    workspaceVisible: !document.getElementById("agentWorkspace").hidden,
    pressed: document.getElementById("browserSettings").getAttribute("aria-pressed"),
  }))()`);
  await sleep(400);
  const multiRestored = await setBrowserModeAndWait(win, "browser");
  const nativeAfterSettings = tabBContents
    ? await tabBContents.executeJavaScript(`(() => {
    const video = document.querySelector("video[data-acuminata-native-player]");
    return video ? {
      same: video === window.__settingsNative,
      src: video.currentSrc,
      time: video.currentTime,
      error: video.error && video.error.message,
    } : null;
  })()`)
    : null;
  const nativePreserved =
    nativeBeforeSettings &&
    nativeAfterSettings &&
    nativeAfterSettings.same &&
    nativeAfterSettings.src === nativeBeforeSettings.src &&
    nativeAfterSettings.time >= nativeBeforeSettings.time &&
    !nativeAfterSettings.error;

  await clickTab(win, siteContentsId);
  await waitForBrowserState(win, (state) => state.activeTabId === siteContentsId);
  const popupOriginUrl = tabAContents.getURL();
  const popupSourceUrl = tabBContents?.getURL();
  const popupRequestCount = pageRequests(site.url);
  if (tabBContents)
    await tabBContents.executeJavaScript(`document.getElementById("popupLink").click()`);
  const popupUrlB = `http://localhost:${site.server.address().port}/popup`;
  const backgroundPopupState = await waitForBrowserState(win,
    (state) => state.tabs.some((tab) => tab.url === popupUrlB && tab.id !== tabBId));
  const openedPopup = backgroundPopupState.tabs.find((tab) => tab.url === popupUrlB && tab.id !== tabBId);
  const popupOnlyOrigin =
    tabBContents &&
    tabBContents.id === tabBId &&
    tabBContents.getURL() === popupSourceUrl &&
    !!openedPopup &&
    tabAContents.getURL() === popupOriginUrl &&
    pageRequests(site.url) === popupRequestCount &&
    BrowserWindow.getAllWindows().length === 1;

  await clickTab(win, openedPopup.id, true);
  await clickTab(win, tabBId);
  await waitForBrowserState(win, (state) => state.activeTabId === tabBId);
  const activeBeforeBackgroundClose = { id: tabBContents.id, url: tabBContents.getURL() };
  await clickTab(win, siteContentsId, true);
  const backgroundCloseState = await waitForBrowserState(
    win,
    (state) => !state.tabs.some((tab) => tab.id === siteContentsId) && state.activeTabId === tabBId,
  );
  const backgroundClosePreservedActive =
    backgroundCloseState &&
    tabAContents.isDestroyed() &&
    !getSiteView(win, siteContentsId) &&
    tabBContents.id === activeBeforeBackgroundClose.id &&
    tabBContents.getURL() === activeBeforeBackgroundClose.url;

  await win.webContents.executeJavaScript(`document.getElementById("browserNewTab").click()`);
  const tabCState = await waitForBrowserState(win, (state) => state.tabs.length === 2);
  const tabCId = tabCState && tabCState.activeTabId;
  const urlC = site.url.replace(SITE_PATH, "/v/45");
  await openSitePageAndWait(win, urlC);
  const tabCContents = getSiteView(win, tabCId).webContents;
  await win.webContents.executeJavaScript(`document.getElementById("browserNewTab").click()`);
  const tabDState = await waitForBrowserState(win, (state) => state.tabs.length === 3);
  const tabDId = tabDState && tabDState.activeTabId;
  const urlD = site.url.replace(SITE_PATH, "/v/46");
  await openSitePageAndWait(win, urlD);
  const tabDContents = getSiteView(win, tabDId).webContents;
  await clickTab(win, tabCId);
  await waitForBrowserState(win, (state) => state.activeTabId === tabCId);
  await setBrowserModeAndWait(win, "settings");
  await clickTab(win, tabCId, true);
  const rightNeighborState = await waitForBrowserState(
    win,
    (state) =>
      state.activeTabId === tabDId &&
      state.mode === "settings" &&
      !state.tabs.some((tab) => tab.id === tabCId),
  );
  await clickTab(win, tabDId, true);
  const leftNeighborState = await waitForBrowserState(
    win,
    (state) =>
      state.activeTabId === tabBId &&
      state.mode === "settings" &&
      !state.tabs.some((tab) => tab.id === tabDId),
  );
  await setBrowserModeAndWait(win, "browser");
  await clickTab(win, tabBId, true);
  const lastCloseState = await waitForBrowserState(
    win,
    (state) =>
      state.tabs.length === 1 &&
      state.tabs[0].url === "" &&
      state.tabs[0].id !== tabBId &&
      state.activeTabId === state.tabs[0].id,
  );
  const repeatedCloseState = await win.webContents.executeJavaScript(
    `window.electronAPI.closeBrowserTab(${tabBId})`,
  );
  const freshBlankView = lastCloseState && getSiteView(win, lastCloseState.activeTabId);
  const lastClosePreservedWindow =
    lastCloseState &&
    tabBContents.isDestroyed() &&
    tabCContents.isDestroyed() &&
    tabDContents.isDestroyed() &&
    freshBlankView &&
    !freshBlankView.getVisible() &&
    BrowserWindow.getAllWindows().length === 1 &&
    BrowserWindow.getAllWindows()[0].isVisible() &&
    repeatedCloseState.tabs.length === 1 &&
    repeatedCloseState.activeTabId === lastCloseState.activeTabId;

  // 不接入 Playwright 调试器，验证后台页能实际释放，并保留按网址恢复的占位标签。
  const idleUrl = site.url.replace(SITE_PATH, "/popup");
  await win.webContents.executeJavaScript(
    `window.electronAPI.navigateBrowser(${JSON.stringify(idleUrl)})`,
  );
  await waitForBrowserState(win, (state) =>
    state.tabs.some((tab) => tab.url === idleUrl && !tab.isLoading),
  );
  await win.webContents.executeJavaScript("window.electronAPI.newBrowserTab()");
  await win.webContents.executeJavaScript(
    `window.electronAPI.browserTabCommand(${lastCloseState.activeTabId}, { type: "sleep" })`,
  );
  const sleeping = await win.webContents.executeJavaScript("window.electronAPI.getBrowserState()");
  if (
    !sleeping.tabs[0].sleeping ||
    sleeping.tabs[0].url !== idleUrl ||
    sleeping.tabs[0].id === lastCloseState.activeTabId
  )
    throw new Error("后台标签未休眠");
  await win.webContents.executeJavaScript(
    `window.electronAPI.closeBrowserTab(${sleeping.tabs[0].id})`,
  );

  // 评分之后的动作（.ata 的 afterRate）：打完分回到上一页。
  await openSitePageAndWait(win, site.url.replace(SITE_PATH, "/v/46"));
  await openSitePageAndWait(win, site.url.replace(SITE_PATH, "/v/47"));
  await win.webContents.executeJavaScript(`(async () => {
    await window.electronAPI.loadAdapterPackage(JSON.stringify({
      format: "acuminata.ata",
      version: 1,
      name: "冒烟评分动作",
      sites: ["${SITE_DOMAIN}"],
      capabilities: [{ id: "rating", options: { afterRate: "back" } }],
    }), "smoke-after-rate.ata");
  })()`);
  await sleep(600);
  const afterRateBefore = await win.webContents.executeJavaScript(
    `window.electronAPI.getBrowserState()`,
  );
  const afterRateTab = afterRateBefore.tabs.find((t) => t.id === afterRateBefore.activeTabId);
  await ratingOverlayView(win).webContents.executeJavaScript(
    `document.querySelector('#browserRating [data-rating="4"]').click()`,
  );
  await sleep(2000);
  const afterRateAfter = await win.webContents.executeJavaScript(
    `window.electronAPI.getBrowserState()`,
  );
  const afterRateState = {
    after: afterRateTab && afterRateTab.ratingAfter,
    urlBefore: afterRateTab && afterRateTab.url,
    urlAfter: (afterRateAfter.tabs.find((t) => t.id === afterRateTab.id) || {}).url || "",
  };

  // ── 浏览器基础：书签 / 下载 / Profile ──
  const basics = await win.webContents.executeJavaScript(`(async () => {
    const out = { bookmarkBar: 0, star: "", profiles: 0, switched: false, downloads: 0 };
    // 书签：加一条，书签栏就该多一项。
    await window.electronAPI.addBookmark("https://example.com/bm", "冒烟书签", "");
    // 书签栏是主进程事件推回来才重画的：等它出现。
    const barDeadline = Date.now() + 5000;
    while (
      document.querySelectorAll("#browserBookmarkBar .bookmark-item").length === 0 &&
      Date.now() < barDeadline
    ) {
      await new Promise((r) => setTimeout(r, 50));
    }
    out.bookmarkBar = document.querySelectorAll("#browserBookmarkBar .bookmark-item").length;
    out.star = (document.querySelector("#browserAddressForm #browserBookmark") || {}).getAttribute?.("aria-label") || "";
    // Profile：默认一个；新建并切换，标签页换成新 session 的空标签页。
    const created = await window.electronAPI.createProfile("冒烟 Profile");
    out.profiles = (await window.electronAPI.getProfiles()).length;
    await window.electronAPI.switchProfile(created.id);
    const state = await window.electronAPI.getBrowserState();
    out.switched = state.tabs.length === 1 && state.tabs[0].url === "";
    if ((await window.electronAPI.getDownloads()).length ||
        (await window.electronAPI.getBookmarks()).length ||
        (await window.electronAPI.getRecords()).length) throw new Error("Profile 数据未隔离");
    await window.electronAPI.switchProfile("default");
    // 导出记录应指向临时库里的成品。复用时不应重复写入。
    out.downloads = await window.electronAPI.getDownloads();
    return out;
  })()`);

  // 待审批队列：Agent 拦下的写操作在界面上可见，拒绝后整块消失（真实 preload + 广播作废）。
  await setBrowserModeAndWait(win, "settings");
  const pendingUi = await win.webContents.executeJavaScript(`(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, 50));
    document.querySelector('.nav-item[data-target="ai-agent"]').click();
    const rowSelector = '#agentPending [data-pending-id=${JSON.stringify(seededPendingId)}]';
    const deadline = Date.now() + 5000;
    let row = null;
    while (!row && Date.now() < deadline) {
      row = document.querySelector(rowSelector);
      if (!row) await sleep(50);
    }
    if (!row) return { row: false, text: "", dismissed: false };
    const text = row.textContent || "";
    row.querySelector('[data-action="dismiss-pending"]').click();
    const goneDeadline = Date.now() + 5000;
    while (document.querySelector('#agentPending') && Date.now() < goneDeadline) await sleep(50);
    return { row: true, text, dismissed: !document.querySelector('#agentPending') };
  })()`);

  // Only install the list package after route probing, so no external page is fetched.
  const samplePackage=fs.readFileSync(path.join(__dirname,"../docs/adapters/hsck.ata"),"utf8");
  const enriched=await win.webContents.executeJavaScript(`(async()=>{
    const api=window.electronAPI;
    await api.loadAdapterPackage(${JSON.stringify(samplePackage)},"1wck.ata");
    const scoped = await api.catalogControl("scope","/vodtype/15.html");
    if(scoped.enabled || scoped.lists.length!==1 || scoped.lists[0].path!=="/vodtype/15.html" || scoped.choices.length!==8) throw new Error("single category scope failed");
    const restored = await api.catalogControl("scope","all");
    if(restored.lists.length!==8)throw new Error("all categories not restored");
    await api.setAiConfig({provider:"ollama",endpoint:${JSON.stringify(new URL(site.url).origin)},model:"metadata-smoke",apiKey:""});
    const before=await api.metadataControl("status");
    const after=await api.metadataControl("once",before.fingerprint);
    const result=await api.getCatalogPage({page:1,category:"",search:"雪山",quality:"Agent 补全"});
    return after.filled===1 && result.total===1 && result.rows[0].authorSource==="Agent 署名待确认" && result.rows[0].tags.join()==="雪山";
  })()`);
  await new Promise(resolve=>{site.server.close(resolve);site.server.closeAllConnections();});

  const failures = [];
  const expect = (cond, msg) => {
    if (!cond) failures.push(msg);
  };
  expect(enriched,"Agent metadata did not round-trip via the configured local endpoint");
  expect(
    pendingUi.row && pendingUi.text.includes("rate_visit") && pendingUi.dismissed,
    "待审批队列没有在界面上出现，或拒绝后没有消失: " + JSON.stringify(pendingUi),
  );
  expect(
    startupBrowser &&
      startupBrowser.toolbar &&
      startupBrowser.addressFocus &&
      startupBrowser.agentHidden &&
      startupBrowser.state.mode === "browser" &&
      startupBrowser.state.tabs.length === 1 &&
      activeBrowserTab(startupBrowser.state) &&
      activeBrowserTab(startupBrowser.state).url === "" &&
      activeBrowserTab(startupBrowser.state).id === startupBrowser.state.activeTabId &&
      JSON.stringify(startupBrowser.stripChildren) ===
        JSON.stringify(["browserTabSearch", "browserTabs", "browserNewTab"]) &&
      startupBrowser.logoLoaded &&
      startupBrowser.tabListRole === "tablist" &&
      startupBrowser.chromeHeight === 116 &&
      startupBrowser.stripHeight === 40 &&
      startupBrowser.toolbarRow === "browserToolbar",
    "startup is not the two-row tabbed browser surface: " + JSON.stringify(startupBrowser),
  );
  expect(
    newtabTiles.length === 0,
    "新标签页把作品访问当成网页历史: " + JSON.stringify(newtabTiles),
  );
  expect(
    // Bing 会把 www.bing.com 跳到 cn.bing.com，所以只认主域名。
    /^https:\/\/([\w-]+\.)*(yandex|google|bing)\.[a-z.]+\//.test(searchedUrl),
    "新标签页搜索没有跳到引擎的结果页: " + searchedUrl,
  );
  expect(probe.hasAPI, "window.electronAPI is not an object");
  expect(probe.hasSharedUtils, "window.sharedUtils was not provided by the shared utils <script>");
  expect(probe.hasWorksView, "window.worksView was not provided by the shared works-view <script>");
  expect(probe.hasAgentView, "window.agentView was not provided by the shared agent-view <script>");
  expect(
    probe.watchlistRemoveDomain.length > 0 && !probe.watchlistRemoveInline,
    "watchlist row does not expose a delegated remove key: " + probe.watchlistRemoveDomain,
  );
  expect(
    probe.missingRoutes.length === 0,
    "routes missing from electronAPI: " + probe.missingRoutes.join(", "),
  );
  expect(
    probe.unregistered.length === 0,
    "channels with no registered handler: " + probe.unregistered.join(", "),
  );
  expect(
    probe.watchlistText.includes("bilibili.com"),
    "renderer did not render the seeded watchlist entry",
  );
  expect(probe.worksText.includes(SEED_WORK_TITLE), "renderer did not render the seeded work");
  expect(probe.worksText.includes("1 分"), "renderer did not render the work's score");
  expect(probe.worksText.includes("B站"), "renderer did not render the work's site");
  // 行的 HTML 形状（类名与字段顺序）由视图模型决定，抽出来后必须一字不变。
  expect(
    /<div class="data-item[^"]*" data-work-id="[^"]+">\s*<div class="item-body[^"]*">\s*<div class="item-title[^"]*">[^<]*<\/div>\s*<div class="item-meta[^"]*">\s*<span[^>]*class="[^"]*\bbadge\b[^"]*">\d+ 分<\/span>\s*<span>\d+ 个来源<\/span>\s*<span>\d+ 次访问<\/span>/.test(
      probe.worksRowHtml,
    ),
    "renderer did not render the work row as before: " + probe.worksRowHtml,
  );
  expect(
    probe.ambiguousText.includes("SMOKE 歧义甲") && probe.ambiguousText.includes("SMOKE 歧义乙"),
    "renderer did not surface ambiguous works: " + probe.ambiguousText,
  );
  expect(
    probe.catalogRendered && probe.candidatesText.includes(SEED_CANDIDATE_TITLE),
    "renderer did not render the seeded candidate in its own panel: " + probe.candidatesText,
  );
  expect(probe.detailVisible, "clicking a work did not open its detail");
  expect(
    probe.sourcesText.includes("B站") && probe.sourcesText.includes("电视猫"),
    "work detail did not list each source separately",
  );
  expect(probe.sourcesText.includes(SEED_EDITION), "work detail did not render the edition");
  expect(
    probe.sourcesText.includes(SEED_VISIT_URL_A) && probe.sourcesText.includes(SEED_VISIT_URL_B),
    "work detail did not render each source's latest address",
  );
  // 来源行的 HTML 形状（类名与字段顺序）由视图模型决定，抽出来后必须一字不变。
  expect(
    /<div class="data-item[^"]*" data-open-url="[^"]+">\s*<div class="item-body[^"]*">\s*<div class="item-title[^"]*">\s*<span[^>]*class="[^"]*\bbadge\b[^"]*" style="border-color:[^;"]+;? ?color:[^;"]+;?">[^<]+<\/span>\s*<span[^>]*class="[^"]*\bbadge\b[^"]*">[^<]+<\/span>\s*<\/div>\s*<div class="item-meta[^"]*">\s*<span>\d+ 次访问<\/span>\s*<span>[^<]*<\/span>\s*<span class="item-url[^"]*">[^<]*<\/span>/.test(
      probe.sourcesRowHtml,
    ),
    "renderer did not render the source row as before: " + probe.sourcesRowHtml,
  );
  // 访问行的 HTML 形状同样由视图模型决定。
  expect(
    /<div class="data-item[^"]*" data-url="[^"]+">\s*<input[^>]*class="rec-checkbox[^"]*"[^>]*data-action="rec-select"[^>]*data-id="[^"]+"[^>]*>\s*<div class="item-body[^"]*">\s*<div class="item-title[^"]*">[^<]*<\/div>\s*<div class="item-meta[^"]*">\s*<span[^>]*class="[^"]*\bbadge\b[^"]*" style="border-color:[^;"]+;? ?color:[^;"]+;?">[^<]+<\/span>\s*<span[^>]*class="[^"]*\bbadge\b[^"]*">[^<]+<\/span>\s*<span>[^<]+<\/span>\s*<span>停留 [^<]+<\/span>\s*<span class="item-url[^"]*">[^<]*<\/span>/.test(
      probe.visitRowHtml,
    ),
    "renderer did not render the visit row as before: " + probe.visitRowHtml,
  );
  expect(
    probe.visitsText.includes(SEED_VISIT_URL_A) && probe.visitsText.includes(SEED_VISIT_URL_B),
    "work detail did not render every visit's address",
  );
  expect(
    probe.visitsText.includes(SEED_DWELL_TEXT),
    "work detail did not render the visit's dwell time",
  );
  expect(probe.hasOpenLatest, "work detail did not offer opening the latest visit");
  expect(probe.worksHealthText.includes("未归类"), "renderer did not render the 未归类 group");
  expect(probe.worksHealthText.includes("1 条"), "renderer did not render the unattributed count");
  expect(
    probe.unattributedText.includes(SEED_UNATTR_TITLE),
    "未归类 group did not list the unattributed visit",
  );
  expect(
    /回填完成：未归属 \d+ → \d+ 条/.test(probe.backfillText),
    "renderer did not report backfill progress/counts: " + probe.backfillText,
  );
  expect(
    /重新解析完成：未归属 \d+ → \d+ 条/.test(probe.reparseText),
    "renderer did not report reparse progress/counts: " + probe.reparseText,
  );
  expect(
    probe.ratingsText.includes(SEED_TITLE) && probe.ratingsStarCount > 0,
    "the 评分 panel did not list the visits with stars: " + probe.ratingsText,
  );
  expect(
    probe.ratedRows === 1 &&
      probe.ratedRecord &&
      probe.ratedRecord.rating === 4 &&
      probe.starsOn === 4,
    "clicking a star did not record the rating on the visit: " + JSON.stringify(probe.ratedRecord),
  );
  expect(
    afterRateState.after === "back" &&
      afterRateState.urlBefore &&
      afterRateState.urlAfter &&
      afterRateState.urlAfter !== afterRateState.urlBefore,
    "the rating capability's afterRate action did not run: " + JSON.stringify(afterRateState),
  );
  expect(
    basics.bookmarkBar === 1 && basics.star === "Bookmark",
    "书签栏没有出现刚加的书签：" + JSON.stringify(basics),
  );
  expect(
    basics.profiles >= 2 && basics.switched,
    "Profile 切换后没有换成新 session 的空标签页：" + JSON.stringify(basics),
  );
  expect(basics.downloads.length===1 && basics.downloads[0].state==="completed" &&
    exported && basics.downloads[0].savePath===path.join(savedDirectory,exported[0]) &&
    basics.downloads[0].receivedBytes===exported[1].length,"MP4 下载记录与成品不符");

  expect(
    linkStatusProbe.badge === "已打开" && linkStatusProbe.external === false,
    "the 链接状态 capability did not mark the page's own links: " + JSON.stringify(linkStatusProbe),
  );
  expect(
    ratingProbe.bottomRight && ratingProbe.stars === 5 && ratingProbe.rating === 4,
    "the 评分 capability did not record the rating on the visit: " + JSON.stringify(ratingProbe),
  );
  expect(
    loadedPackage &&
      loadedPackage.origin === "user" &&
      loadedPackage.capabilities.some((c) => c.id === "adFilter") &&
      loadedFileExists,
    "loading a .ata package did not take effect: " + JSON.stringify(loadedPackage),
  );
  expect(consoleErrors.length === 0, "renderer console errors: " + consoleErrors.join(" | "));

  expect(
    siteVisit.browserState &&
      siteVisit.browserState.mode === "browser" &&
      activeBrowserTab(siteVisit.browserState) &&
      activeBrowserTab(siteVisit.browserState).url === site.url,
    "address submission did not publish the committed BrowserState: " +
      JSON.stringify(siteVisit.browserState),
  );
  expect(
    initialLayout &&
      initialLayout.visible &&
      initialLayout.noPreload &&
      initialLayout.bounds.x === 0 &&
      initialLayout.bounds.y === 116 &&
      initialLayout.toolbarHeight === 48 &&
      initialLayout.tabStripHeight === 40 &&
      initialLayout.bounds.width === initialLayout.content.width &&
      initialLayout.bounds.height === initialLayout.content.height - 116,
    "site view is not laid out below the real toolbar without a preload: " +
      JSON.stringify(initialLayout),
  );
  expect(
    seededHistoryProbe.initialActive &&
      seededHistoryProbe.hasDateGroup &&
      seededHistoryProbe.initialText.includes(SEED_TITLE) &&
      seededHistoryProbe.initialText.includes(SEED_UNATTR_TITLE) &&
      seededHistoryProbe.searchText.includes(SEED_UNATTR_TITLE) &&
      !seededHistoryProbe.searchText.includes(SEED_TITLE) &&
      seededHistoryProbe.emptyText.includes("没有找到匹配的访问"),
    "toolbar history did not list and search seeded global visits: " +
      JSON.stringify(seededHistoryProbe),
  );
  expect(
    historyProbe.initialActive &&
      historyProbe.initialText.includes(SITE_TITLE) &&
      historyProbe.clicked &&
      historyProbe.state &&
      historyProbe.state.mode === "browser" &&
      activeBrowserTab(historyProbe.state).url === site.url &&
      historyProbe.workspaceHidden,
    "history search did not open the local fixture visit: " + JSON.stringify(historyProbe),
  );
  expect(
    resizedLayout &&
      resizedLayout.bounds.y === 116 &&
      resizedLayout.bounds.width === resizedLayout.content.width &&
      resizedLayout.bounds.height === resizedLayout.content.height - 116,
    "site view bounds did not follow the window resize: " + JSON.stringify(resizedLayout),
  );
  expect(
    popupProbe.state &&
      activeBrowserTab(popupProbe.state) &&
      !activeBrowserTab(popupProbe.state).error &&
      popupProbe.sameContents &&
      popupProbe.windowCount === 1 &&
      popupProbe.visibleWindowCount === 1 &&
      popupProbe.visitsUnchanged,
    "popup did not reuse the one visible window, or unregistered browsing added a visit: " +
      JSON.stringify(popupProbe),
  );
  expect(
    invalidAddress.state &&
      activeBrowserTab(invalidAddress.state) &&
      activeBrowserTab(invalidAddress.state).url === popupUrl &&
      invalidAddress.error.length > 0,
    "invalid address replaced the page or produced no visible error: " +
      JSON.stringify(invalidAddress),
  );
  expect(
    backState &&
      forwardState &&
      backAgainState &&
      reloadState &&
      reloaded &&
      activeBrowserTab(reloadState) &&
      activeBrowserTab(reloadState).id === siteContentsId,
    "Back, Forward, or Reload did not act on the same site contents",
  );
  expect(
    settingsState &&
      settingsState.mode === "settings" &&
      restoredState &&
      restoredState.mode === "browser" &&
      hiddenSite.id === siteContentsId &&
      restoredSite.id === siteContentsId &&
      hiddenSite.url === site.url &&
      restoredSite.url === site.url &&
      hiddenSite.marker === "preserved" &&
      restoredSite.marker === "preserved" &&
      !hiddenSite.visible &&
      restoredSite.visible,
    "Settings did not preserve the same site contents and URL: " +
      JSON.stringify({ settingsState, restoredState, hiddenSite, restoredSite }),
  );
  expect(
    agentSourceClicked &&
      agentSourceState &&
      agentSourceState.mode === "browser" &&
      agentSourceSameContents,
    "Agent source opening did not return to the same browser contents",
  );
  // 站点页：打开一个真页面 → 库里多一条访问 → 归到作品 → 界面上看得见。
  expect(
    siteVisit.count === 1,
    "站点页开出来之后，库里出现了 " + siteVisit.count + " 条访问（应当只有 1 条）",
  );
  expect(
    !!siteVisit.record && siteVisit.record.tabId === siteContentsId && siteContentsId > 0,
    "站点页访问没有持久化所属 WebContents.id",
  );
  expect(
    !!siteVisit.record && !!siteVisit.record.workId,
    "站点页那条访问没有归到作品（workId 为空）",
  );
  expect(
    !!siteVisit.record && siteVisit.record.description.length > 0,
    "站点页没有把页面上的描述抽回来",
  );
  expect(
    !!siteVisit.record &&
      Array.isArray(JSON.parse(siteVisit.record.pageSignature || "[]")) &&
      JSON.parse(siteVisit.record.pageSignature).includes("maccms"),
    "站点页没有把页面签名抽回来：" +
      JSON.stringify(siteVisit.record && siteVisit.record.pageSignature),
  );
  expect(
    !!siteVisit.record &&
      !!JSON.parse(siteVisit.record.pageFields || "{}")["maccms.json"] &&
      !!JSON.parse(siteVisit.record.pageFields || "{}")["maccms.json"].cover,
    "站点页没有把适配器 collect 抽到的字段带回来",
  );
  expect(
    siteProbe && siteProbe.worksText.includes(SITE_TITLE),
    "站点页那次访问的作品没有出现在作品列表里：" + (siteProbe ? siteProbe.worksText : ""),
  );
  expect(siteProbe && siteProbe.statTotal !== "", "站点页那次访问之后统计没有更新");

  // 站点页里的视频：清单经媒体代理改写，广告段不再被拉（issue #75）。
  expect(!adRequested, "站点页拉过了广告段（广告没被去掉）：" + JSON.stringify(site.requested));
  expect(siteMedia.readyState >= 1, "站点页里的视频没有起播：" + JSON.stringify(siteMedia));
  expect(siteMedia.duration > 0, "站点页里的视频读不到时长：" + JSON.stringify(siteMedia));

  expect(
    localCopyUi.saved && localCopyUi.workspaceVisible && localSaveState.mode === "browser",
    "点击存到本机后没有显示已存本机，或媒体检测没有切到浏览器：" +
      JSON.stringify({ localCopyUi, localSaveState }),
  );
  expect(
    savedDetail &&
      savedDetail.localCopy &&
      path.resolve(savedDetail.localCopy.directory) === path.join(tmpDir, "local-copies", workId) &&
      fs.existsSync(savedDetail.localCopy.directory),
    "本地副本详情没有指向临时根目录下的真实目录：" +
      JSON.stringify(savedDetail && savedDetail.localCopy),
  );
  expect(exported && exported[1].toString("ascii",4,8)==="ftyp","保存后缺少以网页标题命名的 MP4");
  expect(
    savedManifest === site.manifest && savedManifest.includes("/media/ad-0.ts"),
    "归档的根清单不是服务端原文（含广告引用）：" + JSON.stringify(savedManifest),
  );
  expect(
    savedSegments.some((body) => body.equals(site.seg0)) &&
      savedSegments.some((body) => body.equals(site.seg1)),
    "归档分片与 segment-0.ts / segment-1.ts 夹具的字节不一致",
  );
  expect(
    site.requested.includes("/media/ad-0.ts"),
    "原始归档没有请求广告段：" + JSON.stringify(site.requested),
  );
  expect(
    localCopyUi.detailText.includes("已存本机"),
    "作品详情没有显示已存本机：" + localCopyUi.detailText,
  );
  expect(
    localCopyUi.worksRowText.includes(SITE_TITLE) && localCopyUi.worksRowText.includes("已存本机"),
    "作品列表行没有显示已存本机：" + localCopyUi.worksRowText,
  );
  expect(
    afterSaveRecords.length === beforeSaveRecords.length,
    "保存本地副本改变了访问总数：" + `${beforeSaveRecords.length} → ${afterSaveRecords.length}`,
  );
  expect(
    beforeSaveWork &&
      afterSaveWork &&
      afterSaveWork.visitCount === beforeSaveWork.visitCount &&
      afterSaveWork.hasLocalCopy === true,
    "保存本地副本改变了访问数，或数据库行没有本地副本标记：" +
      JSON.stringify({ before: beforeSaveWork, after: afterSaveWork }),
  );
  expect(
    afterSaveHealth.adapters.find((adapter) => adapter.key === "maccms.json").matched ===
      beforeSaveHealth.adapters.find((adapter) => adapter.key === "maccms.json").matched,
    "保存本地副本触发了一次被去重掩盖的页面采集",
  );
  expect(
    reusedSave && reusedSave.reused === true && reuseDidNotNavigate,
    "第二次保存没有复用已有副本，或复用时导航/切换了模式：" +
      JSON.stringify({ reusedSave, reuseDidNotNavigate, afterReuseState }),
  );
  expect(reuseFilesUnchanged, "第二次保存改变了递归文件名或文件字节");
  expect(
    reuseRequestCountUnchanged,
    "第二次保存增加了上游请求：" + `${requestCountBeforeReuse} → ${site.requested.length}`,
  );
  expect(
    newTabState &&
      newTabFocused &&
      secondVisit.count === 1 &&
      secondVisit.record &&
      secondVisit.record.tabId === tabBId &&
      tabBId > 0 &&
      tabBId !== siteContentsId &&
      switchedAProbe.idB === tabBId,
    "New Tab did not create an independent contents with its own persisted visit: " +
      JSON.stringify({ newTabState, secondVisit, tabBId }),
  );
  expect(
    switchedA &&
      switchedB &&
      switchRequestsUnchanged &&
      switchedAProbe.markerA === "A" &&
      switchedAProbe.markerB === "B" &&
      switchedAProbe.visibleA === true &&
      switchedAProbe.visibleB === false &&
      switchedAProbe.urlB === urlB &&
      switchedAProbe.idA === siteContentsId &&
      switchedAProbe.idB === tabBId &&
      switchedAProbe.urlA === site.url,
    "switching real tab controls reloaded, lost, or exposed a background contents: " +
      JSON.stringify({ switchedA, switchedB, switchedAProbe }),
  );
  expect(
    !!independentHistory,
    "Back, Forward, or Reload changed the background tab instead of only the active tab",
  );
  expect(
    contextMenuProbe.menuCount === 1 &&
      JSON.stringify(contextMenuProbe.labels) ===
        JSON.stringify(["在新标签页中打开链接", "在右侧分屏打开链接"]) &&
      contextMenuProbe.state &&
      contextMenuProbe.state.activeTabId === tabBId &&
      contextMenuProbe.newTabId > 0 &&
      contextMenuProbe.newTabId !== tabBId &&
      contextMenuProbe.newTabId !== siteContentsId &&
      contextMenuProbe.newTabUrl === contextMenuProbe.expectedUrl &&
      contextMenuProbe.newTabVisible === false &&
      contextMenuProbe.originAlive &&
      contextMenuProbe.originMarker === "B" &&
      contextMenuProbe.otherAlive &&
      contextMenuProbe.otherMarker === "A" &&
      contextMenuProbe.windowCount === 1,
    "link context menu did not open only the exact HTTP link in a background tab: " +
      JSON.stringify(contextMenuProbe),
  );
  expect(
    multiSettings &&
      multiRestored &&
      multiSettings.activeTabId === tabBId &&
      multiRestored.activeTabId === tabBId &&
      allViewsHiddenInSettings &&
      nativePreserved,
    "Settings did not preserve the active tab and its native page state: " +
      JSON.stringify({
        multiSettings,
        multiRestored,
        allViewsHiddenInSettings,
        nativeBeforeSettings,
        nativeAfterSettings,
      }),
  );
  expect(
    rejectedInSettings.state &&
      rejectedInSettings.state.mode === "settings" &&
      rejectedInSettings.workspaceVisible &&
      rejectedInSettings.pressed === "true" &&
      activeBrowserTab(rejectedInSettings.state).url === settingsUrlBeforeReject,
    "rejected navigation desynchronized Settings mode: " + JSON.stringify(rejectedInSettings),
  );
  expect(!!popupOnlyOrigin, "popup did not open an independent tab");
  expect(
    !!backgroundClosePreservedActive,
    "background close destroyed or navigated the active tab",
  );
  expect(
    rightNeighborState &&
      leftNeighborState &&
      tabCContents.isDestroyed() &&
      tabDContents.isDestroyed(),
    "active close did not choose right then left, or close changed Settings mode",
  );
  expect(
    !!lastClosePreservedWindow,
    "last close did not leave one fresh blank tab in one visible app window: " +
      JSON.stringify({ lastCloseState, repeatedCloseState }),
  );

  if (failures.length) {
    console.error("SMOKE FAILED");
    for (const f of failures) console.error("  ✗ " + f);
    console.error("probe: " + JSON.stringify(probe));
    return 1;
  }

  // app.quit() 先关闭视图，再由应用在 will-quit 释放数据库锁。
  app.once("quit", () => fs.rmSync(tmpDir, { recursive: true, force: true }));
  console.log(
    `SMOKE PASSED: ${invokeRoutes.length} channels round-tripped, renderer painted seeded data, rating ${probe.ratedRecord.rating}★ recorded on visit ${probe.ratedRecord.id}`,
  );
  return 0;
}

const collectedConsoleErrors = [];

const watchdog = setTimeout(() => {
  console.error("SMOKE FAILED: timed out after " + TIMEOUT_MS + "ms");
  app.exit(1);
}, TIMEOUT_MS);

main()
  .catch((e) => {
    console.error("MAIN ERROR", e && e.stack ? e.stack : e);
    try {
      console.error("PROBE DUMP", JSON.stringify(probe).slice(0, 1200));
    } catch (x) {}
    try {
      console.error(
        "CONSOLE ERRORS",
        JSON.stringify(collectedConsoleErrors.slice(0, 8)).slice(0, 1500),
      );
    } catch (x) {}
    throw e;
  })
  .then((code) => {
    clearTimeout(watchdog);
    if(code)app.exit(code);
    else app.quit();
  })
  .catch((err) => {
    clearTimeout(watchdog);
    console.error("SMOKE FAILED: " + (err && err.stack ? err.stack : err));
    app.exit(1);
  });
