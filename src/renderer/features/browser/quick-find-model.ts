import { canSavePage, type TabCollection } from "../../../shared/tab-workspace.ts";
import type { BrowserTabState } from "../../../shared/types";
import type { ReadingSummary } from "../../../shared/reading-list.ts";
import type { BookmarkRow, BrowserHistoryEntry, DownloadRow } from "../../api/models";

export const scopes = {
  all: "全部",
  tabs: "标签页",
  bookmarks: "书签",
  history: "网页历史",
  reading: "稍后读",
  collections: "网页集合",
  downloads: "下载",
  commands: "操作",
} as const;
export type Scope = keyof typeof scopes;
export type Source = Exclude<Scope, "all">;
export const sources = Object.keys(scopes).filter((k) => k !== "all") as Source[];
export const commands = {
  newTab: ["新建标签页", "新标签 new tab"],
  bookmarks: ["管理书签", "收藏夹 bookmarks"],
  tabs: ["管理标签和网页集合", "分屏 分组 tabs collections"],
  reading: ["打开稍后读", "离线阅读 笔记 reading"],
  "browser-history": ["查看网页历史", "浏览记录 history"],
  downloads: ["查看下载", "下载任务 downloads"],
  settings: ["打开设置", "偏好设置 settings"],
  private: ["打开隐私窗口", "无痕 private"],
  pin: ["固定当前标签", "固定 pin"],
  mute: ["当前标签静音", "静音 mute"],
  duplicate: ["复制当前标签", "新标签 duplicate"],
  reader: ["进入阅读模式", "正文 reader"],
  openPdf: ["打开本地 PDF", "文件 pdf"],
} as const;
export type CommandName = keyof typeof commands;
export type QuickResult = {
  title: string;
  detail: string;
  key: string;
} & (
  | {
      kind: "tabs";
      id: number;
      url: string;
      pinned?: boolean;
      muted?: boolean;
      pdf?: boolean;
      reader?: boolean;
    }
  | { kind: "bookmarks" | "history"; url: string }
  | { kind: "reading"; id: string; url: string }
  | { kind: "downloads"; job: DownloadRow }
  | { kind: "collections"; collection: TabCollection }
  | { kind: "commands"; command: CommandName }
);
export type Groups = Record<Source, QuickResult[]>;
type Data = {
  tabs: (Pick<BrowserTabState, "id" | "title" | "url" | "group" | "pdf" | "reader"> &
    Partial<Pick<BrowserTabState, "pinned" | "muted">>)[];
  active: number;
  bookmarks: BookmarkRow[];
  history: BrowserHistoryEntry[];
  collections: TabCollection[];
  articles: ReadingSummary[];
  downloads: DownloadRow[];
};

export function quickQuery(input: string, filter: Scope) {
  const raw = input.trim();
  if (raw.startsWith(">")) return { scope: "commands" as const, term: raw.slice(1).trim() };
  const token = /^@(\S+)(?:\s+|$)/.exec(raw);
  const source =
    token && sources.find((key) => key === token[1].toLowerCase() || scopes[key] === token[1]);
  return source
    ? { scope: source, term: raw.slice(token![0].length) }
    : { scope: filter, term: raw };
}

export function collectionMatches(entry: TabCollection, term: string) {
  const q = term.trim().toLowerCase();
  return entry.pages.flatMap((page, i) =>
    [page.title, page.url, page.group ?? ""].some((t) => t.toLowerCase().includes(q)) ? [i] : [],
  );
}
export type QuickAction =
  "open" | "new" | "copy" | "split" | "pin" | "mute" | "subset" | "pause" | "resume" | "retry";
export function resultActions(
  row: QuickResult,
  active?: BrowserTabState,
): { action: QuickAction; label: string }[] {
  if (row.kind === "collections") return [{ action: "subset", label: "选择网页" }];
  if (row.kind === "downloads") {
    const { job } = row;
    if (job.controllable)
      return job.paused
        ? [{ action: "resume", label: "继续下载" }]
        : [{ action: "pause", label: "暂停下载" }];
    if (job.retryable) return [{ action: "retry", label: "重试下载" }];
    return [];
  }
  if (row.kind === "commands") return [];
  const actions: { action: QuickAction; label: string }[] = [];
  const link = canSavePage(row.url);
  if (link) actions.push({ action: "new", label: "新标签打开" });
  if (
    active &&
    !active.reader &&
    (active.pdf || canSavePage(active.url)) &&
    (row.kind === "tabs" ? active.id !== row.id && !row.reader && (link || row.pdf) : link)
  )
    actions.push({ action: "split", label: "右侧分屏" });
  if (link) actions.push({ action: "copy", label: "复制网址" });
  if (row.kind === "tabs")
    actions.push(
      { action: "pin", label: row.pinned ? "取消固定" : "固定标签" },
      { action: "mute", label: row.muted ? "取消静音" : "静音" },
    );
  return actions;
}

