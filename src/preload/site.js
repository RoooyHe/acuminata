// 隔离世界只向当前标签的主进程询问一次。页面脚本执行前必须知道本次导航是否授权。
// 每次跨文档导航重新判断，页面拿不到 IPC 或其他站点的配置。
const { contextBridge, ipcRenderer } = require("electron");
if (process.isMainFrame && location.protocol === "https:") {
  ipcRenderer.on("site:fill", (_, { url, origin, username, password, reply }) => {
    let filled = false;
    try {
      if (
        location.href !== url ||
        location.origin !== origin ||
        document.visibilityState === "prerender"
      )
        return;
      const usable = (input) =>
        !input.disabled &&
        !input.readOnly &&
        input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
        input.getBoundingClientRect().width > 0 &&
        input.getBoundingClientRect().height > 0;
      const fields = Array.from(document.querySelectorAll('input[type="password"]')).filter(usable);
      if (fields.length !== 1 || fields[0].autocomplete.includes("new-password")) return;
      const field = fields[0];
      const form = field.form;
      if (!form || new URL(form.action).origin !== origin || form.method !== "post") return;
      const users = Array.from(form.elements).filter(
        (el) =>
          el instanceof HTMLInputElement &&
          ["text", "email", "tel"].includes(el.type) &&
          usable(el),
      );
      const user =
        users.find((el) => el.autocomplete.includes("username")) ||
        (users.length === 1 ? users[0] : null);
      if (user) user.value = username;
      field.value = password;
      for (const input of [user, field]) {
        input?.dispatchEvent(new Event("input", { bubbles: true }));
        input?.dispatchEvent(new Event("change", { bubbles: true }));
      }
      filled = true;
    } finally {
      ipcRenderer.send(reply, filled);
    }
  });
}
if (
  process.isMainFrame &&
  /^https?:$/.test(location.protocol) &&
  ipcRenderer.sendSync("site:player-enabled") === true
) {
  contextBridge.executeInMainWorld({ func: installPlayerGate });
}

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

function installPlayerGate() {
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
}
