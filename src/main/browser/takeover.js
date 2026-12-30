const { detectNativePlayer, takeoverNativePlayer } = require("../../injected/native-player");
const { proxyUrl, SCOPE_APP } = require("../media/proxy.ts");
const { capabilityOptions } = require("../../modules/adapters/capabilities.ts");
const { normalizeAddress } = require("./address");
/** 一个页面里的所有 frame（主 frame 在最前）。站点的播放器常在 iframe 里。 */
function frameTree(frame, out = []) {
  out.push(frame);
  for (const child of frame.frames || []) frameTree(child, out);
  return out;
}

function createTakeover({
  hostWindow,
  activeTab,
  isLive,
  layout,
  matchedPackages,
  read,
  playbackKey,
  trackPlayback,
  repaintLinkStatuses,
  onAdapterWarning,
  publishState,
}) {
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

  async function takeover(tab) {
    if (tab.playbackState === "active" && !tab.pendingMedia) return true;
    const generation = ++tab.takeoverGeneration;
    const { merged, byDomain: adapter } = matchedPackages(tab);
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
      let frames;
      try {
        frames = frameTree(tab.contents.mainFrame);
      } catch (e) {
        frames = [];
      }
      for (const frame of frames) {
        const detectExpr = `(${detectNativePlayer.toString()})(${!!tab.pendingMedia})`;
        let media;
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
        let result;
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
          void trackPlayback(tab, frame, generation, url, repaintLinkStatuses);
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

  return { takeover, cancelMediaDetection, openForMedia };
}
module.exports = { createTakeover };
