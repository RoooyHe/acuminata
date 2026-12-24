const { app, BrowserWindow, WebContentsView, ipcMain, session, shell, dialog } = require("electron");
const { randomUUID } = require("crypto");
const path = require("path");
const fs = require("fs");
const { RecordStore } = require("./agent/record-store");
const { createBrowser } = require("./site-page");
const { toClientMessage } = require("./agent/broadcast.ts");
const { parseAtaPackage } = require("./agent/adapters.ts");
const { createIPCDispatcher } = require("./agent/ipc-dispatcher.ts");
const { createExecuteTool } = require("./agent/tools/orchestrator.ts");
const { getTool } = require("./agent/tools.ts");
const { createAIProviders } = require("./agent/providers.ts");
const { CatalogWorker,mirrorPackage,saveMirrorProgress } = require("./agent/catalog-worker.ts");
const { fetchStaticList, verifyMirror } = require("./agent/catalog-html.ts");
const { collectListEntries } = require("./agent/adapter.ts");
const { reflectPrompt } = require("./agent/analysis-pipeline.ts");
const { applyReflection } = require("./agent/reflect.ts");
const { registerMediaScheme } = require("./media-proxy.ts");
const { videoFilename, exportMp4 } = require("./video-export.ts");
const { saveMediaCopy } = require("./local-copy.ts");
const { initLogger, log } = require("./agent/logger.ts");
const { registerBrowserTools } = require("./agent/browser-tools.ts");
const { createPluginSandbox } = require("./plugin-sandbox.js");
const { createPluginRuntime } = require("./agent/plugin-runtime.ts");
const { createClash } = require("./agent/clash.ts");

// 媒体代理的 scheme：站点页的媒体请求被重定向到这里（ADR-0012）。
// 必须在 app ready 之前登记，否则 Chromium 不认这个 scheme。
registerMediaScheme();

// Explicit override only (used by the smoke test); otherwise the user's real DB.
const DB_PATH = process.env.ACUMINATA_DB_PATH
  ? process.env.ACUMINATA_DB_PATH
  : path.join(app.getPath("userData"), "tracker.db");
// 应用根：开发时是项目根，打包后是 asar 根。**资源路径一律按它算**——
// 打包后 __dirname 变成 out/main，按 __dirname 拼的相对路径深度就变了。
// 冒烟测试用 `electron test/smoke.electron.js` 启动，这时 getAppPath() 是 test/ ——
// 它给 ACUMINATA_APP_ROOT 指真正的项目根（打包后就是 asar 根 ✓）。
const APP_ROOT = process.env.ACUMINATA_APP_ROOT || app.getAppPath();
// 内置适配器目录（只读）：随应用一起打包。
const ADAPTER_DIR = path.join(APP_ROOT, "adapters");
// 用户写的适配器放在这里（打包后内置的 adapters/ 在 asar 里、不可写）。
// 与内置适配器同一种格式、同一个 loader，同名时用户目录覆盖内置（ADR-0006）。
// .ata 包也落在这里（设置页加载的），同一个目录、同一个 loader。
const USER_ADAPTER_DIR =
  process.env.ACUMINATA_ADAPTER_DIR || path.join(app.getPath("userData"), "adapters");
const LOCAL_COPY_ROOT =
  process.env.ACUMINATA_LOCAL_COPY_DIR || path.join(app.getPath("userData"), "local-copies");
// Clash 内核的工作目录：机场配置与内核的缓存都在这里（可用环境变量改，测试用）。
const CLASH_DIR = process.env.ACUMINATA_CLASH_DIR || path.join(app.getPath("userData"), "clash");

let mainWindow;
let ratingView;
let sitePage;
let store;
let catalogWorker;
const {MetadataWorker}=require('./agent/metadata-worker.ts');
let metadataWorker;
const {TagCleaner}=require('./agent/m4-tags.ts');
let tagCleaner;
/** Clash 内核（mihomo）的薄壳；起停、测速、切节点都经它。 */
let clash;
/** 当前 Profile（决定站点页用哪个 session）。 */
let activeProfile = { id: "default", partition: "persist:acuminata" };

/** 关掉库连接：退出时调，测试也用它放掉文件锁。 */
let storeClosed=false;
function closeStore() {
  if(storeClosed)return;
  storeClosed=true;
  try {
    tagCleaner?.stop();
    metadataWorker?.stop();
    catalogWorker?.stop();
    if (store) store.close();
  } catch (e) {
    log.warn("db:close-failed", { error: e.message });
  }
}
let localCopyQueue = Promise.resolve();
let browserMode = "browser";
// ── Node.js transport for agent/providers.js ─────────────────────────────────