// 单独查看来源时保留同网址的不同标签或书签。混合结果只合并普通网页，离线文章单独保留。
export function quickGroups({ scope, term }: ReturnType<typeof quickQuery>, data: Data): Groups {
  const groups: Groups = {
    tabs: [],
    bookmarks: [],
    history: [],
    reading: [],
    collections: [],
    downloads: [],
    commands: [],
  };
  const q = term.toLowerCase();
  const seen = new Set<string>();
  const include = (source: Source) =>
    scope === source || (scope === "all" && (!!q || source === "commands" || source === "tabs"));
  function score(title: string, ...other: string[]) {
    if (!q) return 0;
    const text = title.toLowerCase();
    return text === q
      ? 0
      : text.startsWith(q)
        ? 1
        : text.includes(q)
          ? 2
          : other.some((t) => t.toLowerCase().includes(q))
            ? 3
            : -1;
  }
  const ranks = new Map<string, number>();
  function add(hit: QuickResult, rank: number) {
    if (rank < 0) return;
    if (
      scope === "all" &&
      (hit.kind === "tabs" || hit.kind === "bookmarks" || hit.kind === "history") &&
      hit.url
    ) {
      if (seen.has(hit.url)) return;
      seen.add(hit.url);
    }
    ranks.set(hit.key, rank);
    groups[hit.kind].push(hit);
  }
  if (include("tabs"))
    for (const tab of data.tabs) {
      if (!q && scope === "all" && tab.id === data.active) continue;
      const title = tab.title || tab.url || "新标签页";
      const desc = [tab.id === data.active ? "当前标签" : "", tab.group, tab.pdf ? "PDF" : tab.url]
        .filter(Boolean)
        .join(" · ");
      add(
        {
          kind: "tabs",
          id: tab.id,
          url: tab.url,
          key: "tab:" + tab.id,
          title,
          detail: desc,
          pinned: tab.pinned,
          muted: tab.muted,
          pdf: tab.pdf,
          reader: !!tab.reader,
        },
        score(title, desc),
      );
    }
  if (include("bookmarks"))
    for (const item of data.bookmarks) {
      const rank = score(item.title, item.url, item.folder || "");
      if (rank < 0 || !canSavePage(item.url)) continue;
      add(
        {
          kind: "bookmarks",
          url: item.url,
          key: "bookmark:" + item.id,
          title: item.title || item.url,
          detail: item.folder ? item.folder + " · " + item.url : item.url,
        },
        rank,
      );
    }
  if (include("history"))
    for (const item of data.history) {
      const rank = score(item.title, item.url);
      if (rank < 0 || !canSavePage(item.url)) continue;
      add(
        {
          kind: "history",
          url: item.url,
          key: "history:" + item.url,
          title: item.title || item.url,
          detail: item.url,
        },
        rank,
      );
    }
  if (include("collections"))
    for (const entry of data.collections) {
      const match = q ? entry.pages[collectionMatches(entry, term)[0]] : undefined;
      const rank = score(entry.name);
      if (rank < 0 && !match) continue;
      add(
        {
          kind: "collections",
          collection: entry,
          key: "collection:" + entry.id,
          title: entry.name,
          detail:
            entry.pages.length + " 个网页 · " + (match?.title || match?.url || "恢复整个集合"),
        },
        rank < 0 ? 3 : rank,
      );
    }
  const active = data.tabs.find((tab) => tab.id === data.active);
  if (include("commands"))
    for (const command of Object.keys(commands) as CommandName[]) {
      if (command === "duplicate" && !canSavePage(active?.url ?? "")) continue;
      if (command === "reader" && (!active || active.pdf || !canSavePage(active.url))) continue;
      const [name, keywords] = commands[command];
      let title: string = name;
      if (command === "pin" && active?.pinned) title = "取消固定当前标签";
      if (command === "mute" && active?.muted) title = "取消当前标签静音";
      if (command === "reader" && active?.reader) title = "退出阅读模式";
      add(
        { kind: "commands", key: "command:" + command, title, command, detail: "浏览器操作" },
        score(title, keywords),
      );
    }
  // SQLite 已按正文、标签与笔记搜索并分页，不在此处二次过滤摘要。
  if (include("reading"))
    for (const row of data.articles) {
      add(
        {
          kind: "reading",
          key: "article:" + row.id,
          id: row.id,
          url: row.url,
          title: row.title,
          detail: row.preview,
        },
        0,
      );
    }
  if (include("downloads"))
    for (const job of data.downloads) {
      const labels: Record<string, string> = {
        "in-progress": "下载中",
        completed: "已完成",
        cancelled: "已取消",
        failed: "失败",
        interrupted: "中断",
      };
      const state = job.paused ? "已暂停" : labels[job.state] || job.state;
      const origin = canSavePage(job.url) ? new URL(job.url).host : "";
      add(
        {
          kind: "downloads",
          key: "download:" + job.id,
          job,
          title: job.filename || job.savePath || "下载文件",
          detail: [state, origin, job.savePath].filter(Boolean).join(" · "),
        },
        0,
      );
    }
  for (const key of sources) groups[key].sort((a, b) => ranks.get(a.key)! - ranks.get(b.key)!);
  return groups;
}
