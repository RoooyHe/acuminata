const { WebContentsView, Menu, session, dialog, app } = require("electron");
const { randomUUID } = require("crypto");
const fs = require("fs");
const path = require("path");
const { collectPage, detectBySignature } = require("./shared/page-collect");
const { matchBySites } = require("./agent/adapter.ts");
const { workPath, resolveGroup, preferredMirrorUrl } = require("./agent/cluster.ts");
const { capabilityOptions, mergePackages } = require("./agent/capabilities.ts");
const { collectLinkPaths, paintLinkStatus } = require("./shared/page-link-status");
const { detectNativePlayer, takeoverNativePlayer } = require("./shared/native-player");
const { hidePageAds } = require("./shared/page-ads");
const { extractDomain, matchSite } = require("./shared/site-match");
const { createMediaProxy, proxyUrl, SCOPE_APP } = require("./media-proxy.ts");

const PARTITION = "persist:acuminata";
// 标签栏 40 + 工具栏 48 + 书签栏 28。
const BROWSER_CHROME_HEIGHT = 116;

/**
 * 站点页的预加载脚本（ADR-0014）：播放门的倒计时加速 + 门解锁后替用户点开。
 *
 * 路径按应用根目录拼，不按 __dirname：electron-vite 打包后 __dirname 是 out/main，
 * 按它拼会指到一个不存在的文件，预加载静默不生效（播放门就没人过了）。
 * 找不到就不挂预加载——站点页照常开，只是不替用户过门。
 */
function sitePreloadPath() {
  const root =
    process.env.ACUMINATA_APP_ROOT ||
    (app && typeof app.getAppPath === "function" ? app.getAppPath() : __dirname);
  const file = path.join(root, "site-preload.js");
  return fs.existsSync(file) ? file : "";
}

function normalizeAddress(input) {
  if (typeof input !== "string" || !input.trim()) throw new Error("Enter a URL");
  let address = input.trim();
  if (!/^[a-z][a-z\d+.-]*:\/\//i.test(address)) {
    const bareHostWithPort = /^[^/:?#]+:\d+(?:[/?#]|$)/.test(address);
    if (/^[a-z][a-z\d+.-]*:/i.test(address) && !bareHostWithPort) {
      throw new Error("Only HTTP or HTTPS addresses are supported");
    }
    address = `https://${address}`;
  }
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new Error("Invalid URL");
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new Error("Only HTTP or HTTPS addresses are supported");
  }
  return url.href;
}

/** 在页面里跑：取正文文本并截断。给「读页面内容」能力用（Agent 只能经网关拿到它）。 */
function readPageText(maxChars) {
  const text = (document.body && document.body.innerText) || "";
  return text.replace(/\n{3,}/g, "\n\n").slice(0, maxChars);
}

/**
 * 在页面里跑：当前页看得见的可交互元素（DOM 节点）。读清单与点击共用这一份，
 * 下标因此对得上。看不见的、和纯文字节点都不算。
 */
function interactiveElements() {
  const selector =
    "a[href], button, input, select, textarea, [role=button], [role=link], [onclick]";
  const out = [];
  for (const el of document.querySelectorAll(selector)) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const text = (el.innerText || el.value || el.getAttribute("aria-label") || "").trim();
    if (!text && el.tagName !== "INPUT") continue;
    out.push(el);
  }
  return out;
}

/** 在页面里跑：一个元素的可读描述。只给标签、类型、文字、地址；不给坐标、不给完整 DOM。 */
function describeElement(el, index) {
  return {
    index,
    tag: el.tagName.toLowerCase(),
    type: el.getAttribute("type") || "",
    text: (el.innerText || el.value || el.getAttribute("aria-label") || "").trim().slice(0, 80),
    href: el.getAttribute("href") || "",
  };
}

/** 在页面里跑：列出可交互元素，最多 maxCount 个。 */
function readPageElements(maxCount) {
  return interactiveElements()
    .slice(0, maxCount)
    .map((el, index) => describeElement(el, index));
}

/**
 * 在页面里跑：按下标点击。清单是**此刻**重新取的，所以页面变了以后下标可能指向别的元素——
 * 返回点中的那个元素的描述，让调用方看得出点的是不是它想点的。
 */
function clickPageElement(index) {
  const list = interactiveElements();
  const el = list[index];
  if (!el) return { clicked: null, count: list.length };
  const clicked = describeElement(el, index);
  el.click();
  return { clicked, count: list.length };
}

/**
 * 在页面里跑：往下标那个元素里输入。走原生 setter 再派发 input / change，
 * 否则 React、Vue 这类受控输入框收不到变化。不提交表单（回车是另一件事）。
 * 密码框不输入。
 */
function typeIntoElement(index, text) {
  const list = interactiveElements();
  const el = list[index];
  if (!el) return { typed: null, count: list.length };
  if (el.tagName === "INPUT" && el.type === "password") {
    return { typed: null, refused: "password", count: list.length };
  }
  const proto = {
    INPUT: HTMLInputElement.prototype,
    TEXTAREA: HTMLTextAreaElement.prototype,
    SELECT: HTMLSelectElement.prototype,
  }[el.tagName];
  if (!proto) return { typed: null, refused: "not-editable", count: list.length };
  const described = describeElement(el, index);
  el.focus();
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { typed: described, value: String(el.value).slice(0, 80), count: list.length };
}

/** 页面侧那几个函数一起注入（它们互相按名字调用），后面跟一句要执行的。 */
const PAGE_INTERACTION = [
  interactiveElements,
  describeElement,
  readPageElements,
  clickPageElement,
  typeIntoElement,
]
  .map((fn) => fn.toString())
  .join("\n");
