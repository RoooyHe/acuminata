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
    (video) => eligible(video) && !video.paused && !video.ended && video.currentTime > 0,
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
async function takeoverNativePlayer({ index, src, nativeSrc, playback, resume }) {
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

  const startPosition = original.currentTime;
  const originalDuration = original.duration;
  const originalVisibility = original.style.visibility;
  const originalSrc = original.getAttribute("src");
  const sources = Array.from(original.querySelectorAll("source"), (source) => [
    source,
    source.getAttribute("src"),
  ]);
  const hidden = new Map();
  // 站点播放器自己接的流（hls.js 之类）断了会 recover 回来接着拉，先把它拆掉。
  // 表达式由适配器给（平台规则），拆不掉也不影响接管。
  function stopOriginal() {
    if (stopScript) {
      try {
        eval(stopScript);
      } catch (e) {
        /* 站点播放器没这个实例，照旧接管 */
      }
    }
  }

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
  function hideOriginal() {
    original.style.visibility = "hidden";
    original.pause();
    // 站点播放器万一 recover 回来了，原播放器是哑的，别跟原生播放器一起出声。
    original.muted = true;
    original.removeAttribute("src");
    for (const source of original.querySelectorAll("source")) source.removeAttribute("src");
    original.load();
    for (const selector of hideSelectors) {
      for (const element of document.querySelectorAll(selector)) {
        if (!hidden.has(element)) hidden.set(element, element.style.visibility);
        element.style.visibility = "hidden";
      }
    }
  }

  const native = document.createElement("video");
  native.setAttribute("data-acuminata-native-player", "");
  native.controls = true;
  native.preload = "auto";
  native.muted = true;
  native.style.visibility = "hidden";
  native.playsInline = true;
  native.src = nativeSrc;
  native.style.position = "absolute";
  // 原生播放器摆在原视频的位置上：按矩形算，不按 offset（offset 的参照系
  // 与插入点的定位上下文可能不是同一个）。
  // 原播放器只是藏起来，布局盒还在——窗口缩放、页面缩放、布局变化时跟着它走。
  const sync = () => {
    if (!native.isConnected || !original.isConnected) return;
    const r = original.getBoundingClientRect();
    const m = parent.getBoundingClientRect();
    native.style.left = `${r.left - m.left - parent.clientLeft + parent.scrollLeft}px`;
    native.style.top = `${r.top - m.top - parent.clientTop + parent.scrollTop}px`;
    native.style.width = `${r.width}px`;
    native.style.height = `${r.height}px`;
  };
  sync();
  native.style.zIndex = "1";
  // hide 可以命中挂载点的祖先；显式 visible 防止原生结果被一起藏掉。

  if (customMount) {
    parent.appendChild(native);
  } else {
    originalParent.insertBefore(native, original.nextSibling);
  }
  sync();
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(sync) : null;
  if (observer) {
    observer.observe(original);
    observer.observe(parent);
  }
  window.addEventListener("resize", sync);
  let timeout;
  try {
    await Promise.race([
      native.play(),
      new Promise((_, reject) => {
        // 起播要等媒体代理把清单和头几个分片取回来，代理自己会重试，给它宽一点的时间。
        timeout = setTimeout(() => reject(new Error("playback timeout")), 20000);
      }),
    ]);
    if (!original.isConnected || original.currentSrc !== src) throw new Error("source changed");
    const saved = resume && Math.abs(resume.duration - native.duration) <= 2 ? resume.position : 0;
    const position = saved || Math.max(startPosition, original.currentTime);
    if (Number.isFinite(native.duration) && position > 0 && position < native.duration) {
      native.currentTime = position;
    }
  } catch {
    observer?.disconnect();
    window.removeEventListener("resize", sync);
    native.remove();
    return { ok: false, fallback: true };
  } finally {
    clearTimeout(timeout);
  }

  stopOriginal();
  hideOriginal();
  native.style.visibility = "visible";
  native.muted = muted;
  native.addEventListener(
    "error",
    () => {
      const position = native.currentTime;
      observer?.disconnect();
      window.removeEventListener("resize", sync);
      native.remove();
      for (const [element, visibility] of hidden) element.style.visibility = visibility;
      original.style.visibility = originalVisibility;
      original.muted = muted;
      if (originalSrc !== null) original.setAttribute("src", originalSrc);
      for (const [source, value] of sources) if (value !== null) source.setAttribute("src", value);
      if (/^blob:/i.test(src) && stopScript) original.src = src;
      original.addEventListener(
        "loadedmetadata",
        () => {
          if (Number.isFinite(originalDuration) && position < original.duration)
            original.currentTime = position;
        },
        { once: true },
      );
      original.load();
      original.play().catch(() => {});
    },
    { once: true },
  );
  return { ok: true, warning };
}

module.exports = { detectNativePlayer, takeoverNativePlayer };
