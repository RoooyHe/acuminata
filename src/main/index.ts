import { app, ipcMain, shell } from "electron";
import { randomUUID } from "crypto";
import path from "path";
import fs from "fs";
import { importProfileData } from "../database/profile-data.ts";
import { ROUTES } from "../shared/ipc-routes.ts";
import { RecordStore } from "../database/record-store";
import { createBrowser } from "./browser/index";
import { bookmarkFiles } from "./browser/bookmark-files.ts";
import { collectionFiles } from "./browser/collection-files.ts";
import { readingFile, readingArchiveFile } from "./browser/reading-file.ts";
import { toClientMessage } from "../shared/broadcast.ts";
import { createIPCDispatcher } from "./ipc/register.ts";
import { createExecuteTool } from "../modules/agent/tools/orchestrator.ts";
import { getTool } from "../modules/agent/tools/registry.ts";
import { createAIProviders } from "../modules/agent/providers.ts";
import { reflectPrompt } from "../modules/agent/analysis-pipeline.ts";
import { applyReflection } from "../modules/agent/reflect.ts";
import { registerMediaScheme } from "./media/proxy.ts";
import { initLogger, log } from "./logger.ts";
import { registerBrowserTools } from "./browser/tools.ts";
import { createPluginSandbox } from "./plugins/sandbox.js";
import { createPluginRuntime } from "./plugins/runtime.ts";
import { createClash } from "./network/clash.ts";
import { createMetadataController } from "../modules/metadata/controller.ts";
import { nodeHttpRequest } from "./network/http";
import { createPlaybackProxy } from "./network/playback-proxy";
import { createMainWindow, onBrowserKey as handleBrowserKey } from "./window/main-window";
import { createBrowserShell } from "./window/browser-shell";
import { privateWindows } from "./window/private-window.ts";
import { createDesktop } from "./window/desktop.ts";
import { launchLinks } from "./browser/external-links.ts";
import { createPasswords } from "./browser/passwords.ts";
import { createVideoExports } from "./media/exports";
import { createAdapterPackages } from "./adapters/packages";
import { createCatalogController } from "./catalog/controller";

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

let mainWindow: ReturnType<typeof createMainWindow>;
let browserShell: ReturnType<typeof createBrowserShell>;
let sitePage: ReturnType<typeof createBrowser>;
let store: RecordStore;
const stores = new Map<string, RecordStore>();
let pluginSandbox: ReturnType<typeof createPluginSandbox>;
let videoExports: ReturnType<typeof createVideoExports>;
let activation = 0;
const pendingLinks: string[] = [];
function openExternalLinks() {
  if (!browserShell || mainWindow.isDestroyed()) return;
  let opened = false;
  while (pendingLinks.length) {
    const url = pendingLinks.shift()!;
    const state = sitePage.getState();
    if (opened || state.tabs.length > 1 || state.tabs[0]?.url || state.tabs[0]?.isLoading)
      sitePage.newTab();
    browserShell.ipc.openSitePage(url);
    opened = true;
  }
}
function scopedPath(root: string, id: string) {
  if (id === "default") return root;
  if (!/^[a-z0-9_-]{1,80}$/i.test(id)) throw new Error("无效的用户标识");
  return path.join(root + ".profiles", id);
}
let catalogController: ReturnType<typeof createCatalogController>;
let metadataController: ReturnType<typeof createMetadataController>;
/** Clash 内核（mihomo）的薄壳；起停、测速、切节点都经它。 */
let clash: ReturnType<typeof createClash>;
/** 当前 Profile（决定站点页用哪个 session）。 */
let activeProfile = { id: "default", partition: "persist:acuminata" };

/** 关掉库连接：退出时调，测试也用它放掉文件锁。 */
let storeClosed = false;
function closeStore() {
  if (storeClosed) return;
  storeClosed = true;
  try {
    metadataController?.stop();
    catalogController?.stop();
    pluginSandbox?.dispose();
    for (const data of stores.values()) data.close();
  } catch (e) {
    log.warn("db:close-failed", { error: e.message });
  }
}

