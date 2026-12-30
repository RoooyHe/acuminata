/**
 * 适配器包的加载：一个文件 = 一个包 = 一份声明。
 *
 * 两种包，同一条管道（ADR-0006）：
 *   - 平台适配器（`.json`）：按**页面签名**认平台（`detect.pageGlobal`）。
 *     内置的 `adapters/maccms.json` 就是这样一个普通文件，没有特权路径。
 *   - 站点包（`.ata`）：按**域名**绑到站点上（`sites`），并**调用能力**
 *     （`capabilities`）。用户在设置页里加载它（docs/ata.md）。
 *
 * 读进来只当**数据**：`JSON.parse`，不 `require`、不 `eval`。导入他人的包
 * 因此不等于执行他人的代码（ADR-0003）。单文件坏了只跳过它，不让整批包消失——
 * 「哪个包失效了」由适配器健康度报告，不在这里。
 *
 * 旧格式里的 `ads` / `playback` **不再**翻译成能力调用：能力只由 `.ata` 包授予
 * （哪个站点能调哪条能力，由绑到域名上的包写明）。
 */

import fs from "fs";
import path from "path";
import { parseCapabilityCalls, validateAtaPackage } from "./capabilities.ts";

/** 默认目录：仓库根下的 adapters/。 */
const ADAPTER_DIR = path.join(import.meta.dirname, "../../..", "adapters");

/**
 * 把一个包规范化成统一形状：
 *   capabilities —— 能力调用列表（只有 `.ata` 包能有）
 *   file / origin —— 来源文件名与来源目录（内置还是用户）
 * @param {Object} raw 解析出来的 JSON
 * @param {string} file 来源文件名
 * @param {string} origin "builtin" | "user"
 * @returns {Object|null} 规范化后的包；不合法时 null
 */
function normalizePackage(raw, file, origin) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const explicit = parseCapabilityCalls(raw.capabilities);
  if (!explicit.ok) return null;

  if (file.endsWith(".ata")) {
    // .ata 是新格式：严格校验（写错的键、缺字段都要报错）。
    const checked = validateAtaPackage({ ...raw, capabilities: raw.capabilities || [] });
    if (!checked.ok) return null;
    return { ...checked.package, file, origin, format: "ata" };
  }

  // 旧格式：宽松。它只管解析（detect / collect / parse / list），不调用能力。
  return {
    ...raw,
    file,
    origin,
    format: "json",
    capabilities: explicit.calls || [],
  };
}

/**
 * 解析一个 `.ata` 包的文本（设置页加载用）。错了要**报给人看**。
 * @param {string} text 文件内容
 * @returns {Object} 规范化后的包
 * @throws {Error} 说明为什么不合法
 */
function parseAtaPackage(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`不是合法的 JSON：${e.message}`, { cause: e });
  }
  const checked = validateAtaPackage(raw);
  if (!checked.ok) throw new Error(checked.error);
  return { ...checked.package, format: "ata" };
}

/**
 * @param {string|string[]} [dirs] 一个或多个目录；后一个目录的同名文件覆盖前一个
 * @returns {Array<Object>} 包（带来源文件名 `file` 与来源目录 `origin`）
 */
function loadAdapters(dirs = ADAPTER_DIR) {
  const list = Array.isArray(dirs) ? dirs : [dirs];
  /** @type {Map<string, Object>} 按文件名去重；用户目录后读，因此能覆盖内置的 */
  const byFile = new Map();
  list.forEach((dir) => {
    // 内置目录（仓库里的 adapters/）与用户目录：内置的没有特权路径，
    // 但界面上要分得清哪个是用户自己加载的（用户包可以删）。
    const origin = dir === ADAPTER_DIR ? "builtin" : "user";
    let files;
    try {
      files = fs.readdirSync(dir);
    } catch (e) {
      return; // 没有这个目录就是没有包
    }
    for (const file of files.sort()) {
      if (!file.endsWith(".json") && !file.endsWith(".ata")) continue;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
        const pkg = normalizePackage(raw, file, origin);
        if (pkg) byFile.set(file, pkg);
      } catch (e) {
        // 坏 JSON：跳过这一个（健康度会报告真正失灵的适配器）
      }
    }
  });
  // 统一按文件名排序：同签名的两个包，改文件名即可调先后，内置的不享有特权。
  return Array.from(byFile.values()).sort((a, b) => a.file.localeCompare(b.file));
}

export { loadAdapters, ADAPTER_DIR, parseAtaPackage };
