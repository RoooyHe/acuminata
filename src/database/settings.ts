// Settings domain: the `settings` key/value table plus the things stored in it —
// enabled flag, locale, AI config and window bounds.
// 表结构由 `drizzle/` 下的迁移建（见 schema.ts）。

import path from "path";
import fs from "fs";
import { eq } from "drizzle-orm";
import { settings } from "./schema.ts";

function pick(db, key) {
  const row = db.orm.select().from(settings).where(eq(settings.key, key)).get();
  return row ? row.value : null;
}

function put(db, key, value) {
  db.write(
    db.orm
      .insert(settings)
      .values({ key, value: String(value) })
      .onConflictDoUpdate({ target: settings.key, set: { value: String(value) } }),
  );
}

class SettingsStore {
  db: any;
  emit: any;
  localesDir: any;
  /**
   * @param {string} localesDir 语言包目录。缺省按源码位置算（测试用）；
   *        打包后 __dirname 的深度变了，组合根要显式传（app.getAppPath()/locales）。
   */
  constructor(db: any, emit: any, localesDir?: string) {
    this.db = db;
    this.emit = emit || (() => {});
    this.localesDir = localesDir || path.join(import.meta.dirname, "..", "..", "locales");
  }
  readBrowserData<T>(profileId: string, key: string, fallback: T): T {
    const value = pick(this.db, JSON.stringify(["browser", profileId, key]));
    return value === null ? fallback : JSON.parse(value);
  }

  writeBrowserData(profileId: string, key: string, value: unknown) {
    put(this.db, JSON.stringify(["browser", profileId, key]), JSON.stringify(value));
  }

  // ── Enabled ────────────────────────────────────────────────────────────────

  getEnabled() {
    const value = pick(this.db, "enabled");
    return value === null ? true : value === "true";
  }

  setEnabled(val) {
    put(this.db, "enabled", val);
    this.emit("enabledUpdated", { enabled: !!val });
  }

  // ── Locale ────────────────────────────────────────────────────────────────

  getLocale() {
    const code = pick(this.db, "locale") || "zh-CN";
    let data = {};
    try {
      data = JSON.parse(fs.readFileSync(path.join(this.localesDir, code + ".json"), "utf8"));
    } catch (e) {
      try {
        data = JSON.parse(fs.readFileSync(path.join(this.localesDir, "zh-CN.json"), "utf8"));
      } catch (e2) {}
    }
    return { code, data };
  }

  setLocale(code) {
    put(this.db, "locale", code);
  }

  // ── AI Config ─────────────────────────────────────────────────────────────

  getAIConfig() {
    return {
      provider: pick(this.db, "ai.provider") || "ollama",
      endpoint: pick(this.db, "ai.endpoint") || "http://127.0.0.1:11434",
      apiKey: pick(this.db, "ai.apiKey") || "",
      model: pick(this.db, "ai.model") || "qwen2.5:7b",
    };
  }

  setAIConfig(config) {
    const provider = config.provider ?? pick(this.db, "ai.provider");
    if (
      provider === "openai" &&
      /^https:\/\/platform\.minimax\.cn(?:\/v1)?\/?$/i.test(config.endpoint?.trim())
    ) {
      config = { ...config, endpoint: "https://api.minimax.cn/v1" };
    }
    for (const key of ["provider", "endpoint", "apiKey", "model"]) {
      if (config[key] !== undefined) put(this.db, `ai.${key}`, config[key]);
    }
  }

  // ── Window Bounds ──────────────────────────────────────────────────────────

  getWindowBounds() {
    const at = (key) => pick(this.db, `window.${key}`);
    const [x, y, width, height] = [at("x"), at("y"), at("width"), at("height")];
    if (!x || !y || !width || !height) return null;
    return {
      x: parseInt(x, 10),
      y: parseInt(y, 10),
      width: parseInt(width, 10),
      height: parseInt(height, 10),
    };
  }

  saveWindowBounds(bounds) {
    for (const key of ["x", "y", "width", "height"]) put(this.db, `window.${key}`, bounds[key]);
  }
}

export { SettingsStore };
