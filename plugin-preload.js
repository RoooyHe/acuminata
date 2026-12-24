// 插件沙箱的预加载脚本（webPreferences.preload，`sandbox: true`）。
//
// 只暴露一件事：`invoke(tool, args)`，转成 `plugin:invoke` IPC 回主进程。
// 主进程那边按 webContents 认是哪个插件，再过网关（授权 + 审计）。
// 不暴露 ipcRenderer 本身，脚本拿不到别的通道。

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("acuminataPlugin", {
  invoke: (tool, args) => ipcRenderer.invoke("plugin:invoke", tool, args),
});
