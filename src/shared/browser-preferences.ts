export const builtInEngines = [
  { id: "yandex", name: "Yandex", template: "https://yandex.com/search/?text=%s" },
  { id: "google", name: "Google", template: "https://www.google.com/search?q=%s" },
  { id: "bing", name: "Bing", template: "https://www.bing.com/search?q=%s" },
] as const;
export type SearchEngine = { id: string; name: string; template: string };

export const shortcuts = {
  t: ["新建标签页", "Ctrl+T"],
  w: ["关闭标签页", "Ctrl+W"],
  reopen: ["恢复标签页", "Ctrl+Shift+T"],
  tabs: ["搜索标签页", "Ctrl+Shift+A"],
  quick: ["快速查找", "Ctrl+K"],
  l: ["地址栏", "Ctrl+L"],
  f: ["页内查找", "Ctrl+F"],
  h: ["网页历史", "Ctrl+H"],
  j: ["下载", "Ctrl+J"],
  bookmark: ["收藏网页", "Ctrl+D"],
  bookmarks: ["书签管理", "Ctrl+Shift+O"],
  private: ["隐私窗口", "Ctrl+Shift+N"],
  reader: ["阅读模式", "Ctrl+Shift+R"],
  print: ["打印网页", "Ctrl+P"],
  openPdf: ["打开 PDF", "Ctrl+O"],
  savePdf: ["保存为 PDF", "Ctrl+Shift+P"],
  reload: ["刷新", "Ctrl+R"],
} as const;
export type Shortcut = keyof typeof shortcuts;
export const shortcutNames = Object.keys(shortcuts) as Shortcut[];
export const gestureActions = {
  back: "后退",
  forward: "前进",
  reload: "刷新",
  t: "新建标签页",
  w: "关闭标签页",
  reopen: "恢复标签页",
  tab: "下一标签页",
  previous: "上一标签页",
  none: "无",
} as const;
export const directions = { left: "向左", right: "向右", up: "向上", down: "向下" } as const;
export type Direction = keyof typeof directions;
export type BrowserPreferences = {
  engines: SearchEngine[];
  engine: string;
  sleepMinutes: number;
  gestures: boolean;
  directions: Record<Direction, keyof typeof gestureActions>;
  keys: Partial<Record<Shortcut, string>>;
};
export const defaultPreferences: BrowserPreferences = {
  engines: [],
  engine: "",
  sleepMinutes: 0,
  gestures: false,
  directions: { left: "back", right: "forward", up: "t", down: "reload" },
  keys: {},
};
export function shortcutFor(prefs: BrowserPreferences, key: Shortcut) {
  return prefs.keys[key] ?? shortcuts[key][1];
}
export function validSearchTemplate(raw: string) {
  if (!/^https:\/\/[^/?#\s]+[/?]/i.test(raw) || raw.split("%s").length !== 2 || /[\s\\]/.test(raw))
    return false;
  try {
    const url = new URL(raw.replace("%s", "first"));
    const other = new URL(raw.replace("%s", "second"));
    return (
      !url.username &&
      !url.password &&
      url.origin === other.origin &&
      (url.pathname !== other.pathname || url.search !== other.search)
    );
  } catch {
    return false;
  }
}
export function checkPreferences(prefs: BrowserPreferences) {
  const bindings = new Set<string>();
  for (const key of shortcutNames) {
    const chord = shortcutFor(prefs, key);
    if (!/^Ctrl\+(Shift\+)?[A-Z]$/.test(chord) || /^Ctrl\+[ACVXYZ]$/.test(chord))
      return "请使用 Ctrl 或 Ctrl+Shift 加字母，保留常用编辑快捷键";
    if (bindings.has(chord)) return chord + " 已绑定其他操作";
    bindings.add(chord);
  }
  const engines = [...builtInEngines, ...prefs.engines];
  if (
    new Set(engines.map((e) => e.id)).size !== engines.length ||
    new Set(engines.map((e) => e.name.trim().toLowerCase())).size !== engines.length
  )
    return "搜索引擎名称不能重复";
  if (prefs.engine && !engines.some((e) => e.id === prefs.engine)) return "请选择可用的搜索引擎";
  if (prefs.engines.some((e) => !validSearchTemplate(e.template)))
    return "请使用 HTTPS 地址，并在路径或查询参数中放置一个 %s";
  return "";
}