function nodeHttpRequest(urlStr, options, timeout) {
  const url = new URL(urlStr);
  const http = url.protocol === "https:" ? require("https") : require("http");
  const body = options.body || "";
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === "https:" ? 443 : 80),
        path: url.pathname + url.search,
        method: options.method || "POST",
        headers: Object.assign(
          {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(body),
          },
          options.headers || {},
        ),
        timeout: timeout || 60000,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          if (res.statusCode >= 400) {
            reject(
              new Error("HTTP " + res.statusCode + " → " + urlStr + " : " + data.slice(0, 200)),
            );
            return;
          }
          resolve({ status: res.statusCode, data });
        });
      },
    );
    req.on("error", (e) => reject(new Error(e.message + " → " + urlStr)));
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timeout → " + urlStr));
    });
    req.write(body);
    req.end();
  });
}

const aiProviders = createAIProviders(() => store.getAIConfig(), nodeHttpRequest);

// ── Composition root ─────────────────────────────────────────────────────────

async function init() {
  initLogger(path.join(app.getPath("userData"), "logs"));
  log.info("app:start", { version: app.getVersion(), platform: process.platform });
  // 目录先建出来：用户才找得到往哪儿放适配器（不存在时 loadAdapters 也只是读空）。
  try {
    fs.mkdirSync(USER_ADAPTER_DIR, { recursive: true });
  } catch (e) {
    /* 建不出来就当没有用户适配器 */
  }
  store = new RecordStore(
    DB_PATH,
    (type, data) => {
      broadcastToRenderer(toClientMessage(type, data));
      if (type === "catalogUpdated" || type === "recordAdded" || type === "recordUpdated" || type === "recordsCleared") {
        sitePage?.repaintLinkStatuses();
        if (type !== "recordAdded") publishBrowserState();
      }
    },
    {
      adapterDirs: [ADAPTER_DIR, USER_ADAPTER_DIR],
      localesDir: path.join(APP_ROOT, "locales"),
      migrationsDir: path.join(APP_ROOT, "drizzle"),
    },
  );

  await store.init();
  activeProfile = store.getProfile(store.readBrowserData("default", "activeProfile", "default")) || activeProfile;

  // 库文件读不出来时已被挪到一边、这次以空库启动；日志记一次，界面加载后再弹一次。
  if (store.recovered) {
    const where = store.recovered.backupPath
      ? `已挪到 ${store.recovered.backupPath}`
      : "原文件挪不动，保持原样";
    log.warn("db:recovered", { backupPath: store.recovered.backupPath, where });
  }

  // 写失败不能默默咽下去：文件被占住 / 磁盘满时，这次访问就是没存上。
  store.onWriteError((e) => {
    log.error("db:write-failed", { error: e.message });
    broadcastToRenderer(toClientMessage("databaseSaveFailed", { error: e.message }));
  });

  // 写立刻落盘（better-sqlite3），没有防抖保存这回事；退出时把连接关掉。
  // app.exit() 不走 will-quit，所以再挂一个 process 的 exit（测试就是这么退的）。
  app.on("will-quit", closeStore);
  process.on("exit", closeStore);
  // 内核是我们起的子进程：应用退出时一并关掉，不留孤儿。
  app.on("before-quit", () => clash && clash.stop());
  process.on("exit", () => clash && clash.stop());

  // 能力网关：Agent 与插件调用内核能力的唯一入口（ADR-0019）。默认没有任何授权。
  const gateway = store.createGateway({ now: () => Date.now(), uuid: () => randomUUID() });

  // Agent tooling
  const executeTool = createExecuteTool({
    writeStore: store.getAgentWriteStore(),
    watchlist: store.getWatchlist(),
    triggerReflectionOnDelete: triggerReflectionOnDelete,
    getTool,
    readStore: store.getAgentReadStore(),
  });

  catalogWorker=new CatalogWorker(store,loadListEntries);
  metadataWorker=new MetadataWorker(store,aiProviders);
  metadataWorker.schedule();
  tagCleaner=new TagCleaner(store);
  tagCleaner.schedule();
  createWindow();

  clash = createClash({ dir: CLASH_DIR });

  // 站点页：Acuminata 自己承载的站点页面（ADR-0011）。它把页面打开、把看到的字段交出来；
  // 算不算一次访问由下面这条写入路径判（判定只做一次，ADR-0002）。
  mainWindow.webContents.on("before-input-event", onBrowserKey);
  sitePage = createBrowser({
    hostWindow: mainWindow,
    onBrowserKey,
    getAdapters: () => store.getAdapters(),
    getWatchlist: () => store.getWatchlist(),
    onVisit: recordIncomingVisit,
    getVisitStatus: (siteKey, paths) => store.getVisitStatusByPaths(siteKey, paths),
    onAdapterWarning: (file, message) => {
      store.reportAdapterWarning(file, message);
      broadcastToRenderer(
        toClientMessage("adapterHealthUpdated", { health: store.getHealthSnapshot() }),
      );
    },
    onStateChange: handleSitePageStateChange,
    readBrowserData: (profileId, key, fallback) => store.readBrowserData(profileId, key, fallback),
    writeBrowserData: (profileId, key, value) => {
      store.writeBrowserData(profileId, key, value);
      if (key === "history" || key === "playback") {
        const type = key === "history" ? "browserHistoryUpdated" : "playbackUpdated";
        broadcastToRenderer(toClientMessage(type, {}));
      }
    },
    getMode: () => browserMode,
    getProfile: () => activeProfile,
    getProxyUrl: () => clash.proxyUrl,
    onPlaylist: scheduleAutoPick,
    onVideoDownload: downloadPlayerVideo,
    onDownloadStart: (entry) => store.startDownload(entry).id,
    onDownloadProgress: (id, received) => store.downloadProgress(id, received),
    onDownloadDone: (id, state, patch) => store.finishDownload(id, state, patch),
  });
  handleSitePageStateChange();

  // 上次加载过机场配置就接着跑；内核不在或配置坏了只记日志，界面里再让用户处理。
  await clash.startIfConfigured().catch((e) => {
    log.warn("clash:auto-start-failed", { error: e.message });
  });
  sitePage.applyProxy();

  // 内核能力注册成网关工具（sitePage 建好之后才有浏览器可操作）。
  registerBrowserTools(gateway, { sitePage, store });

  // 脚本包（.ata version 2）：包里的工具注册成网关能力，脚本跑在沙箱里（ADR-0023）。
  const pluginSandbox = createPluginSandbox({ gateway });
  const pluginRuntime = createPluginRuntime(gateway, pluginSandbox);
  syncPlugins = () => pluginRuntime.sync(store.getAdapters());
  syncPlugins();
  app.on("before-quit", () => pluginSandbox.dispose());

  // IPC
  createIPCDispatcher(ipcMain, store, {
    providers: aiProviders,
    executeTool,
    gateway,
    openSitePage: (url) => {
      sitePage.open(url);
      return setBrowserMode("browser");
    },
    browser: {
      getState: getBrowserState,
      history: () => sitePage.history(),
      continueWatching: () => sitePage.continueWatching(),
      navigate: navigateBrowser,
      action: browserAction,
      setMode: setBrowserMode,
      newTab: () => {
        sitePage.newTab();
        return setBrowserMode("browser");
      },
      activateTab: (tabId) => {
        sitePage.activateTab(tabId);
        return setBrowserMode("browser");
      },
      closeTab: (tabId) => {
        sitePage.closeTab(tabId);
        return getBrowserState();
      },
    },
    getShellWebContents: () => mainWindow.webContents,
    getRatingWebContents: () => ratingView?.webContents,
    rateFromOverlay,
    // 标签页在各 Profile 的 Session 中独立恢复。
    switchProfile: (profile) => {
      if (activeProfile.id === profile.id) return;
      sitePage.switchProfile(() => {
        activeProfile = profile;
        store.writeBrowserData("default", "activeProfile", profile.id);
        broadcastToRenderer(toClientMessage("catalogUpdated",{}));
      });
      publishBrowserState();
    },
    // 在文件管理器里显示下载的文件。
    revealPath: (target) => {
      if (!fs.existsSync(target)) return false;
      shell.showItemInFolder(target);
      return true;
    },
    saveWorkLocalCopy,
    loadAdapterPackage,
    removeAdapterPackage,
    setAdapterPackageEnabled,
    reloadAdapters,
    backupDir: path.join(app.getPath("userData"), "backups"),
    // IPC 的 works:health 要的是适配器行本身；访问广播里带走整份快照。
    getAdapterHealth: () => store.getHealthSnapshot().adapters,
    fetchCandidates: (resume)=>catalogWorker.manual(resume),
    catalogControl,
    metadataControl:(action,fingerprint)=>action.startsWith("tags")?tagCleaner.control(action):metadataWorker.control(action,fingerprint),
    // agent 执行进度不是 store 的状态变更，走传输层自己的广播，不问 store 要事件。
    // ponytail: executor 交来整条事件对象，这里按封装前的线上形状（整条对象当 type）
    // 转发，保持无行为变化。代价是 agent_status 在渲染端一直不可见
    // （ui/renderer.js 按 data.type === "agent_status" 判断）；修这个形状是行为变更，另开。
    broadcastAgentEvent: (event) => broadcastToRenderer({ type: event }),
    // 内核起停之后站点页的代理要跟着换，所以这里包一层，不让 IPC 层知道站点页。
    clash: {
      status: () => clash.status(),
      load: async (source) => {
        await clash.load(source);
        await clash.start();
        sitePage.applyProxy();
        return clash.status();
      },
      start: async () => {
        await clash.start();
        sitePage.applyProxy();
        return clash.status();
      },
      stop: () => {
        clash.stop();
        sitePage.applyProxy();
        return clash.status();
      },
      test: () => clash.testDelays(),
      select: async (name) => {
        await clash.select(name);
        return clash.status();
      },
      setCorePath: (corePath) => {
        clash.setCorePath(corePath);
        return clash.status();
      },
    },
  });
}

