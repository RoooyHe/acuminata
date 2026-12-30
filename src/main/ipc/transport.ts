import { z } from "zod";
import { log } from "../logger.ts";
import type { ROUTES } from "../../shared/ipc-routes.ts";
import { parseArguments } from "./validation.ts";
export type InvokeChannel = Extract<(typeof ROUTES)[number], { invoke: true }>["channel"];
export type Handle = (channel: InvokeChannel, fn: (event: any, ...args: any[]) => unknown) => void;
// 统一的错误协议：Electron 的 invoke 只把 message 字符串带过 IPC，
// 所以这里把错误编码成 JSON 串，preload 那边再还原成带 code 的 Error。
// code 约定：INVALID_ARG（调用方参数错）、NOT_FOUND、INTERNAL（其余）。
function ipcError(e) {
  const invalid = e instanceof z.ZodError || (e && e.code === "INVALID_ARG");
  const code = invalid ? "INVALID_ARG" : (e && e.code) || "INTERNAL";
  const message =
    e instanceof z.ZodError
      ? `参数不合法：${e.issues.map((i) => `${i.path.join(".") || "参数"} ${i.message}`).join("；")}`
      : String((e && e.message) || e);
  return new Error(JSON.stringify({ code, message }));
}

export function createTransport(ipcMain, { getShellWebContents, getRatingWebContents }) {
  const handle: Handle = (channel, fn) =>
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        // 发送方先校验，再校验参数：不是外壳窗口的调用一律拒绝，与参数无关。
        const shell = getShellWebContents && getShellWebContents();
        const sender = channel === "rating-overlay:rate" ? getRatingWebContents?.() : shell;
        if (
          channel === "rating-overlay:rate"
            ? !sender || event.sender !== sender
            : shell && event.sender !== shell
        ) {
          throw Object.assign(new Error("Invalid IPC sender"), { code: "FORBIDDEN" });
        }
        return await fn(event, ...parseArguments(channel, args));
      } catch (e) {
        if (channel === "logins:save") throw ipcError(new Error("无法保存登录信息"));
        log.error("ipc:error", {
          channel,
          error: String((e && e.message) || e),
        });
        throw ipcError(e);
      }
    });
  function browserRoute(event, call) {
    const shell = getShellWebContents && getShellWebContents();
    if (!shell || event.sender !== shell) throw new Error("Invalid browser IPC sender");
    return call();
  }
  return { handle, browserRoute };
}
