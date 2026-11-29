// 站点页的预加载脚本（站点页的 webPreferences.preload，跑在页面自己的世界里、页面脚本之前）。
//
// 站点常有「播放门」：先倒计时几秒，按钮从 aria-disabled="true" 变成 "false"，
// 点了才去后台换播放地址。用户在 Acuminata 里只想看片，不想等也不想点。
// 这个脚本做两件事：
//
// 1. 页面解析期间的秒级定时器多半就是那个倒计时：让它 20 倍速跑完。
//    只在解析期间（document.readyState === "loading"）加速，之后的定时器照旧。
//    页面在后台时 Chromium 会把定时器压到一秒一次，那时候加速是无效的（也不碍事）。
// 2. 记住「先被锁住、后被解锁」的元素（aria-disabled），解锁了就替用户点一下。
//    不点会跳走的链接：点了用户的页面就没了。

(() => {
  const nativeSetInterval = window.setInterval;
  window.setInterval = function (fn, delay, ...args) {
    const fast =
      document.readyState === "loading" &&
      typeof delay === "number" &&
      delay >= 500 &&
      delay <= 1500;
    return nativeSetInterval.call(this, fn, fast ? 50 : delay, ...args);
  };

  const locked = new WeakSet();

  const clickIfUnlocked = (element) => {
    if (!element || typeof element.getAttribute !== "function") return;
    const state = element.getAttribute("aria-disabled");
    if (state === null) return;
    if (state === "true") {
      locked.add(element);
      return;
    }
    // 没见过它被锁住 → 不碰（页面上别处也有 aria-disabled 的东西）。
    if (!locked.has(element)) return;
    if (element.dataset.acuminataGateClicked) return;
    element.dataset.acuminataGateClicked = "1"; // 只处理一次
    const href = element.tagName === "A" ? element.getAttribute("href") : null;
    if (href && !/^\s*javascript:/i.test(href)) return; // 会跳走的链接不点
    if (element.closest && element.closest("form")) return;
    for (const type of ["mousedown", "mouseup", "click"]) {
      element.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, view: window }),
      );
    }
  };

  const scan = (root) => {
    if (!root || !root.querySelectorAll) return;
    for (const element of root.querySelectorAll("[aria-disabled]")) {
      clickIfUnlocked(element);
    }
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") {
        clickIfUnlocked(record.target);
        continue;
      }
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1) continue;
        clickIfUnlocked(node);
        scan(node);
      }
    }
  });
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["aria-disabled"],
  });
  scan(document);
})();
