// 两个函数都靠 executeJavaScript 整段注入，不能引用模块作用域里的名字。

function detectNativePlayer(allowPaused = false) {
  const videos = Array.from(document.querySelectorAll("video"));
  // 站点播放器自己声明的播放地址（MacCMS 标准：window.MacPlayer.PlayUrl）。
  // MSE 播放器（hls.js）的 <video> 上只有 blob: 地址，真正的媒体地址在这里。
  const configUrl = () => {
    try {
      const configs = [window.MacPlayer, window.parent && window.parent.MacPlayer];
      for (const config of configs) {
        const url = config && typeof config.PlayUrl === "string" ? config.PlayUrl : "";
        if (/^https?:\/\//i.test(url)) return url;
      }
    } catch (e) {
      // 跨源的父页面读不到就算了。
    }
    return "";
  };
  const mediaUrlFor = (video) => {
    const src = video.currentSrc || "";
    if (/^https?:\/\//i.test(src)) return src;
    if (/^blob:/i.test(src)) return configUrl();
    return "";
  };
  const eligible = (video) =>
    !video.hasAttribute("data-acuminata-native-player") && !!mediaUrlFor(video);
  const playing = videos.findIndex(
    (video) =>
      eligible(video) && !video.paused && !video.ended && video.currentTime > 0,
  );
  const loaded = allowPaused
    ? videos.findIndex((video) => eligible(video) && video.readyState >= 1)
    : -1;
  const index = playing >= 0 ? playing : loaded;
  if (index < 0) return null;
  return {
    index,
    src: videos[index].currentSrc,
    mediaUrl: mediaUrlFor(videos[index]),
  };
}

/**
 * @param {{index:number, src:string, mediaUrl?:string, nativeSrc:string,
 *          playback?:{hide?:string|string[], mount?:string|string[], stop?:string}}} takeover
 */
function takeoverNativePlayer({ index, src, nativeSrc, playback }) {
  const original = document.querySelectorAll("video")[index];
  if (!original || original.currentSrc !== src || !original.parentElement) {
    return { ok: false, warning: "" };
  }

  let warning = "";
  let hideSelectors = [];
  let mountSelectors = [];
  let stopScript = "";
  if (playback !== undefined) {
    try {
      if (!playback || typeof playback !== "object" || Array.isArray(playback)) {
        throw new Error("playback 必须是对象");
      }
      const readSelectors = (value, name) => {
        if (value === undefined) return [];
        const selectors = Array.isArray(value) ? value : [value];
        if (selectors.some((selector) => typeof selector !== "string")) {
          throw new Error(`playback.${name} 必须是选择器字符串或字符串数组`);
        }
        for (const selector of selectors) document.querySelectorAll(selector);
        return selectors;
      };
      hideSelectors = readSelectors(playback.hide, "hide");
      mountSelectors = readSelectors(playback.mount, "mount");
      if (playback.stop !== undefined) {
        if (typeof playback.stop !== "string") {
          throw new Error("playback.stop 必须是字符串");
        }
        stopScript = playback.stop;
      }
    } catch (error) {
      warning = `播放规则无效，已使用通用接管: ${error.message}`;
      hideSelectors = [];
      mountSelectors = [];
      stopScript = "";
    }
  }

  // 站点播放器自己接的流（hls.js 之类）断了会 recover 回来接着拉，先把它拆掉。
  // 表达式由适配器给（平台规则），拆不掉也不影响接管。
  if (stopScript) {
    try {
      eval(stopScript);
    } catch (e) {
      /* 站点播放器没这个实例，照旧接管 */
    }
  }

  const rect = original.getBoundingClientRect();
  const muted = original.muted;
  const originalParent = original.parentElement;
  let parent = originalParent;
  let customMount = false;
  if (!warning) {
    for (const selector of mountSelectors) {
      const match = document.querySelector(selector);
      if (match) {
        parent = match;
        customMount = true;
        break;
      }
    }
  }
  if (getComputedStyle(parent).position === "static") parent.style.position = "relative";

  // visibility 保留原元素的布局盒；移除 src 后 load 才会真正停止拉流。
  original.style.visibility = "hidden";
  original.pause();
  // 站点播放器万一 recover 回来了，原播放器是哑的，别跟原生播放器一起出声。
  original.muted = true;
  original.removeAttribute("src");
  for (const source of original.querySelectorAll("source")) source.removeAttribute("src");
  original.load();
  for (const selector of hideSelectors) {
    for (const element of document.querySelectorAll(selector)) element.style.visibility = "hidden";
  }

  const native = document.createElement("video");
  native.setAttribute("data-acuminata-native-player", "");
  native.controls = true;
  native.autoplay = true;
  native.muted = muted;
  native.playsInline = true;
  native.src = nativeSrc;
  native.style.position = "absolute";
  // 原生播放器摆在原视频的位置上：按矩形算，不按 offset（offset 的参照系
  // 与插入点的定位上下文可能不是同一个）。
  const mountRect = parent.getBoundingClientRect();
  native.style.left = `${rect.left - mountRect.left - parent.clientLeft + parent.scrollLeft}px`;
  native.style.top = `${rect.top - mountRect.top - parent.clientTop + parent.scrollTop}px`;
  native.style.width = `${rect.width}px`;
  native.style.height = `${rect.height}px`;
  native.style.zIndex = "1";
  // hide 可以命中挂载点的祖先；显式 visible 防止原生结果被一起藏掉。
  if (playback !== undefined && !warning) native.style.visibility = "visible";
  if (customMount) {
    parent.appendChild(native);
  } else {
    originalParent.insertBefore(native, original.nextSibling);
  }
  const playing = native.play();
  if (playing) playing.catch(() => {});
  return { ok: true, warning };
}

module.exports = { detectNativePlayer, takeoverNativePlayer };
