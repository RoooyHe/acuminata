// 新标签页的纯逻辑：磁贴的形状与排序、搜索地址。都不碰 React 与 IPC（所以能在 node 里单测）。

import {
  builtInEngines,
  type BrowserPreferences,
  type SearchEngine,
} from "../../shared/browser-preferences";
import type { BrowserHistoryEntry } from "../api";

const RECENT_VISITS = 200;
const MAX_TILES = 12;

/** 网页历史按最近访问倒序传入，同访问次数时保留最近访问顺序。 */
export function newTabTiles(
  entries: Pick<BrowserHistoryEntry, "url" | "visits">[],
  limit = MAX_TILES,
) {
  const counts = new Map<string, number>();
  for (const { url, visits } of entries.slice(0, RECENT_VISITS)) {
    const origin = new URL(url).origin;
    counts.set(origin, (counts.get(origin) || 0) + visits);
  }
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([origin]) => ({ url: origin, host: new URL(origin).host }));
}

/** 新标签页上的搜索引擎。第一项是默认引擎。 */
export const SEARCH_ENGINES = builtInEngines;

export function selectedEngine(prefs: BrowserPreferences, profileId: string) {
  if (prefs.engine) return prefs.engine;
  const legacy = profileId === "default" ? localStorage.getItem(ENGINE_KEY) : null;
  return builtInEngines.find((e) => e.id === legacy)?.id || builtInEngines[0].id;
}

/** 某个引擎下搜这个词的地址；没听过引擎就用默认的，空词返回空串（不发请求）。 */
export function searchUrl(engineId: string, query: string, custom: SearchEngine[] = []): string {
  const q = query.trim();
  if (!q) return "";
  const engine = [...SEARCH_ENGINES, ...custom].find((e) => e.id === engineId) || SEARCH_ENGINES[0];
  return engine.template.replace("%s", encodeURIComponent(q));
}

export const ENGINE_KEY = "newtab.searchEngine";

// 显式协议交给主进程校验，避免将不支持的地址发送给搜索引擎。
export function destination(value: string, engine: string, custom: SearchEngine[] = []) {
  const input = value.trim();
  if (
    /^[a-z][a-z0-9+.-]*:/i.test(input) ||
    /^(?:localhost|\[[0-9a-f:]+\](?::\d+)?|[^\s/?#]+[.。][^\s/?#]+)(?:[/?#]|$)/i.test(input)
  )
    return input;
  return searchUrl(engine, input, custom);
}
