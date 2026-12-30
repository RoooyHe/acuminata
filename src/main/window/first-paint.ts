import { app, dialog, type BrowserWindow } from "electron";
import { log } from "../logger.ts";

// 在部分 Windows 环境下，外壳已加载但 GPU 不提交首帧，ready-to-show 永远不触发。
// 从 DOM 就绪开始计时，不把首次数据库迁移或读取旧档的时间计入绘制超时。
export function watchFirstPaint(window: BrowserWindow) {
  if (process.platform !== "win32" || !app.isPackaged) return;

  const software = app.commandLine.hasSwitch("disable-gpu");
  const contents = window.webContents;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    contents.removeListener("dom-ready", start);
    window.removeListener("ready-to-show", stop);
    window.removeListener("closed", stop);
    clearTimeout(timer);
  }
  function start() {
    timer = setTimeout(
      () => {
        stop();
        if (window.isDestroyed() || window.isVisible() || window.isMinimized()) return;
        log.warn("window:first-paint-timeout", { software });
        if (software) {
          dialog.showErrorBox(
            "Acuminata 无法显示窗口",
            "关闭硬件加速后仍无法显示窗口。请检查应用日志后重试。",
          );
          app.exit(1);
          return;
        }
        // 把开关放在协议链接的 -- 分隔符前。下一次启动最多重试一次。
        app.relaunch({ args: ["--disable-gpu", ...process.argv.slice(1)] });
        app.exit(0);
      },
      software ? 20000 : 6000,
    );
  }
  window.once("ready-to-show", stop);
  window.once("closed", stop);
  contents.once("dom-ready", start);
}