const inPageInteraction = (body) => `(() => { ${PAGE_INTERACTION}\n return ${body}; })()`;

/** 一个页面里的所有 frame（主 frame 在最前）。站点的播放器常在 iframe 里。 */
function frameTree(frame, out = []) {
  out.push(frame);
  for (const child of frame.frames || []) frameTree(child, out);
  return out;
}

function isWebAddress(url) {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * @param {Object} deps
 * @param {Electron.BrowserWindow} deps.hostWindow 唯一的可见应用窗口
 * @param {() => Array<Object>} deps.getAdapters 桌面端加载的适配器
 * @param {() => Array<Object>} deps.getWatchlist 登记站点
 * @param {(incoming:Object) => Object} deps.onVisit 一条访问的来料；交给写入路径
 * @param {(siteKey:string, paths:Array<string>) => Object} [deps.getVisitStatus]
 *        一批路径的访问状态（链接状态能力用）
 * @param {(file:string, message:string) => void} [deps.onAdapterWarning] 播放规则失效告警
 * @param {() => void} [deps.onStateChange] 地址、标签、载入状态或错误变化
 * @param {() => "browser"|"settings"} [deps.getMode] 主窗口当前的显示模式
 */
function createBrowser({
  hostWindow,
  getAdapters,
  getWatchlist,
  onVisit,
  getVisitStatus = () => ({}),
  onAdapterWarning = () => {},
  onStateChange = () => {},
  getMode = () => "browser",
  onBrowserKey = () => {},
  // 下载：内核只管把「开始 / 进度 / 结束」交出去，落库与界面是 store 的事。
  onVideoDownload = null,
  onDownloadStart = () => null,
  onDownloadProgress = () => {},
  onDownloadDone = () => {},
  // 当前 Profile（决定用哪个 partition 建标签页）。
  getProfile = () => ({ id: "default", partition: PARTITION }),
  // Clash 内核的 mixed 端口（没起内核就是 null）；开始播放时调一次 onPlaylist。
  getProxyUrl = () => null,
  onPlaylist = () => {},
  readBrowserData = (_profileId, _key, fallback) => fallback,
  writeBrowserData = () => {},
}) {
  // Session 按 Profile 的 partition 懒建：Cookie、存储、登录态因此互不相通。
  const sessions = new Map();
  const profileId = () => (getProfile() || {}).id || "default";
  const read = (key, fallback, id = profileId()) => readBrowserData(id, key, fallback);
  const write = (key, value, id = profileId()) => writeBrowserData(id, key, value);

  function rememberPage(tab) {
    const url = tab.contents.getURL();
    if (!isWebAddress(url) || !tabs.has(tab.id) || tab.loadError) return;
    const entries = read("history", []);
    const previous = entries.find((entry) => entry.url === url);
    const timestamp = Date.now();
    const visits = (previous?.visits || 0) + (tab.historyUrl === url && previous ? 0 : 1);
    tab.historyUrl = url;
    write(
      "history",
      [
        { url, title: titleFor(tab), timestamp, visits },
        ...entries.filter((entry) => entry.url !== url),
      ].slice(0, 2000),
    );
  }

  function rememberTabs() {
    const live = Array.from(tabs.values()).filter(isLive);
    const snapshot = {
      urls: live
        .map((tab) => tab.requestedUrl || tab.contents.getURL())
        .map((url) => (isWebAddress(url) ? url : "")),
      active: live.findIndex((tab) => tab.id === activeTabId),
    };
    if (JSON.stringify(snapshot) !== JSON.stringify(read("tabs", null))) write("tabs", snapshot);
  }

  function restoreTabs() {
    const snapshot = read("tabs", { urls: [], active: 0 });
    const restored = (snapshot.urls.length ? snapshot.urls : [""]).map((url) => {
      const tab = createTab();
      if (isWebAddress(url)) openInTab(tab, url);
      return tab;
    });
    activeTabId = (restored[snapshot.active] || restored[0]).id;
  }
  function sessionFor(partition) {
    const key = partition || PARTITION;
    if (sessions.has(key)) return sessions.get(key);
    const s = session.fromPartition(key);
    // 授权仅对当前 Profile 中的 HTTPS 顶层站点生效。
    const grants = new Set();
    const permissionKey = (contents, permission, origin, mainFrame) => {
      if (!contents || contents.isDestroyed() || !mainFrame) return null;
      if (!["media", "geolocation", "notifications"].includes(permission)) return null;
      try {
        const requesting = new URL(origin);
        if (
          requesting.protocol !== "https:" ||
          requesting.origin !== new URL(contents.getURL()).origin
        )
          return null;
        return JSON.stringify([requesting.origin, permission]);
      } catch {
        return null;
      }
    };
    s.setPermissionCheckHandler(
      (contents, permission, origin, details) =>
        (permission === "fullscreen" && activeTab()?.contents === contents) ||
        grants.has(permissionKey(contents, permission, origin, details.isMainFrame)),
    );
    s.setPermissionRequestHandler((contents, permission, callback, details) => {
      if (permission === "fullscreen") return callback(activeTab()?.contents === contents);
      const key = permissionKey(contents, permission, details.requestingUrl, details.isMainFrame);
      if (!key || activeTab()?.contents !== contents) return callback(false);
      if (grants.has(key)) return callback(true);
      dialog
        .showMessageBox(hostWindow, {
          type: "question",
          message: `${new URL(details.requestingUrl).origin} 请求使用${{ media: "摄像头或麦克风", geolocation: "位置", notifications: "通知" }[permission]}`,
          buttons: ["拒绝", "允许"],
          defaultId: 0,
          cancelId: 0,
        })
        .then(
          ({ response }) => {
            const allowed =
              response === 1 &&
              activeTab()?.contents === contents &&
              key ===
                permissionKey(contents, permission, details.requestingUrl, details.isMainFrame);
            if (allowed) grants.add(key);
            callback(allowed);
          },
          () => callback(false),
        );
    });
    // 下载：由系统保存对话框决定路径；这里只把生命周期报给 store。
    s.on("will-download", (event, item, contents) => {
      const tab = tabs.get(contents?.id);
      // Only intercept a source issued to this tab's own player. Do not decode
      // arbitrary download URLs supplied by a page into new network requests.
      const media = tab?.exportMedia;
      if (onVideoDownload && media && item.getURL() === media.proxy && isLive(tab) &&
          tab.contents.getURL() === media.pageUrl && tab.contents.session === s) {
        event.preventDefault();
        const proxy = proxyFor(key);
        void onVideoDownload({
          title: tab.contents.getTitle(),
          pageUrl: media.pageUrl,
          sourceUrl: media.sourceUrl,
          profileId: profileId(),
          fetch: (url) => proxy.fetchMedia(url, media.pageUrl),
        });
        return;
      }
      const id = onDownloadStart({
        url: item.getURL(),
        filename: item.getFilename(),
        savePath: item.getSavePath(),
        totalBytes: item.getTotalBytes(),
        profileId: (getProfile() || {}).id || "default",
      });
      item.on("updated", () => {
        if (id) onDownloadProgress(id, item.getReceivedBytes());
      });
      item.once("done", (_doneEvent, state) => {
        if (!id) return;
        onDownloadDone(
          id,
          state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "failed",
          { savePath: item.getSavePath(), receivedBytes: item.getReceivedBytes() },
        );
      });
    });
    sessions.set(key, s);
    return s;
  }
  let switchingProfile = false;
  let shuttingDown = false;
  const tabs = new Map();
  const mediaTabs = new Map();
  let activeTabId = 0;

  function isLive(tab) {
    return tabs.get(tab.id) === tab && !tab.contents.isDestroyed();
  }

  function activeTab() {
    const tab = tabs.get(activeTabId);
    return tab && !tab.contents.isDestroyed() ? tab : null;
  }

  const mediaProxies = new Map();
  const currentPartition = () => (getProfile() || {}).partition || PARTITION;
  function proxyFor(partition) {
    const key = partition || PARTITION;
    if (mediaProxies.has(key)) return mediaProxies.get(key);
    const proxy = createMediaProxy({
      session: sessionFor(key),
      getMediaKey(webContentsId) {
        const tab = tabs.get(webContentsId);
        if (!tab || !isLive(tab)) return "";
        const pkg = matchBySites(tab.requestedUrl || tab.contents.getURL(), getAdapters());
        const declared =
          pkg?.format === "ata" &&
          (capabilityOptions(pkg, "playerTakeover") || capabilityOptions(pkg, "adFilter"));
        const enhanced = tab.capabilityIds.some(
          (id) => id === "playerTakeover" || id === "adFilter",
        );
        return declared || enhanced ? tab.mediaKey : null;
      },
      getReferer(mediaKey) {
        const tab = mediaTabs.get(mediaKey);
        if (!tab || !isLive(tab)) return null;
        return tab.contents.getURL();
      },
      getProxyUrl,
      onPlaylist,
    });
    mediaProxies.set(key, proxy);
    return proxy;
  }
  // 代理的 webRequest 拦截要在页面开始加载**之前**登记，所以当前 Profile 的代理立刻建好。
  proxyFor(currentPartition());

  /** 站点页的流量跟着 Clash 内核走：内核起停、换 Profile 之后都要重新贴一次。 */
  function applyProxy() {
    const proxyUrl = getProxyUrl();
    sessionFor(currentPartition()).setProxy(
      proxyUrl ? { mode: "fixed_servers", proxyRules: proxyUrl } : { mode: "direct" },
    );
  }
  applyProxy();

  function cancelMediaDetection(tab, error) {
    const pending = tab.pendingMedia;
    if (!pending) return;
    tab.pendingMedia = null;
    clearTimeout(pending.timer);
    pending.reject(error);
  }

  function finishMediaDetection(tab, media) {
    const pending = tab.pendingMedia;
    if (!pending || !isLive(tab)) return;
    tab.pendingMedia = null;
    clearTimeout(pending.timer);
    pending.resolve({
      src: media.mediaUrl || media.src,
      title: tab.contents.getTitle(),
      pageUrl: tab.contents.getURL(),
    });
  }

  function layout() {
    if (!hostWindow || hostWindow.isDestroyed()) return;
    const { width, height } = hostWindow.getContentBounds();
    for (const tab of tabs.values()) {
      tab.view.setBounds({
        x: 0,
        y: BROWSER_CHROME_HEIGHT,
        width,
        height: Math.max(0, height - BROWSER_CHROME_HEIGHT),
      });
      tab.view.setVisible(
        getMode() === "browser" && tab.id === activeTabId && !!tab.contents.getURL(),
      );
    }
  }

  function notifyStateChange() {
    layout();
    if (!shuttingDown && !switchingProfile && !hostWindow.isDestroyed()) rememberTabs();
    onStateChange();
  }

  /**
   * 只发状态，不重排视图。
   *
   * 采集完要知道「这一页认下了哪些能力、访问记在哪条记录」，但那不需要改视图的
   * 几何——重排会让合成器重建帧，落在旧帧上的输入事件会被丢掉（合成帧是新的，
   * 输入路由还拿着旧的）。
   */
  function publishState() {
    onStateChange();
  }

  function titleFor(tab) {
    const url = tab.contents.getURL();
    if (!url) return "New tab";
    const title = tab.contents.getTitle();
    if (title) return title;
    try {
      return new URL(url).hostname || "New tab";
    } catch {
      return "New tab";
    }
  }

  function getState() {
    return {
      activeTabId,
      profileId: profileId(),
      tabs: Array.from(tabs.values(), (tab) => {
        const available = !tab.contents.isDestroyed();
        return {
          id: tab.id,
          title: available ? titleFor(tab) : "New tab",
          url: available ? tab.contents.getURL() : "",
          isLoading: available ? tab.contents.isLoading() : false,
          canGoBack: available ? tab.contents.navigationHistory.canGoBack() : false,
          canGoForward: available ? tab.contents.navigationHistory.canGoForward() : false,
          error: tab.loadError,
          // 这一页认下的包调用了哪些能力（评分等）；工具栏据此给不给评分控件。
          capabilities: tab.capabilityIds || [],
          packageName: tab.packageName || "",
          playbackState: tab.playbackState || "",
          recordId: tab.lastRecordId || null,
          rating: tab.rating || 0,
          // 打完分做什么：stay / close / back（包的评分能力配的）。
          ratingAfter: (tab.ratingOptions && tab.ratingOptions.afterRate) || "stay",
        };
      }),
    };
  }

  function openInTab(tab, address) {
    const url = normalizeAddress(address);
    if (!isLive(tab)) throw new Error("标签页不存在");
    cancelMediaDetection(tab, new Error("媒体检测已取消：导航已被替换"));
    tab.takeoverGeneration++;
    tab.requestedUrl = url;
    hostWindow.focus();
    const loading = tab.contents.loadURL(url);
    if (loading && loading.catch) loading.catch(() => {});
    layout();
    return true;
  }

  async function capture(tab) {
    const generation = ++tab.captureGeneration;
    if (tab.pendingMedia || !isLive(tab)) return null;
    const url = tab.contents.getURL();
    const site = matchSite(url, getWatchlist());
    if (!site) return null;

    const title = tab.contents.getTitle();
    let page = null;
    try {
      const expr = `(${collectPage.toString()})(${JSON.stringify(getAdapters() || [])})`;
      page = await tab.contents.executeJavaScript(expr, true);
    } catch (e) {
      page = null;
    }
    if (!isLive(tab) || generation !== tab.captureGeneration || tab.contents.getURL() !== url)
      return null;

    const result = onVisit({
      url,
      title,
      domain: extractDomain(url) || site.domain,
      matchedRule: site.domain,
      tabId: tab.id,
      timestamp: Date.now(),
      favIconUrl: "",
      description: (page && page.description) || "",
      ogImage: (page && page.ogImage) || "",
      pageSignature: (page && page.pageSignature) || [],
      pageFields: (page && page.pageFields) || {},
    });
    const record = result?.record || result?.existingRecord || null;
    tab.workId = record?.workId || null;
    if (record) {
      // 记下这条访问：评分浮层靠它找到要写的那条记录。
      // 60 秒内的重报沿用现有记录，刷新页面后评分仍指向同一次访问。
      tab.lastRecordId = record.id;
      tab.rating = record.rating || 0;
    }
    // 这一页认下的包调用了哪些能力（评分等）：应用据此决定是否显示评分浮层。
    const packages = packagesFor(tab, page && page.pageSignature);
    tab.capabilityIds = packages.merged.capabilities.map((c) => c.id);
    return record;
  }

  /**
   * 这一页认下的包：平台签名认下的（平台适配器）+ 域名认下的（.ata 站点包）。
   *
   * **能力只由 `.ata` 包授予。** 平台适配器（`.json`）按签名认平台，签名哪个站点都可能有，
   * 所以它只管解析（detect / collect / parse / list），不调用能力；
   * 哪个站点能调哪条能力，由绑到域名上的 `.ata` 包写明。
   */
  function packagesFor(tab, signature) {
    const adapters = getAdapters() || [];
    const bySignature = detectBySignature(signature || [], adapters);
    const byDomain = matchBySites(tab.contents.getURL(), adapters);
    const grants = (pkg) => (pkg && pkg.format === "ata" ? pkg : null);
    const merged = mergePackages(grants(bySignature), grants(byDomain));
    tab.packageName = (grants(byDomain) || grants(bySignature))?.name || "";
    // 评分能力的选项（打完分做什么）：评分浮层照它行事。
    tab.ratingOptions = capabilityOptions(merged, "rating");
    tab.capabilityIds = merged.capabilities.map((c) => c.id);
    return { bySignature, byDomain, merged };
  }

  async function matchedPackages(tab) {
    const url = tab.contents.getURL();
    let signature = [];
    try {
      const expr = `(${collectPage.toString()})([])`;
      const page = await tab.contents.executeJavaScript(expr, true);
      signature = (page && page.pageSignature) || [];
    } catch (e) {
      signature = [];
    }
    if (!isLive(tab) || tab.contents.getURL() !== url) return { merged: mergePackages() };
    return packagesFor(tab, signature);
  }

  /** 按包调用的「广告过滤」能力把站点页里的广告藏起来（页面 DOM 一就绪就做，别让广告先亮出来）。 */
  async function hideAds(tab) {
    if (!isLive(tab)) return;
    const { merged } = await matchedPackages(tab);
    const rules = capabilityOptions(merged, "adFilter");
    if (!rules) {
      await tab.contents.executeJavaScript("if (typeof window.acuminataAdCleanup === 'function') window.acuminataAdCleanup()").catch(()=>{});
      return;
    }
    const expr = `(${hidePageAds.toString()})(${JSON.stringify(rules)})`;
    try {
      const result = await tab.contents.executeJavaScript(expr, true);
      if (result && result.hidden) {
        console.log(`[Browser] hid ${result.hidden} ad links`);
      }
    } catch (e) {
      // 页面正在导航就等下一次。
    }
  }

  /**
   * 「链接状态」能力：在页面里的链接上标出已看/未看与评分。
   *
   * 「看没看过」由桌面端按**同组同路径**回答（写入路径那把钥匙：镜像算同一个来源），
   * 页面里没有我们的数据——它只负责列链接与画徽标。
   */
  function repaintLinkStatuses() {
    for (const tab of tabs.values()) {
      if (tab.capabilityIds.includes("linkStatus")) {
        void paintLinkStatuses(tab).catch((error) =>
          console.error("[Browser] link status failed:", error),
        );
      }
    }
  }

  async function paintLinkStatuses(tab) {
    if (!isLive(tab)) return;
    const { merged } = await matchedPackages(tab);
    const options = capabilityOptions(merged, "linkStatus");
    if (!options) return;
    const url = tab.contents.getURL();
    const watchlist = getWatchlist();
    // 只标登记过的站点：没登记的站我们根本没有访问记录（CONTEXT.md「站点」）。
    const site = matchSite(url, watchlist);
    if (!site) return;
    const {key:siteKey,domains:mirrors} = resolveGroup(site.domain, extractDomain(url), watchlist, getAdapters());
    let links = [];
    try {
      const expr = `(${collectLinkPaths.toString()})(${JSON.stringify(options.selector || "")},${JSON.stringify(mirrors)})`;
      links = (await tab.contents.executeJavaScript(expr, true)) || [];
    } catch (e) {
      return;
    }
    // 比对的钥匙：**站点组**（镜像算同一个来源）——与写入路径的 site 列同一把。
    const status = getVisitStatus(
      siteKey,
      links.map((link) => link.path),
    );
    try {
      const progress = new Map();
      for (const entry of read("playback", [])) {
        const key = playbackKey(entry.url);
        const current = progress.get(key);
        if (!current || (entry.ended && !current.ended)) progress.set(key, entry);
      }
      for (const link of links) {
        const playback = progress.get(playbackKey(link.href));
        const visit = status[link.path];
        status[link.path] = {
          label: visit?.label || (playback?.ended
            ? "已看完"
            : playback
              ? "观看中"
              : visit?.watched
                ? "已打开"
                : "未看"),
          rating: visit?.rating || 0,
        };
      }
      if (!isLive(tab) || tab.contents.getURL() !== url) return;
      const expr = `(${paintLinkStatus.toString()})(${JSON.stringify(status)}, ${JSON.stringify({...options,mirrors})})`;
      await tab.contents.executeJavaScript(expr, true);
    } catch (e) {
      // 页面正在导航就等下一次。
    }
  }

  async function takeover(tab) {
    if (tab.playbackState === "active" && !tab.pendingMedia) return true;
    const generation = ++tab.takeoverGeneration;
    const { merged, bySignature, byDomain } = await matchedPackages(tab);
    // 接管时的告警记到认下这一页的平台包头上。
    const adapter = byDomain || bySignature;
    const url = tab.contents.getURL();
    // 没有包声明「播放器接管」就不接管：这条能力不是对所有站点开放的。
    const declared = (merged.capabilities || []).some((c) => c.id === "playerTakeover");
    const playback = capabilityOptions(merged, "playerTakeover") || undefined;
    // 「存到本机」是用户自己点的：只要认出媒体地址，不需要替下播放器。
    const detectOnly = !declared && !!tab.pendingMedia;
    if (!declared && !detectOnly) return false;
    if (generation !== tab.takeoverGeneration || !isLive(tab)) return false;
    while (isLive(tab) && generation === tab.takeoverGeneration) {
      // 站点播放器常常在 iframe 里（MacCMS 的 dplayer.html），主页面里没有 <video>。
      // 导航途中 render frame 可能已经没了，取不到就等下一轮。
      let frames = [];
      try {
        frames = frameTree(tab.contents.mainFrame);
      } catch (e) {
        frames = [];
      }
      for (const frame of frames) {
        const detectExpr = `(${detectNativePlayer.toString()})(${!!tab.pendingMedia})`;
        let media = null;
        try {
          media = await frame.executeJavaScript(detectExpr, true);
        } catch (e) {
          continue;
        }
        if (!isLive(tab) || generation !== tab.takeoverGeneration) return false;
        if (!media || !media.src) continue;
        if (detectOnly) {
          finishMediaDetection(tab, media);
          return true;
        }
        const progress = read("playback", []);
        const resume =
          progress.find((row) => playbackKey(row.url) === playbackKey(url)) ||
          (tab.workId && progress.find((row) => row.workId === tab.workId));
        const request = {
          resume: resume && !resume.ended ? resume : null,
          ...media,
          nativeSrc: proxyUrl(media.mediaUrl || media.src, "segment", SCOPE_APP, tab.mediaKey),
          playback,
        };
        tab.exportMedia = {
          proxy: request.nativeSrc,
          sourceUrl: media.mediaUrl || media.src,
          pageUrl: tab.contents.getURL(),
        };
        const expr = `(${takeoverNativePlayer.toString()})(${JSON.stringify(request)})`;
        let result = null;
        try {
          result = await frame.executeJavaScript(expr, true);
        } catch (e) {
          result = null;
        }
        if (!isLive(tab) || generation !== tab.takeoverGeneration) return false;
        if (result && result.ok) {
          if (result.warning && adapter && adapter.file) {
            onAdapterWarning(adapter.file, result.warning);
          }
          tab.playbackState = "active";
          publishState();
          void trackPlayback(tab, frame, generation, url);
          finishMediaDetection(tab, media);
          return true;
        }
        if (result?.fallback) {
          // Saving needs the detected source, even when native playback falls back.
          finishMediaDetection(tab, media);
          tab.playbackState = "fallback";
          publishState();
          return false;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    return false;
  }

  function resetPageState(tab) {
    tab.exportMedia = null;
    tab.lastRecordId = null;
    tab.workId = null;
    tab.rating = 0;
    tab.ratingOptions = null;
    tab.capabilityIds = [];
    tab.packageName = "";
    tab.playbackState = "";
  }

  function playbackKey(url) {
    const watchlist = getWatchlist();
    const domain = extractDomain(url);
    const site = matchSite(url, watchlist);
    const { key } = resolveGroup(site?.domain, domain, watchlist, getAdapters());
    return JSON.stringify([key, workPath(url,getAdapters())]);
  }

  async function trackPlayback(tab, frame, generation, url) {
    const key = playbackKey(url);
    const id = profileId();
    let lastPosition = -10;
    while (isLive(tab) && generation === tab.takeoverGeneration) {
      let progress;
      try {
        progress = await frame.executeJavaScript(`(() => {
          const video = document.querySelector("[data-acuminata-native-player]");
          if (!video) return null;
          return { position: video.currentTime, duration: video.duration, ended: video.ended };
        })()`);
      } catch {
        return;
      }
      if (!isLive(tab) || generation !== tab.takeoverGeneration) return;
      if (!progress) {
        tab.playbackState = "fallback";
        publishState();
        return;
      }
      if (
        Number.isFinite(progress.duration) &&
        progress.duration > 0 &&
        (progress.ended ||
          (progress.position >= 5 && Math.abs(progress.position - lastPosition) >= 3))
      ) {
        lastPosition = progress.position;
        const rows = read("playback", [], id);
        write(
          "playback",
          [
            { key, url, workId: tab.workId, title: titleFor(tab), ...progress },
            ...rows.filter((row) => playbackKey(row.url) !== key),
          ].slice(0, 500),
          id,
        );
        if (progress.ended || !rows.some((row) => playbackKey(row.url) === key)) {
          repaintLinkStatuses();
        }
        if (progress.ended) return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }

  function startPageWork(tab) {
    capture(tab)
      // 采集完才知道这一页认下了哪些能力、访问记在哪条记录上，因此重新发一次状态。
      .then(() => publishState())
      .catch((e) => console.error("[Browser] capture failed:", e));
    paintLinkStatuses(tab).catch((e) => console.error("[Browser] link status failed:", e));
    takeover(tab).catch((e) => console.error("[Browser] native takeover failed:", e));
  }

  function handleDestroyed(tab) {
    if (tabs.get(tab.id) !== tab) return;
    const ids = Array.from(tabs.keys());
    const index = ids.indexOf(tab.id);
    const wasActive = activeTabId === tab.id;
    const nextId = wasActive ? ids[index + 1] || ids[index - 1] || 0 : activeTabId;
    tabs.delete(tab.id);
    mediaTabs.delete(tab.mediaKey);
    tab.captureGeneration++;
    tab.takeoverGeneration++;
    cancelMediaDetection(tab, new Error("媒体检测已取消：标签页已关闭"));
    if (wasActive) activeTabId = nextId;
    if (!shuttingDown && !tabs.size && hostWindow && !hostWindow.isDestroyed()) {
      activeTabId = createTab().id;
    }
    notifyStateChange();
  }

  function createTab() {
    if (!hostWindow || hostWindow.isDestroyed()) throw new Error("应用窗口已关闭");
    // 播放门要在页面自己的世界里改写定时器（ADR-0014）：隔离世界里改的是另一个世界，
    // 页面的倒计时照旧一秒一秒走。站点页仍然 sandbox + 无 Node 能力，预加载里也没有密钥。
    const preload = sitePreloadPath();
    const view = new WebContentsView({
      webPreferences: {
        partition: currentPartition(),
        sandbox: true,
        contextIsolation: !preload,
        ...(preload ? { preload } : {}),
        nodeIntegration: false,
        webviewTag: false,
      },
    });
    const contents = view.webContents;
    contents.on("before-input-event", onBrowserKey);
    const tab = {
      id: contents.id,
      view,
      contents,
      mediaKey: randomUUID(),
      loadError: "",
      captureGeneration: 0,
      takeoverGeneration: 0,
      pendingMedia: null,
      lastRecordId: null,
      rating: 0,
      ratingOptions: null,
      capabilityIds: [],
    };
    tabs.set(tab.id, tab);
    mediaTabs.set(tab.mediaKey, tab);
    hostWindow.contentView.addChildView(view);

    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (isWebAddress(url) && isLive(tab)) {
        const linked = createTab();
        if (disposition !== "background-tab") activeTabId = linked.id;
        openInTab(linked, url);
        notifyStateChange();
      }
      return { action: "deny" };
    });
    contents.on("context-menu", (_event, params) => {
      if (!isWebAddress(params.linkURL)) return;
      const menu = Menu.buildFromTemplate([
        {
          label: "Open in new tab",
          click: () => {
            if (!isLive(tab)) return;
            const linkedTab = createTab();
            openInTab(linkedTab, params.linkURL);
            notifyStateChange();
          },
        },
      ]);
      menu.popup({ window: hostWindow });
    });
    const denyNonWebNavigation = (event, url, _isInPlace, isMainFrame) => {
      if (isMainFrame && !isWebAddress(url)) event.preventDefault();
    };
    contents.on("will-navigate", denyNonWebNavigation);
    contents.on("will-redirect", denyNonWebNavigation);
    contents.on("did-start-navigation", (_event, _url, _isInPlace, isMainFrame) => {
      if (!isMainFrame || !isLive(tab)) return;
      if (_isInPlace) return;
      tab.loadError = "";
      tab.requestedUrl = _url;
      resetPageState(tab);
      tab.captureGeneration++;
      tab.takeoverGeneration++;
      notifyStateChange();
    });
    contents.on("did-navigate", () => {
      tab.requestedUrl = contents.getURL();
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("did-navigate-in-page", () => {
      if (!isLive(tab)) return;
      tab.requestedUrl = contents.getURL();
      resetPageState(tab);
      rememberPage(tab);
      notifyStateChange();
      startPageWork(tab);
      hideAds(tab).catch((e) => console.error("[Browser] hide ads failed:", e));
    });
    contents.on("page-title-updated", () => {
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("did-start-loading", () => {
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("dom-ready", () => {
      if (!isLive(tab)) return;
      hideAds(tab).catch((e) => console.error("[Browser] hide ads failed:", e));
    });
    contents.on("did-stop-loading", () => {
      if (isLive(tab)) notifyStateChange();
    });
    contents.on("did-finish-load", () => {
      if (!isLive(tab)) return;
      rememberPage(tab);
      notifyStateChange();
      startPageWork(tab);
    });
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame || !isLive(tab)) return;
      tab.takeoverGeneration++;
      cancelMediaDetection(tab, new Error(`媒体页面载入失败 ${code} ${description}`));
      if (code !== -3) tab.loadError = `${code} ${description}`;
      notifyStateChange();
    });
    contents.once("destroyed", () => handleDestroyed(tab));
    return tab;
  }

  function newTab() {
    const tab = createTab();
    activeTabId = tab.id;
    hostWindow.focus();
    if (getMode() === "browser") tab.contents.focus();
    notifyStateChange();
    return getState();
  }

  function activateTab(tabId) {
    const tab = tabs.get(tabId);
    if (!tab || tab.contents.isDestroyed()) throw new Error("标签页不存在");
    activeTabId = tabId;
    hostWindow.focus();
    if (getMode() === "browser") tab.contents.focus();
    notifyStateChange();
    return getState();
  }

  function closeTab(tabId) {
    const tab = tabs.get(tabId);
    if (!tab) return getState();
    const ids = Array.from(tabs.keys());
    const index = ids.indexOf(tabId);
    const wasActive = activeTabId === tabId;
    const nextId = wasActive ? ids[index + 1] || ids[index - 1] || 0 : activeTabId;

    tabs.delete(tabId);
    mediaTabs.delete(tab.mediaKey);
    tab.captureGeneration++;
    tab.takeoverGeneration++;
    cancelMediaDetection(tab, new Error("媒体检测已取消：标签页已关闭"));
    if (hostWindow && !hostWindow.isDestroyed()) {
      hostWindow.contentView.removeChildView(tab.view);
    }
    if (!tab.contents.isDestroyed()) tab.contents.close({ waitForBeforeUnload: false });

    if (wasActive) activeTabId = nextId;
    if (!tabs.size) activeTabId = createTab().id;
    const next = activeTab();
    if (wasActive && next && getMode() === "browser") {
      const target = next.contents.getURL() ? next.contents : hostWindow.webContents;
      target.focus();
    }
    notifyStateChange();
    return getState();
  }

  function open(address) {
    const tab = activeTab();
    if (!tab) throw new Error("标签页不存在");
    return openInTab(tab, address);
  }

  async function openForMedia(address) {
    const url = normalizeAddress(address);
    const tab = activeTab();
    if (!tab) throw new Error("标签页不存在");
    cancelMediaDetection(tab, new Error("媒体检测已取消：导航已被替换"));
    hostWindow.focus();
    tab.takeoverGeneration++;
    const detection = new Promise((resolve, reject) => {
      const pending = { resolve, reject, timer: null };
      pending.timer = setTimeout(() => {
        if (tab.pendingMedia === pending) {
          cancelMediaDetection(tab, new Error("媒体检测超时"));
        }
      }, 30000);
      tab.pendingMedia = pending;
    });
    try {
      const loading = tab.contents.loadURL(url);
      if (loading && loading.catch) {
        loading.catch((error) => cancelMediaDetection(tab, error));
      }
    } catch (error) {
      cancelMediaDetection(tab, error);
    }
    layout();
    return detection;
  }

  /**
   * 读当前标签页的正文（截断到 maxChars）。正文是「页面内容」这一档，比元数据高一档，
   * 所以只有这一条路能拿，且调用方必须是过了网关授权的 Agent。
   */
  async function readActivePageText(maxChars = 4000) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    if (!isWebAddress(url)) return { url, title: titleFor(tab), text: "" };
    try {
      const expr = `(${readPageText.toString()})(${Number(maxChars) || 4000})`;
      const text = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), text: text || "" };
    } catch (e) {
      return { url, title: titleFor(tab), text: "" };
    }
  }

  /** 读当前标签页的可交互元素清单（最多 maxCount 个）。与正文同一档闸门：只有过了网关的 Agent 能拿。 */
  async function readActivePageElements(maxCount = 100) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    if (!isWebAddress(url)) return { url, title: titleFor(tab), elements: [] };
    try {
      const expr = inPageInteraction(`readPageElements(${Number(maxCount) || 100})`);
      const elements = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), elements: elements || [] };
    } catch (e) {
      return { url, title: titleFor(tab), elements: [] };
    }
  }

  /**
   * 按下标点击当前标签页里的可交互元素。清单是此刻重新取的（与 readActivePageElements 同一份规则）。
   * 返回点中的那个元素的描述；下标越界返回 clicked: null。
   */
  async function clickActivePageElement(index) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    if (!isWebAddress(url)) return { url, title: titleFor(tab), clicked: null, count: 0 };
    try {
      const expr = inPageInteraction(`clickPageElement(${Number(index)})`);
      const result = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), ...(result || { clicked: null, count: 0 }) };
    } catch (e) {
      return { url, title: titleFor(tab), clicked: null, count: 0 };
    }
  }

  /** 往下标那个可交互元素里输入（密码框与不能输入的元素会被拒绝）。返回输入后的值。 */
  async function typeIntoActivePageElement(index, text) {
    const tab = activeTab();
    if (!tab) return null;
    const url = tab.contents.getURL();
    const empty = { url, title: titleFor(tab), typed: null, count: 0 };
    if (!isWebAddress(url)) return empty;
    try {
      const expr = inPageInteraction(
        `typeIntoElement(${Number(index)}, ${JSON.stringify(String(text))})`,
      );
      const result = await tab.contents.executeJavaScript(expr, true);
      return { url, title: titleFor(tab), ...(result || { typed: null, count: 0 }) };
    } catch (e) {
      return empty;
    }
  }

  function action(action) {
    const tab = activeTab();
    if (!tab) return getState();
    if (action === "back" && tab.contents.navigationHistory.canGoBack()) {
      tab.contents.navigationHistory.goBack();
    } else if (action === "forward" && tab.contents.navigationHistory.canGoForward()) {
      tab.contents.navigationHistory.goForward();
    } else if (action === "reload") {
      tab.contents.reload();
    }
    return getState();
  }

  restoreTabs();
  layout();

  return {
    open,
    openForMedia,
    getState,
    newTab,
    activateTab,
    closeTab,
    action,
    layout,
    readActivePageText,
    readActivePageElements,
    clickActivePageElement,
    typeIntoActivePageElement,
    fetchMedia: (url, options) => proxyFor(currentPartition()).fetchMedia(url, options),
    mediaFetcher: () => proxyFor(currentPartition()).fetchMedia,
    applyProxy,
    prepareToClose() {
      rememberTabs();
      shuttingDown = true;
    },
    repaintLinkStatuses,
    history: () => read("history", []),
    continueWatching: () =>
      read("playback", [])
        .filter((entry) => {
          const pkg = matchBySites(entry.url, getAdapters());
          return (
            !entry.ended &&
            entry.position >= 5 &&
            pkg?.format === "ata" &&
            !!capabilityOptions(pkg, "playerTakeover")
          );
        })
        .slice(0, 8)
        .map(entry=>({...entry,url:preferredMirrorUrl(entry.url,getAdapters()) || entry.url})),
    /**
     * 重载增强页面，让停用后的页面 DOM 和媒体请求都恢复原样。
     */
    refresh() {
      for (const tab of tabs.values()) {
        if (!isLive(tab) || !isWebAddress(tab.contents.getURL())) continue;
        const wasEnhanced = tab.capabilityIds.length > 0;
        const willBeEnhanced = matchBySites(tab.contents.getURL(), getAdapters())?.format === "ata";
        if (!wasEnhanced && !willBeEnhanced) continue;
        tab.captureGeneration++;
        tab.takeoverGeneration++;
        resetPageState(tab);
        tab.contents.reload();
      }
      publishState();
    },
    get session() {
      return sessionFor(currentPartition());
    },
    /**
     * 保存旧 Profile 的标签页地址，并在新 Profile 的独立 Session 中恢复标签页。
     */
    switchProfile(selectProfile) {
      rememberTabs();
      switchingProfile = true;
      const previous = Array.from(tabs.values());
      tabs.clear();
      mediaTabs.clear();
      for (const tab of previous) {
        cancelMediaDetection(tab, new Error("媒体检测已取消：切换 Profile"));
        if (!tab.contents.isDestroyed()) tab.contents.close();
      }
      selectProfile();
      // 新 Profile 的 session 与媒体代理要先就位，再开标签页。
      proxyFor(currentPartition());
      applyProxy();
      restoreTabs();
      switchingProfile = false;
      layout();
      notifyStateChange();
      return getState();
    },
    get view() {
      const tab = activeTab();
      return tab ? tab.view : null;
    },
    get webContents() {
      const tab = activeTab();
      return tab ? tab.contents : null;
    },
  };
}

module.exports = { createBrowser, normalizeAddress, PARTITION, BROWSER_CHROME_HEIGHT };
