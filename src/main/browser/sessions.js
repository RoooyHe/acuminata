const { session, dialog } = require("electron");
const { matchBySites } = require("../../modules/adapters/parser.ts");
const { capabilityOptions } = require("../../modules/adapters/capabilities.ts");
const { createMediaProxy } = require("../media/proxy.ts");
const { installSitePermissions } = require("./site-permissions.ts");
const PARTITION = "persist:acuminata";
function createSessions({
  privateWindow,
  hostWindow,
  activeTab,
  tabs,
  mediaTabs,
  isLive,
  getAdapters,
  getProfile,
  profileId,
  getProxyUrl,
  onPlaylist,
  onVideoDownload,
  onDownloadStart,
  onDownloadProgress,
  onDownloadDone,
  onPermissionsChanged,
}) {
  // Session 按 Profile 的 partition 懒建：Cookie、存储、登录态因此互不相通。
  const sessions = new Map();
  const permissions = new Map();
  const downloads = new Map();
  function downloadInfo(row) {
    const job = downloads.get(row.id);
    const live = row.profileId === profileId() && job?.owner === row.profileId;
    const retryable =
      row.source === "web" &&
      ["cancelled", "failed", "interrupted"].includes(row.state) &&
      URL.canParse(row.url) &&
      /^https?:\/\//i.test(row.url) &&
      !new URL(row.url).username &&
      !new URL(row.url).password;
    return {
      ...row,
      controllable: live,
      paused: live && (job.item.isPaused() || job.item.getState() === "interrupted"),
      retryable,
    };
  }
  function controlDownload(row, action) {
    const info = downloadInfo(row);
    if (row.profileId !== profileId()) throw new Error("当前用户已切换");
    if (action === "retry" && info.retryable) {
      sessionFor(currentPartition()).downloadURL(row.url);
      return;
    }
    if (!info.controllable) throw new Error("下载任务已结束");
    const { item, job } = downloads.get(row.id);
    if (action === "cancel") return item.cancel();
    if (action === "pause" && !info.paused) item.pause();
    else if (action === "resume" && info.paused) item.resume();
    else throw new Error("下载状态已变化");
    if (downloads.has(row.id)) onDownloadProgress(job, item.getReceivedBytes());
  }
  function sessionFor(partition) {
    const key = partition || PARTITION;
    if (sessions.has(key)) return sessions.get(key);
    const s = session.fromPartition(key);
    const owner = profileId();
    permissions.set(
      key,
      installSitePermissions(
        s,
        () => activeTab()?.contents,
        async (message) => {
          const { response } = await dialog.showMessageBox(hostWindow, {
            type: "question",
            message,
            detail: privateWindow
              ? "此选择仅在当前隐私窗口中有效。"
              : "本次运行期间记住此选择。可在设置的“隐私与权限”中重置。",
            buttons: ["拒绝", "允许"],
            defaultId: 0,
            cancelId: 0,
          });
          return response === 1;
        },
        onPermissionsChanged,
      ),
    );
    sessions.set(key, s);
    // 隐私窗口允许系统另存为，不创建下载记录，也不接入媒体代理。
    if (privateWindow) return s;
    // 下载：由系统保存对话框决定路径；这里只把生命周期报给 store。
    s.on("will-download", (event, item, contents) => {
      const tab = tabs.get(contents?.id);
      // Only intercept a source issued to this tab's own player. Do not decode
      // arbitrary download URLs supplied by a page into new network requests.
      const media = tab?.exportMedia;
      if (
        onVideoDownload &&
        media &&
        item.getURL() === media.proxy &&
        isLive(tab) &&
        tab.contents.getURL() === media.pageUrl &&
        tab.contents.session === s
      ) {
        event.preventDefault();
        const proxy = proxyFor(key);
        void onVideoDownload({
          title: tab.contents.getTitle(),
          pageUrl: media.pageUrl,
          sourceUrl: media.sourceUrl,
          profileId: owner,
          fetch: (url) => proxy.fetchMedia(url, media.pageUrl),
        });
        return;
      }
      const id = onDownloadStart({
        source: "web",
        url: item.getURL(),
        filename: item.getFilename(),
        savePath: item.getSavePath(),
        totalBytes: item.getTotalBytes(),
        profileId: owner,
      });
      if (tab) tab.downloading = (tab.downloading || 0) + 1;
      if (id) downloads.set(id.id, { job: id, item, owner });
      item.on("updated", () => {
        if (id) onDownloadProgress(id, item.getReceivedBytes());
      });
      item.once("done", (_doneEvent, state) => {
        if (tab) tab.downloading--;
        if (!id) return;
        downloads.delete(id.id);
        onDownloadDone(
          id,
          state === "completed" ? "completed" : state === "cancelled" ? "cancelled" : "failed",
          { savePath: item.getSavePath(), receivedBytes: item.getReceivedBytes() },
        );
      });
    });
    return s;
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
  if (!privateWindow) proxyFor(currentPartition());

  /** 站点页的流量跟着 Clash 内核走：内核起停、换 Profile 之后都要重新贴一次。 */
  function applyProxy() {
    const proxyUrl = getProxyUrl();
    sessionFor(currentPartition()).setProxy(
      proxyUrl ? { mode: "fixed_servers", proxyRules: proxyUrl } : { mode: "direct" },
    );
  }
  applyProxy();

  return {
    downloadInfo,
    controlDownload,
    sessionFor,
    proxyFor,
    currentPartition,
    applyProxy,
    currentPermissions: () => permissions.get(currentPartition()),
  };
}
module.exports = { createSessions, PARTITION };