// ── Clash 内核：播放时挑最快的节点 ───────────────────────────────────────────
// 开始播放（站点页或我们自己的播放器取到第一份清单）就测一遍全部节点，切到延迟最低的。
// 内核没起就什么都不做；测速与切换都只发生在后台，播放不等它。

let autoPickTimer = null;
let autoPicking = false;

function scheduleAutoPick() {
  if (!clash || !clash.running || autoPickTimer || autoPicking) return;
  autoPickTimer = setTimeout(async () => {
    autoPickTimer = null;
    autoPicking = true;
    try {
      const picked = await clash.pickFastest();
      log.info("clash:auto-pick", { current: picked.current });
      broadcastToRenderer(toClientMessage("clashUpdated", {}));
    } catch (e) {
      log.warn("clash:auto-pick-failed", { error: e.message });
    } finally {
      autoPicking = false;
    }
  }, 500);
}

function broadcastToRenderer(data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("data-update", data);
  }
}

// ── .ata 适配器包（设置页加载） ─────────────────────────────────────────────
// 包是**数据**：写进用户目录，重新读一遍适配器，站点页下一次就用它。
// 脚本包与网关工具的同步（init 里接上真正的实现）：加载、删除、重载包之后都要调一次。
let syncPlugins = () => {};

// 写坏了不写盘：解析与校验先过（parseAtaPackage 抛错 = 不合法，界面显示原因）。

