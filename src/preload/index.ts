// Sandboxed preload: may only require `electron` (local requires are not allowed
// under sandbox:true). 路由表来自 src/shared/ipc-routes.ts，构建时被打包进来。
import { contextBridge, ipcRenderer } from "electron";
import { ROUTES } from "../shared/ipc-routes.ts";

// ── Generate API ─────────────────────────────────────────────────────────────

// 主进程那边把错误编码成 {code,message} 的 JSON 串（Electron 只带 message 过 IPC），
// 这里还原成带 code 的 Error：渲染层才能按 code 分支，而不是猜字符串。
function invoke(channel: string, ...args: unknown[]) {
  return ipcRenderer.invoke(channel, ...args).catch((e: any) => {
    const raw = String((e && e.message) || e);
    const start = raw.indexOf("{");
    if (start >= 0) {
      let payload: any = null;
      try {
        payload = JSON.parse(raw.slice(start));
      } catch (parsed) {
        payload = null;
      }
      if (payload && payload.code) {
        throw Object.assign(new Error(payload.message || raw), { code: payload.code });
      }
    }
    throw e;
  });
}

const api = {};

const ratingOverlay = process.argv.includes("--acuminata-rating-overlay");
const privateWindow = process.argv.includes("--acuminata-private");
const privateChannels = new Set([
  "browser:state:get",
  "browser:tab:new",
  "browser:tab:activate",
  "browser:tab:close",
  "browser:tab:command",
  "browser:navigate",
  "browser:action",
  "browser:state",
  "browser:shortcut",
]);
for (const route of ROUTES) {
  if (privateWindow && !privateChannels.has(route.channel)) continue;
  if (ratingOverlay && !route.channel.startsWith("rating-overlay:")) continue;
  if (route.invoke) {
    api[route.name] = (...args) => invoke(route.channel, ...args);
  } else {
    api[route.name] = (callback) => ipcRenderer.on(route.channel, (_, data) => callback(data));
  }
}

contextBridge.exposeInMainWorld("electronAPI", api);
