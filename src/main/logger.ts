// 结构化日志：JSON 行写到 <userData>/logs/app-YYYY-MM-DD.log，同时在开发时回显到控制台。
//
// 打包后用户看不到控制台，所以启动失败、落盘失败、IPC 出错这类事必须落文件。
// 只记结构化字段，不记密码 / 令牌（AI 的 apiKey 绝不进日志）。

import fs from "fs";
import path from "path";

type Level = "info" | "warn" | "error";

let logDir: string | null = null;

function initLogger(dir: string) {
  logDir = dir;
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    /* 目录建不出来就只回显控制台 */
  }
}

function write(level: Level, event: string, fields: Record<string, unknown> = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields });
  if (logDir) {
    try {
      const day = new Date().toISOString().slice(0, 10);
      fs.appendFileSync(path.join(logDir, `app-${day}.log`), line + "\n");
    } catch (e) {
      /* 写不进去也不能让应用崩 */
    }
  }
  if (!process.env.ACUMINATA_DB_PATH || process.env.ACUMINATA_LOG_CONSOLE) {
    // 冒烟测试（临时库）默认不刷控制台，免得把测试输出淹掉。
    const fn = level === "error" ? console.error : console.log;
    fn(`[${level}] ${event}`, fields);
  }
}

const log = {
  info: (event: string, fields?: Record<string, unknown>) => write("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => write("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => write("error", event, fields),
};

export { initLogger, log };