/** 文件名只留安全的字符，且必须落在用户目录里。 */
function safePackageFileName(name) {
  const base = String(name || "")
    .split(/[\\/]/)
    .pop()
    .trim();
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^\.+/, "");
  if (!cleaned || cleaned === ".ata") throw new Error("文件名不合法");
  return cleaned.endsWith(".ata") ? cleaned : cleaned + ".ata";
}

function loadAdapterPackage(text, fileName) {
  const pkg = parseAtaPackage(text);
  const file = safePackageFileName(fileName || pkg.name);
  fs.mkdirSync(USER_ADAPTER_DIR, { recursive: true });
  fs.writeFileSync(path.join(USER_ADAPTER_DIR, file), text, "utf8");
  store.reloadAdapters();
  store.setAdapterPackageEnabled(file, true);
  syncPlugins();
  refreshSitePageCapabilities();
  return store.getAdapterPackages();
}

function setAdapterPackageEnabled(file, enabled) {
  store.setAdapterPackageEnabled(file, enabled);
  syncPlugins();
  refreshSitePageCapabilities();
  return store.getAdapterPackages();
}

function removeAdapterPackage(file) {
  const name = safePackageFileName(file);
  const target = path.join(USER_ADAPTER_DIR, name);
  if (fs.existsSync(target)) fs.unlinkSync(target);
  store.reloadAdapters();
  syncPlugins();
  refreshSitePageCapabilities();
  return store.getAdapterPackages();
}

/** 同步打开的站点页和外壳中的包状态。 */
function refreshSitePageCapabilities() {
  sitePage?.refresh();
  broadcastToRenderer(toClientMessage("adapterPackagesUpdated", {}));
}

/** 重新读一遍适配器目录（仓库里的包改了、用户自己放了文件）。 */
function reloadAdapters() {
  store.reloadAdapters();
  syncPlugins();
  refreshSitePageCapabilities();
  return store.getAdapterPackages();
}

function getBrowserState() {
  return { mode: browserMode, ...sitePage.getState() };
}

function publishBrowserState() {
  if (sitePage && mainWindow && !mainWindow.isDestroyed()) {
    const state = getBrowserState();
    mainWindow.webContents.send("browser:state", state);
    updateRatingOverlay(state);
  }
}

function rateableTab(state) {
  if (state.mode !== "browser") return null;
  const tab = state.tabs.find(({ id }) => id === state.activeTabId);
  if (!tab?.url || !tab.recordId || !tab.capabilities.includes("rating")) return null;
  return tab;
}

