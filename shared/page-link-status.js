// 站点页里的链接状态：访问、播放状态与评分。
//
// 「链接状态」能力的运行时。能力由 .ata 包调用（docs/ata.md）。
// 页面里没有我们的数据：这里只负责把链接列出来（collect）与把状态画上去（paint）；
// 「这条链接看没看过、几颗星」由桌面端按**同组同路径**回答——写入路径用的同一把钥匙
// （镜像算同一个来源，同一个路径就是同一次访问）。
//
// 两个函数都自足：整段注入页面，模块作用域不存在，只认参数与浏览器全局。

/** 页面里的链接 → 路径。只接受当前站点和桌面端明确传入的同组镜像。 */
function collectLinkPaths(selector, mirrors = []) {
  const out = [];
  const seen = new Set();
  for (const link of document.querySelectorAll(selector || "a[href]")) {
    const href = link.getAttribute("href") || "";
    if (!href || href.startsWith("#") || href.startsWith("javascript:")) continue;
    let url;
    try {
      url = new URL(href, location.href);
    } catch (e) {
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") continue;
    if (url.hostname !== location.hostname && !mirrors.includes(url.hostname)) continue;
    const path = url.pathname + url.search + url.hash;
    if (seen.has(path)) continue;
    seen.add(path);
    out.push({ path, href: url.href });
  }
  return out;
}

/**
 * 把状态与评分画在链接后面。
 * @param {Object<string,{label:string,rating:number}>} status 路径 → 状态
 * @param {{selector?:string}} [options]
 */
function paintLinkStatus(status, options) {
  window.acuminataLinkStatusCleanup?.();
  const opts = options || {};
  const selector = opts.selector || "a[href]";
  const map = status || {};
  /** 路径 → 徽标元素（跨重绘保留：页面重排后徽标能跟着链接走）。 */
  const badges = new Map();

  const pathOf = (link) => {
    const href = link.getAttribute("href") || "";
    if (!href) return "";
    try {
      const url = new URL(href, location.href);
      if (!/^https?:$/.test(url.protocol) || (url.hostname !== location.hostname && !opts.mirrors?.includes(url.hostname))) return "";
      return url.pathname + url.search + url.hash;
    } catch (e) {
      return "";
    }
  };

  const paint = () => {
    // 一个路径只标一处：一张卡片里封面与标题是同一个地址，标两遍是噪声。
    const seen = new Set();
    for (const link of document.querySelectorAll(selector)) {
      const path = pathOf(link);
      const info = map[path];
      if (!info || seen.has(path)) continue;
      seen.add(path);
      let badge = badges.get(path);
      if (!badge || !badge.isConnected) {
        badge = document.createElement("span");
        badge.dataset.acuminataStatus = "1";
        badge.style.cssText = [
          "display:inline-block",
          "margin-left:4px",
          "padding:0 4px",
          "font:11px/1.4 Inter, system-ui, sans-serif",
          "border:1px solid #27272a",
          "border-radius:4px",
          "vertical-align:middle",
          "white-space:nowrap",
        ].join(";");
        badges.set(path, badge);
      }
      if (badge.previousElementSibling !== link) {
        link.insertAdjacentElement("afterend", badge);
      }
      const label = info.label || (info.watched ? "已打开" : "未看");
      const text = info.rating ? label + " ★" + info.rating : label;
      if (badge.textContent !== text) badge.textContent = text;
      badge.style.color = label === "未看" ? "#767d88" : "#f59e0b";
    }
  };

  paint();

  // 页面是懒加载的：新出现的链接也要标。改动合并成一次（页面可能很吵）。
  let pending = null;
  const observer = new MutationObserver(() => {
    if (pending) return;
    pending = setTimeout(() => {
      pending = null;
      paint();
    }, 200);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  window.acuminataLinkStatusCleanup = () => {
    observer.disconnect();
    clearTimeout(pending);
    for (const badge of badges.values()) badge.remove();
  };

  return { ok: true };
}

module.exports = { collectLinkPaths, paintLinkStatus };