async function openProfile(id: string) {
  const existing = stores.get(id);
  if (existing) return existing;
  const file = id === "default" ? DB_PATH : path.join(scopedPath(DB_PATH, id), "tracker.db");
  const adapters = scopedPath(USER_ADAPTER_DIR, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(adapters, { recursive: true });
  const data = new RecordStore(
    file,
    (type, payload) => {
      if (data !== store && type !== "profilesUpdated") return;
      broadcastToRenderer(toClientMessage(type, payload));
      if (["catalogUpdated", "recordAdded", "recordUpdated", "recordsCleared"].includes(type)) {
        sitePage?.repaintLinkStatuses();
        if (type !== "recordAdded") browserShell?.publishBrowserState();
      }
    },
    {
      adapterDirs: [ADAPTER_DIR, adapters],
      localesDir: path.join(APP_ROOT, "locales"),
      migrationsDir: path.join(APP_ROOT, "drizzle"),
    },
  );
  await data.init();
  try {
    if (id !== "default") importProfileData(stores.get("default")!, data, id);
    if (data.recovered) log.warn("db:recovered", { backupPath: data.recovered.backupPath });
    data.onWriteError((e) => {
      log.error("db:write-failed", { error: e.message });
      broadcastToRenderer(toClientMessage("databaseSaveFailed", { error: e.message }));
    });
    stores.set(id, data);
    return data;
  } catch (error) {
    data.close();
    throw error;
  }
}

async function init() {
  initLogger(path.join(app.getPath("userData"), "logs"));
  log.info("app:start", { version: app.getVersion(), platform: process.platform });
  const registry = await openProfile("default");
  const previous = registry.readBrowserData("default", "activeProfile", "default");
  activeProfile =
    registry.getProfile(registry.readBrowserData("default", "selectedProfile", previous)) ||
    activeProfile;
  registry.writeBrowserData("default", "selectedProfile", activeProfile.id);
  registry.writeBrowserData("default", "activeProfile", "default");
  store = await openProfile(activeProfile.id);

  // 写立刻落盘（better-sqlite3），没有防抖保存这回事；退出时把连接关掉。
  // app.exit() 不走 will-quit，所以再挂一个 process 的 exit（测试就是这么退的）。
  app.on("will-quit", closeStore);
  process.on("exit", closeStore);
  // 内核是我们起的子进程：应用退出时一并关掉，不留孤儿。
  app.on("will-quit", () => clash && clash.stop());
  process.on("exit", () => clash && clash.stop());

  const privateBrowsing = privateWindows(APP_ROOT, () => clash.proxyUrl);
  const desktop = createDesktop(() => broadcastToRenderer(toClientMessage("desktopUpdated", {})));
  mainWindow = createMainWindow({
    APP_ROOT,
    store: registry,
    broadcastToRenderer,
    async onClose() {
      if (!(await privateBrowsing.close())) return false;
      if (sitePage && !(await sitePage.prepareToClose())) return false;
      browserShell?.dispose();
      return true;
    },
    onResize() {
      sitePage?.layout();
      browserShell?.publishBrowserState();
    },
  });
  const onBrowserKey = (event, input) =>
    handleBrowserKey(mainWindow, event, input, sitePage?.preferences);

  clash = createClash({ dir: CLASH_DIR });

  const proxy = createPlaybackProxy(
    clash,
    () => {
      sitePage.applyProxy();
      privateBrowsing.applyProxy();
    },
    broadcastToRenderer,
  );
  // 站点页：Acuminata 自己承载的站点页面（ADR-0011）。它把页面打开、把看到的字段交出来；
  // 算不算一次访问由下面这条写入路径判（判定只做一次，ADR-0002）。
  mainWindow.webContents.on("before-input-event", onBrowserKey);
  let translator: ReturnType<typeof createAIProviders>["translator"];
  sitePage = createBrowser({
    getTranslationConfig: () => translator(),
    hostWindow: mainWindow,
    onBrowserKey,
    getAdapters: () => store.getAdapters(),
    getWatchlist: () => store.getWatchlist(),
    onVisit: recordIncomingVisit,
    findRestoredVisit: (url, rule, domain) => store.findRestoredVisit(url, rule, domain),
    getVisitStatus: (siteKey, paths) => store.getVisitStatusByPaths(siteKey, paths),
    onAdapterWarning: (file, message) => {
      store.reportAdapterWarning(file, message);
      broadcastToRenderer(
        toClientMessage("adapterHealthUpdated", { health: store.getHealthSnapshot() }),
      );
    },
    onStateChange: () => browserShell?.publishBrowserState(),
    onPermissionsChanged: () => broadcastToRenderer(toClientMessage("sitePermissionsUpdated", {})),
    readBrowserData: (profileId, key, fallback) => store.readBrowserData(profileId, key, fallback),
    writeBrowserData: (profileId, key, value) => {
      store.writeBrowserData(profileId, key, value);
      if (key === "tabCollections")
        broadcastToRenderer(toClientMessage("tabCollectionsUpdated", {}));
      if (key === "history" || key === "playback") {
        const type = key === "history" ? "browserHistoryUpdated" : "playbackUpdated";
        broadcastToRenderer(toClientMessage(type, {}));
      }
    },
    getMode: () => browserShell?.getMode() ?? "browser",
    getProfile: () => activeProfile,
    getProxyUrl: () => clash.proxyUrl,
    onPlaylist: proxy.scheduleAutoPick,
    onVideoDownload: (request) =>
      request.profileId === activeProfile.id && videoExports.downloadPlayerVideo(request),
    onDownloadStart: (entry) => {
      const owner = stores.get(entry.profileId)!;
      return { owner, id: owner.startDownload(entry).id };
    },
    onDownloadProgress: (job, received) =>
      !storeClosed && job.owner.downloadProgress(job.id, received),
    onDownloadDone: (job, state, patch) =>
      !storeClosed && job.owner.finishDownload(job.id, state, patch),
  });
  let switching = false;
  function bindProfile(store: RecordStore, profile: typeof activeProfile) {
    const epoch = ++activation;
    const live = () => !storeClosed && epoch === activation;
    const notify = (data) => {
      if (live()) broadcastToRenderer(data);
    };
    const aiProviders = createAIProviders(() => store.getAIConfig(), nodeHttpRequest);
    translator = aiProviders.translator;
    const adapterDirectory = scopedPath(USER_ADAPTER_DIR, profile.id);
    const scopedBrowser = new Proxy(sitePage, {
      get(target, field) {
        if (!live()) throw new Error("用户已切换");
        return Reflect.get(target, field);
      },
    });
    browserShell = createBrowserShell({ APP_ROOT, store, mainWindow, sitePage });
    videoExports = createVideoExports({
      mainWindow,
      store,
      LOCAL_COPY_ROOT: scopedPath(LOCAL_COPY_ROOT, profile.id),
      isClosed: () => !live(),
      getProfile: () => profile,
      sitePage: scopedBrowser,
      setBrowserMode: browserShell.setBrowserMode,
    });
    // 能力网关：Agent 与插件调用内核能力的唯一入口（ADR-0019）。默认没有任何授权。
    const gateway = store.createGateway({ now: () => Date.now(), uuid: () => randomUUID() });

    // Agent tooling
    const executeTool = createExecuteTool({
      writeStore: store.getAgentWriteStore(),
      watchlist: store.getWatchlist(),
      triggerReflectionOnDelete: (rows) => triggerReflectionOnDelete(rows, store, aiProviders),
      getTool,
      readStore: store.getAgentReadStore(),
    });

    const packages = createAdapterPackages({
      USER_ADAPTER_DIR: adapterDirectory,
      store,
      onChange: () => {
        if (!live()) return;
        pluginRuntime.sync(store.getAdapters());
        sitePage.refresh();
        broadcastToRenderer(toClientMessage("adapterPackagesUpdated", {}));
      },
    });
    catalogController = createCatalogController({
      partition: profile.partition,
      store,
      USER_ADAPTER_DIR: adapterDirectory,
      loadAdapterPackage: packages.loadAdapterPackage,
      broadcastToRenderer: notify,
    });
    metadataController = createMetadataController(store, aiProviders);
    metadataController.schedule();
    // 内核能力注册成网关工具（sitePage 建好之后才有浏览器可操作）。
    registerBrowserTools(gateway, { sitePage: scopedBrowser, store });

    // 脚本包（.ata version 2）：包里的工具注册成网关能力，脚本跑在沙箱里（ADR-0023）。
    pluginSandbox = createPluginSandbox({ gateway });
    const pluginRuntime = createPluginRuntime(gateway, pluginSandbox);
    pluginRuntime.sync(store.getAdapters());

    // IPC
    createIPCDispatcher(ipcMain, store, {
      providers: aiProviders,
      executeTool,
      gateway,
      ...browserShell.ipc,
      desktop,
      bookmarkFiles: bookmarkFiles(mainWindow, store, () => live() && !switching),
      readingFile: readingFile(mainWindow, store, () => live() && !switching),
      readingArchiveFile: readingArchiveFile(mainWindow, store, () => live() && !switching),
      collectionFiles: collectionFiles(mainWindow, sitePage, () => live() && !switching),
      passwords: createPasswords(
        store,
        profile.id,
        mainWindow,
        () => (live() ? sitePage.webContents : undefined),
        () => notify(toClientMessage("passwordsUpdated", {})),
      ),
      registry,
      profileId: profile.id,
      openPrivateWindow: privateBrowsing.open,
      // 标签页在各 Profile 的 Session 中独立恢复。
      switchProfile,
      // 在文件管理器里显示下载的文件。
      revealPath: (target) => {
        if (!fs.existsSync(target)) return false;
        shell.showItemInFolder(target);
        return true;
      },
      saveWorkLocalCopy: videoExports.saveWorkLocalCopy,
      ...packages,
      backupDir: scopedPath(path.join(app.getPath("userData"), "backups"), profile.id),
      // IPC 的 works:health 要的是适配器行本身；访问广播里带走整份快照。
      getAdapterHealth: () => store.getHealthSnapshot().adapters,
      fetchCandidates: catalogController.fetchCandidates,
      catalogControl: catalogController.catalogControl,
      metadataControl: metadataController.control,
      // agent 执行进度不是 store 的状态变更，走传输层自己的广播，不问 store 要事件。
      // ponytail: executor 交来整条事件对象，这里按封装前的线上形状（整条对象当 type）
      // 转发，保持无行为变化。代价是 agent_status 在渲染端一直不可见
      // （src/renderer/main.tsx 按 data.type === "agent_status" 判断）；修这个形状是行为变更，另开。
      broadcastAgentEvent: (event) => notify({ type: event }),
      clash: proxy.clash,
    });
  }
  async function switchProfile(profile: typeof activeProfile) {
    if (activeProfile.id === profile.id) return;
    if (switching) throw new Error("正在切换用户");
    switching = true;
    try {
      const next = await openProfile(profile.id);
      if (!registry.getProfile(profile.id)) throw new Error("用户已删除");
      await sitePage.switchProfile(() => {
        metadataController.stop();
        catalogController.stop();
        pluginSandbox.dispose();
        browserShell.dispose();
        for (const route of ROUTES) if (route.invoke) ipcMain.removeHandler(route.channel);
        activeProfile = profile;
        store = next;
        bindProfile(next, profile);
        registry.writeBrowserData("default", "selectedProfile", profile.id);
        if (next.recovered)
          broadcastToRenderer(toClientMessage("databaseRecovered", next.recovered));
      });
      browserShell.publishBrowserState();
    } finally {
      switching = false;
    }
  }
  bindProfile(store, activeProfile);
  openExternalLinks();
  void desktop.start().catch(() => log.warn("updates:unavailable", {}));
  browserShell.publishBrowserState();
  // 上次加载过机场配置就接着跑；内核不在或配置坏了只记日志，界面里再让用户处理。
  await clash.startIfConfigured().catch((e) => {
    log.warn("clash:auto-start-failed", { error: e.message });
  });
  sitePage.applyProxy();
}

function broadcastToRenderer(data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("data-update", data);
  }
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

// ── Reflection ───────────────────────────────────────────────────────────────

async function triggerReflectionOnDelete(
  deletedRecords,
  store: RecordStore,
  aiProviders: ReturnType<typeof createAIProviders>,
) {
  try {
    const prompt = store.buildDeleteReflectionPrompt(deletedRecords);
    const reflection = await reflectPrompt(aiProviders, prompt);
    applyReflection(store.upsertMemory.bind(store), reflection, null);
  } catch (e) {
    console.error("Reflection on delete error:", e);
  }
}

// ── Bootstrap ────────────────────────────────────────────────────────────────

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) app.quit();

if (gotTheLock) {
  pendingLinks.push(...launchLinks(process.argv.slice(1)));
  app.whenReady().then(init);
}

app.on("second-instance", (_, argv) => {
  pendingLinks.push(...launchLinks(argv.slice(1)));
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
    openExternalLinks();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

export { app, closeStore };