function rateFromOverlay(tabId, recordId, value) {
  const tab = rateableTab(getBrowserState());
  if (!tab || tab.id !== tabId || tab.recordId !== recordId) return;
  const record = store.getRecordById(recordId);
  if (!record) return;
  const rating = record.rating === value ? 0 : value;
  store.setRecordRating(recordId, rating);
  if (rating && tab.ratingAfter === "close") sitePage.closeTab(tabId);
  else if (rating && tab.ratingAfter === "back") browserAction("back");
  publishBrowserState();
}

function updateRatingOverlay(state) {
  const tab = rateableTab(state);
  const record = tab && store.getRecordById(tab.recordId);
  if (!record) {
    ratingView?.setVisible(false);
    return;
  }

  if (!ratingView) {
    ratingView = new WebContentsView({
      webPreferences: {
        preload: path.join(APP_ROOT, "out/preload/index.js"),
        additionalArguments: ["--acuminata-rating-overlay"],
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    ratingView.setBackgroundColor("#00000000");
    ratingView.setVisible(false);
    const contents = ratingView.webContents;
    contents.setWindowOpenHandler(() => ({ action: "deny" }));
    contents.on("will-navigate", (event) => event.preventDefault());
    contents.once("did-finish-load", publishBrowserState);
    mainWindow.contentView.addChildView(ratingView);
    const load = process.env.ELECTRON_RENDERER_URL
      ? contents.loadURL(new URL("?rating-overlay", process.env.ELECTRON_RENDERER_URL).href)
      : contents.loadFile(path.join(APP_ROOT, "out/renderer/index.html"), { query: { "rating-overlay": "" } });
    load.catch((error) => log.error("rating-overlay:load", { error: error.message }));
    return;
  }
  if (ratingView.webContents.isLoading()) {
    ratingView.setVisible(false);
    return;
  }

  const { width, height } = mainWindow.getContentBounds();
  ratingView.setBounds({ x: width - 186, y: height - 60, width: 170, height: 44 });
  if (mainWindow.contentView.children.at(-1) !== ratingView) mainWindow.contentView.addChildView(ratingView);
  ratingView.webContents.send("rating-overlay:state", { tabId: tab.id, recordId: record.id, rating: record.rating });
  ratingView.setVisible(true);
}

function handleSitePageStateChange() {
  // 站点页自己排好视图了（notifyStateChange 里排的）；这里只发状态。
  publishBrowserState();
}

// 网页和外壳各有自己的键盘焦点。只转发已知快捷键，保留网页的其它按键。
function onBrowserKey(event, input) {
  if (input.type !== "keyDown" || input.isComposing || input.alt) return;
  if (!(process.platform === "darwin" ? input.meta : input.control)) return;
  const key = input.key.toLowerCase();
  if (input.shift && key !== "tab") return;
  if (!["l", "t", "w", "h", "j", "tab"].includes(key)) return;
  event.preventDefault();
  if (input.isAutoRepeat && key !== "tab") return;
  const shell = mainWindow.webContents;
  if (["l", "h", "j"].includes(key)) shell.focus();
  shell.send("browser:shortcut", input.shift ? "previous" : key);
}

function setBrowserMode(mode) {
  if (mode !== "browser" && mode !== "settings") throw new Error("无效的浏览器模式");
  browserMode = mode;
  sitePage.layout();
  const target = mode === "browser" && sitePage.webContents?.getURL()
    ? sitePage.webContents
    : mainWindow.webContents;
  target.focus();
  publishBrowserState();
  return getBrowserState();
}

function navigateBrowser(address) {
  sitePage.open(address);
  return setBrowserMode("browser");
}

function browserAction(action) {
  browserMode = "browser";
  sitePage.action(action);
  sitePage.layout();
  publishBrowserState();
  return getBrowserState();
}

// ── 适配器健康度 ──────────────────────────────────────────────────────────────
// 区分「这一页不是作品页」（正常丢弃）与「适配器已失效」（会静默丢整段历史）。
// 见 docs/adr/0003 的后果条：用户自己写适配器，改版是常态，静默失效是头号故障。
// 计数器由 RecordStore 持有：命中的访问随那唯一一条 record 广播带上快照，
// 丢弃/去重没有 record 广播，下面的分支单独推一份（一条访问一条广播）。

// 站点页的来料 → 落库 + 广播（ADR-0011）。
//
// 一条访问走一条通道：列表页 → 闸门 → 身份键 → 同组同路径去重 → 当日计分 →
// 作品归属 → 落库，全部在 store 内一次判完（docs/adr/0002）。
// store.recordVisit 自己发出那唯一一条 recordAdded/recordUpdated 广播
// （带访问 + 作品行 + 统计 + 健康度），这里只在没有那条广播时补健康度。
function recordIncomingVisit(incoming) {
  const result = store.recordVisit(incoming);
  if (result.action === "drop" || result.action === "ignore") {
    // 丢弃/去重都不产生 record 广播，健康度得自己推一次，
    // 否则「连续丢弃且从未命中」的站点要等下一次无关更新才看得见。
    broadcastToRenderer(
      toClientMessage("adapterHealthUpdated", { health: store.getHealthSnapshot() }),
    );
    return result;
  }

  // 身份键指向多部作品：按 ADR-0002 那是「误合」风险，不静默合并，
  // 只报到日志等用户裁决（记录已经照常落库）。
  if (result.ambiguous) {
    console.warn("[Works] 身份键指向多个作品，需要用户裁决:", JSON.stringify(result.keys));
  }
  return result;
}

// Share the download panel and byte counters across player and library exports.
async function exportVideoJob({directory,sourceUrl,pageUrl,filename,profileId,fetch,playbackOnly=false}) {
  const id = store.startDownload({url:pageUrl,filename:path.basename(filename),profileId}).id;
  let received=0, last=0;
  try {
    const saved=await saveMediaCopy({
      sourceUrl,directory,playbackOnly,
      fetch: async (url)=>{
        if(storeClosed)throw new Error("应用已关闭");
        const response=await fetch(url);
        received+=response.body.length;
        if(!storeClosed && Date.now()-last>=500){
          store.downloadProgress(id,received);
          last=Date.now();
        }
        return response;
      },
    });
    if(storeClosed)throw new Error("应用已关闭");
    const result=await exportMp4(saved.directory,filename);
    if(!storeClosed)store.finishDownload(id,"completed",{
      filename:path.basename(result.file),savePath:result.file,
      totalBytes:result.size,receivedBytes:result.size,
    });
    return {...saved, file:result.file};
  } catch(error) {
    if(!storeClosed)store.finishDownload(id,"failed",{receivedBytes:received});
    throw error;
  }
}

async function downloadPlayerVideo(request) {
  try {
    const selection=await dialog.showSaveDialog(mainWindow,{
      title:"保存独立视频",
      defaultPath:path.join(app.getPath("downloads"),videoFilename(request.title)),
      filters:[{name:"MP4 视频",extensions:["mp4"]}],
    });
    if(selection.canceled || !selection.filePath || storeClosed)return;
    const filename=/\.mp4$/i.test(selection.filePath)?selection.filePath:selection.filePath+".mp4";
    const run=async()=>{
      const root=await fs.promises.mkdtemp(path.join(app.getPath("temp"),"acuminata-video-"));
      try{
        await exportVideoJob({...request,playbackOnly:true,directory:path.join(root,"source"),filename});
      }finally{
        await fs.promises.rm(root,{recursive:true,force:true}).catch(()=>{});
      }
    };
    const job=localCopyQueue.then(run);
    localCopyQueue=job.catch(()=>{});
    await job;
  }catch(error){
    if(!storeClosed && mainWindow && !mainWindow.isDestroyed()){
      void dialog.showMessageBox(mainWindow,{type:"error",message:"视频下载失败",detail:String(error.message).replace(/https?:\/\/\S+/g,"视频源")});
    }
  }
}

async function performSaveWorkLocalCopy(workId) {
  const detail = store.getWorkDetail(workId);
  if (!detail) throw new Error("作品不存在");
  const existing = store.getLocalCopy(workId);
  const directory=existing?.directory || path.join(LOCAL_COPY_ROOT,workId);
  if(existing && fs.existsSync(directory)){
    const video=(await fs.promises.readdir(directory,{withFileTypes:true})).find(f=>f.isFile()&&/\.mp4$/i.test(f.name));
    if(video)return {localCopy:existing,reused:true,file:path.join(directory,video.name)};
  }
  const latest = detail.visits[0];
  if (!latest) throw new Error("作品没有可保存的来源");
  let sourceUrl = existing?.sourceUrl || "";
  let pageUrl = latest.url;
  let title=latest.title || detail.work.title;
  const profileId=activeProfile.id;
  const fetchMedia=sitePage.mediaFetcher();
  if (!fs.existsSync(path.join(directory, "source.json"))) {
    setBrowserMode("browser");
    const media = await sitePage.openForMedia(store.resolveOpenUrl(latest.url));
    sourceUrl = media.src;
    pageUrl = media.pageUrl;
    title = media.title || title;
  }
  const saved = await exportVideoJob({
    sourceUrl,directory,pageUrl,profileId,filename:path.join(directory,videoFilename(title)),
    fetch: (url) => fetchMedia(url, pageUrl),
  });
  if(storeClosed)throw new Error("应用已关闭");
  const localCopy = existing || store.markLocalCopy(workId, {
    sourceUrl: saved.sourceUrl,
    directory: saved.directory,
  });
  return { localCopy, reused: false, file:saved.file };
}

function saveWorkLocalCopy(workId) {
  if (typeof workId !== "string" || !workId) {
    return Promise.reject(new Error("无效的作品 ID"));
  }
  const job = localCopyQueue.then(() => performSaveWorkLocalCopy(workId));
  localCopyQueue = job.catch(() => {});
  return job;
}

// ── Reflection ───────────────────────────────────────────────────────────────

async function triggerReflectionOnDelete(deletedRecords) {
  try {
    const prompt = store.buildDeleteReflectionPrompt(deletedRecords);
    const reflection = await reflectPrompt(aiProviders, prompt);
    applyReflection(store.upsertMemory.bind(store), reflection, null);
  } catch (e) {
    console.error("Reflection on delete error:", e);
  }
}

// ── 候选抓取 ────────────────────────────────────────────────────────────────
// 1wck 直接解析静态 HTML；其余适配器沿用 ADR-0005 的隐藏窗口，
// 然后在渲染后的 DOM 上跑同一套 collect 选择器（同一个自足函数）。
// 手动抓取或用户开启的同步任务，每次只处理一个列表页。

/** 读取一页列表，静态和动态页面共用相同的选择器。 */
async function loadListEntries(listDecl, pageUrl, nextUrl, verifying = false) {
  if (listDecl.entryPath && (verifying || store.getAdapters().some(pkg=>["hsck.ata","1wck.ata"].includes(pkg.file) && pkg.list?.some(l=>l.url===listDecl.url)))) {
    return fetchStaticList(listDecl,pageUrl,nextUrl,host=>{
      if(!verifying && !catalogWorker?.stopped) store.writeBrowserData("default","catalogRedirect",host);
    });
  }
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  let timer;
  try {
    await Promise.race([
      win.loadURL(pageUrl),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("列表页载入超时")), 20000);
      }),
    ]);
    const landing = new URL(win.webContents.getURL());
    const requestedPage = new URL(pageUrl);
    if (landing.origin !== requestedPage.origin) {
      if (
        !verifying &&
        !catalogWorker?.stopped &&
        landing.protocol === "https:" &&
        !landing.port &&
        store.getAdapters().some((pkg) => ["hsck.ata","1wck.ata"].includes(pkg.file) && pkg.list?.includes(listDecl))
      ) {
        store.writeBrowserData("default", "catalogRedirect", landing.hostname);
      }
      throw new Error("列表页跳转至 " + landing.origin + "，请检查站点地址");
    }
    const expr = `(${collectListEntries.toString()})(${JSON.stringify(listDecl)}, document, location.href)`;
    for (let i = 0; i < 25; i++) {
      const entries = await win.webContents.executeJavaScript(expr, true);
      if (entries?.length) {
        const landed = new URL(win.webContents.getURL());
        const requested = new URL(pageUrl);
        if (
          landed.origin !== requested.origin ||
          (listDecl.entryPath && landed.pathname !== requested.pathname)
        )
          throw new Error("列表页跳转至 " + landed.origin + "，请检查站点地址");
        const hasNext =
          !!nextUrl &&
          (await win.webContents.executeJavaScript(
            `Array.from(document.links).some(a => a.href === ${JSON.stringify(nextUrl)})`,
          ));
        return { entries, hasNext };
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    return { entries: [], hasNext: false };
  } finally {
    clearTimeout(timer);
    if (!win.isDestroyed()) win.destroy();
  }
}

async function catalogControl(action, domain) {
  if (action === "scope") catalogWorker.setScope(domain);
  if (action === "check" || action === "retry") catalogWorker.request(action);
  if (action === "start" || action === "pause") catalogWorker.set(action === "start");
  if (action === "upgrade") {
    const file = store.getAdapters().some(p=>p.file==="hsck.ata") ? "hsck.ata" : "1wck.ata";
    const pkg = store.getAdapters().find((p) => p.file === file && p.origin === "user");
    if (!pkg || pkg.sites?.[0] !== "666.1wck.cc") throw new Error("请先启用 HSCK 站点包");
    const raw = JSON.parse(fs.readFileSync(path.join(USER_ADAPTER_DIR, file), "utf8"));
    const template = parseAtaPackage(domain);
    const merge = (rules, defaults) => [
      ...(rules || []),
      ...defaults.filter(
        (d) => ["authors", "tags"].includes(d.field) && !rules?.some((r) => r.field === d.field),
      ),
    ];
    raw.collect = merge(raw.collect, template.collect);
    for (const list of raw.list) {
      const base = template.list.find(
        (t) => new URL(t.url).pathname === new URL(list.url).pathname,
      );
      if (!base) continue;
      list.collect = merge(list.collect, base.collect);
      if (base.repeatedCreditSuffix) list.repeatedCreditSuffix = true;
    }
    loadAdapterPackage(JSON.stringify(raw, null, 2), file);
  }
  if (action === "switch") {
    if (catalogWorker.busy || catalogWorker.enabled)
      throw new Error("请先暂停同步，等待当前页面完成");
    const file = store.getAdapters().some(p=>p.file==="hsck.ata") ? "hsck.ata" : "1wck.ata";
    const pkg = store.getAdapters().find((p) => p.file === file && p.origin === "user");
    if (!pkg) throw new Error("请先启用 HSCK 站点包");
    const original = fs.readFileSync(path.join(USER_ADAPTER_DIR, file), "utf8");
    const next = mirrorPackage(JSON.parse(original), domain);
    const text = JSON.stringify(next, null, 2);
    parseAtaPackage(text);
    catalogWorker.busy = true;
    try {
      const matched = await verifyMirror(store,pkg,next,loadListEntries);
      if (
        !store.getAdapters().includes(pkg) ||
        fs.readFileSync(path.join(USER_ADAPTER_DIR, file), "utf8") !== original
      )
        throw new Error("站点包已变更，请重试");
      loadAdapterPackage(text, file);
      saveMirrorProgress(store,pkg,next,domain,matched.size);
      broadcastToRenderer(toClientMessage("catalogUpdated", {}));
    } finally {
      catalogWorker.busy = false;
    }
  }
  return catalogWorker.status();
}

// ── Window ───────────────────────────────────────────────────────────────────

function createWindow() {
  const bounds = store.getWindowBounds();
  mainWindow = new BrowserWindow({
    width: bounds ? bounds.width : 960,
    height: bounds ? bounds.height : 680,
    x: bounds ? bounds.x : undefined,
    y: bounds ? bounds.y : undefined,
    minWidth: 750,
    minHeight: 500,
    title: "Acuminata",
    icon: path.join(APP_ROOT, "build", "icon.png"),
    autoHideMenuBar: true,
    show: false,
    ...(process.platform === "win32"
      ? {
          titleBarStyle: "hidden",
          titleBarOverlay: { color: "#000000", symbolColor: "#767d88", height: 40 },
        }
      : {}),
    webPreferences: {
      preload: path.join(APP_ROOT, "out/preload/index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  // 外壳只该待在自己的页面里：不给它开新窗口，也不让它被导航走
  // （被注入的渲染层最省事的出口就是这两个）。
  const shellBase = process.env.ELECTRON_RENDERER_URL || "file://";
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(shellBase)) event.preventDefault();
  });

  // 外壳是应用自己的界面，不该被缩放。Chromium 按 host 记住页面缩放（Ctrl+滚轮、
  // 触控板捏合都会改），dev 下外壳的 host 是 localhost，于是整个界面会一直小下去，
  // 而且换端口也没用。站点页是另一个 WebContents，它的缩放不受影响。
  mainWindow.webContents.on("zoom-changed", () => {
    mainWindow.webContents.setZoomFactor(1);
  });
  mainWindow.webContents.on("did-finish-load", () => {
    mainWindow.webContents.setZoomFactor(1);
  });

  // CSP：只放行自己的脚本与样式、远程封面图与字体。开发时 Vite 的 HMR 要内联脚本与
  // websocket，交给 dev server 自己管，所以只在打包后加。
  if (!process.env.ELECTRON_RENDERER_URL) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          "Content-Security-Policy": [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
              "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; " +
              "connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
          ],
        },
      });
    });
  }

  // 开发时走 Vite 的 dev server，打包后走构建产物（out/renderer/index.html）。
  // 路径按构建输出算：__dirname = out/main。
  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(APP_ROOT, "out/renderer/index.html"));
  }

  // 启动时损坏的库要报给用户（不能只写控制台——打包后用户看不到），窗口加载完再发。
  mainWindow.webContents.once("did-finish-load", () => {
    if (store.recovered) {
      broadcastToRenderer(
        toClientMessage("databaseRecovered", {
          backupPath: store.recovered.backupPath,
        }),
      );
    }
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());

  mainWindow.on("close", () => {
    sitePage?.prepareToClose();
    if (ratingView) {
      mainWindow.contentView.removeChildView(ratingView);
      ratingView.webContents.close();
      ratingView = undefined;
    }
    store.saveWindowBounds(mainWindow.getBounds());
  });
  mainWindow.on("resize", () => {
    if (sitePage) {
      sitePage.layout();
      publishBrowserState();
    }
  });

  if (process.argv.includes("--dev")) {
    mainWindow.webContents.openDevTools();
  }
}

// ── Bootstrap ────────────────────────────────────────────────────────────────

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) app.quit();

app.whenReady().then(init);

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

module.exports = { app, closeStore };
