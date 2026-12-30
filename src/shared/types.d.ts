export type BrowserMode = "browser" | "settings";

export interface BrowserTabState {
  group?: string;
  folded?: boolean;
  /** Equal to the owning WebContents.id. */
  id: number;
  title: string;
  url: string;
  isLoading: boolean;
  pinned: boolean;
  muted: boolean;
  audible: boolean;
  zoom: number;
  sleeping?: boolean;
  pdf?: boolean;
  reader?: {
    text: string;
    translated?: string;
    language?: string;
    pending?: boolean;
    error?: string;
    truncated?: boolean;
  };
  find?: { current: number; total: number };
  canGoBack: boolean;
  canGoForward: boolean;
  error: string;
  /** 这一页认下的包调用了哪些能力（评分等）。 */
  capabilities?: string[];
  packageName?: string;
  playbackState?: "" | "active" | "fallback";
  /** 当前访问的记录 id（评分写在这条访问上）。 */
  recordId?: string | null;
  /** 当前访问的评分（0 = 未评分）。 */
  rating?: number;
  /** 打完分做什么：stay / close / back（包的评分能力配的）。 */
  ratingAfter?: string;
}

export interface RatingOverlayState {
  tabId: number;
  recordId: string;
  rating: number;
}

export interface BrowserState {
  splits?: import("./tab-workspace").SplitView[];
  split?: import("./tab-workspace").SplitView;
  preferences: import("./browser-preferences").BrowserPreferences;
  mode: BrowserMode;
  activeTabId: number;
  profileId: string;
  /** In display order. Always contains activeTabId. */
  tabs: BrowserTabState[];
}

export interface WatchlistEntry {
  domain: string;
  label: string;
  color: string;
  regexFilter?: string;
  regexTarget?: string;
}

/** 一条 collect 规则：选择器与属性都是有序备选，第一个命中的胜出。 */
export interface AdapterCollectRule {
  field: string;
  selector: string | string[];
  attr: string | string[];
  many?: boolean;
}

/** 原生播放接管规则；选择器无效时整组规则降级并报告适配器告警。 */
export interface AdapterPlayback {
  hide?: string | string[];
  mount?: string | string[];
}

/** 一个适配器 = 一个 JSON 文件 = 一个平台（docs/adapters/template.md）。 */
export interface Adapter {
  name?: string;
  /** 来源文件名；`loadAdapters()` 给每个适配器标上，回传的采集字段就按它分组。 */
  file?: string;
  detect?: { pageGlobal?: string };
  collect?: AdapterCollectRule[];
  parse?: Record<string, { from: string[]; regex: string }>;
  playback?: AdapterPlayback;
}

/** 采集字段按适配器文件名分组（同一个页面可能对上不止一种格式）。 */
export type PageFields = Record<string, Record<string, string | string[] | null>>;

export interface HistoryRecord {
  id: string;
  url: string;
  title: string;
  domain: string | null;
  matchedRule: string;
  tabId: number;
  timestamp: number;
  pinned?: number;
  score?: number | null;
  /** 用户打的星：1–5，0 = 未评分。 */
  rating?: number;
  favIconUrl?: string;
  description?: string;
  ogImage?: string;
  dwellTime?: number;
  edition?: string;
  createdAt?: number;
  updatedAt?: number;
  /** 页面自己报出的平台身份（内联脚本里的 `var maccms=`）；检测只看它。 */
  pageSignature?: string[];
  /** 适配器在这个页面上 collect 抽到的字段，按适配器文件名分组。 */
  pageFields?: PageFields;
}
