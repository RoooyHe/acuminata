// Public entry for the desktop and standalone Electron tests.
const { app } = require("electron");
const fs = require("fs");
const path = require("path");
const { normalizeAddress } = require("./address");
const { createBrowser: createKernel, PARTITION, BROWSER_CHROME_HEIGHT } = require("./browser");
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
    (app && typeof app.getAppPath === "function"
      ? app.getAppPath()
      : path.resolve(__dirname, "../../.."));
  const file = path.join(root, "src/preload/site.js");
  return fs.existsSync(file) ? file : "";
}
function createBrowser(options) {
  return createKernel({
    ...options,
    sitePreloadPath: options.privateWindow ? () => "" : sitePreloadPath,
  });
}
module.exports = { createBrowser, normalizeAddress, PARTITION, BROWSER_CHROME_HEIGHT };
