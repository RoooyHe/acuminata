import { useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { cn } from "cn";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  ChevronDown,
  Download,
  Globe,
  History,
  Library,
  Play,
  X,
} from "lucide-react";
import logoUrl from "../../../build/icon.png";
import { Button } from "./ui/button";
import * as S from "../styles";
import { api, fire, useAdapterPackages, type AdapterPackage, type PlaybackEntry } from "../api";
import { useBrowser, useUi, type Panel } from "../store";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "./ui/select";
import { newTabTiles, destination, selectedEngine, SEARCH_ENGINES } from "./newtab-model";
import { NewTabOptions, useNewTabOptions } from "../features/browser/NewTabOptions";

const shortcuts = [
  ["bookmarks", "书签", Bookmark],
  ["reading", "稍后读", BookOpen],
  ["browser-history", "网页历史", History],
  ["downloads", "下载", Download],
  ["works", "作品库", Library],
] as const;

function openPanel(panel: Panel) {
  const ui = useUi.getState();
  if (panel === "reading") ui.openReading(null);
  else ui.setPanel(panel);
  fire(api.setBrowserMode("settings"));
}

function Clock({ compact }: { compact: boolean }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60000 - (now.getTime() % 60000));
    return () => clearTimeout(timer);
  }, [now]);
  return (
    <div
      className={cn(
        "mb-[clamp(18px,4vh,36px)] text-center justify-center gap-4",
        compact && "[@media(max-height:620px)]:flex [@media(max-height:620px)]:mb-3",
      )}
    >
      <time
        className={cn(
          "block text-[clamp(52px,10vh,88px)] font-extralight tabular-nums leading-none tracking-[-0.035em]",
          compact && "[@media(max-height:620px)]:text-[32px]",
        )}
      >
        {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
      </time>
      <div className="mt-2 text-[13px] tracking-[.08em] text-silver">
        {now.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}
        <span aria-hidden="true" className="mx-2 text-muted-foreground">
          ·
        </span>
        {now.toLocaleDateString("zh-CN", { weekday: "long" })}
      </div>
    </div>
  );
}

// 曲线随窗口拉伸，线宽保持不变，避免在宽屏上被压成几乎不可见的细线。
const waves = (
  <svg
    aria-hidden="true"
    className="h-full w-full"
    viewBox="0 0 1440 320"
    preserveAspectRatio="none"
    fill="none"
    strokeWidth="1"
  >
    {Array.from({ length: 30 }, (_, i) => {
      const t = i / 29;
      return (
        <path
          key={i}
          vectorEffect="non-scaling-stroke"
          stroke="#8885fa"
          opacity={0.64 - t * 0.52}
          d={`M -20 ${40 + 270 * t} C 310 ${-22 + 310 * t} 425 ${390 - 290 * t} 845 ${182 + 35 * t} S 1210 ${15 + 360 * t} 1460 ${108 + 70 * t}`}
        />
      );
    })}
    {Array.from({ length: 26 }, (_, i) => {
      const t = i / 25;
      return (
        <path
          key={i}
          vectorEffect="non-scaling-stroke"
          stroke="#78bdf4"
          opacity={0.5 - t * 0.41}
          d={`M -20 ${138 + 60 * t} C 320 ${375 - 410 * t} 640 ${48 + 310 * t} 912 ${176 + 75 * t} S 1250 ${55 + 340 * t} 1460 ${20 + 215 * t}`}
        />
      );
    })}
  </svg>
);

function SearchBox({ query, setQuery }: { query: string; setQuery: (value: string) => void }) {
  const profileId = useBrowser((s) => s.profileId);
  const prefs = useBrowser((s) => s.preferences);
  const engine = selectedEngine(prefs, profileId);
  const engines = [...SEARCH_ENGINES, ...prefs.engines];
  const engineName = engines.find((e) => e.id === engine)?.name;
  return (
    <form
      id="newtabSearchForm"
      className="w-full h-[52px] [@media(max-height:580px)]:h-12 flex items-center gap-3 px-3 rounded-lg bg-chrome border border-border hover:border-muted-foreground/60 focus-within:border-iris/80 transition-colors"
      onSubmit={(event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem("q") as HTMLInputElement;
        const url = destination(input.value, engine, prefs.engines);
        if (url)
          api
            .navigateBrowser(url)
            .catch(() =>
              useUi.getState().notify("无法打开该地址，请检查网址或使用 HTTP、HTTPS", "error"),
            );
      }}
    >
      <Select
        value={engine}
        onValueChange={(id) => {
          api
            .setBrowserPreferences(profileId, { ...prefs, engine: id })
            .catch(() => useUi.getState().notify("保存引擎失败", "error"));
        }}
      >
        <SelectTrigger
          id="newtabEngine"
          size="sm"
          className="max-w-40 min-w-0 shrink-0 border-transparent px-1.5 text-silver hover:text-foreground"
          aria-label="搜索引擎"
          title={"切换搜索引擎 · " + engineName}
        >
          <span className="truncate">{engineName}</span>
        </SelectTrigger>
        <SelectContent
          position="popper"
          align="start"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.getElementById("newtabSearch")?.focus();
          }}
        >
          {engines.map((e) => (
            <SelectItem key={e.id} value={e.id} data-engine={e.id} className="max-w-80 break-all">
              {e.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="h-4 w-px bg-border" />
      <Input
        id="newtabSearch"
        name="q"
        className="flex-1 border-0 px-0 text-sm md:text-[15px] placeholder:text-muted-foreground"
        aria-label="搜索或输入网址"
        placeholder="搜索或输入网址"
        autoComplete="off"
        spellCheck={false}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query && (
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          className={S.iconButton}
          aria-label="清空搜索内容"
          onClick={() => {
            setQuery("");
            document.getElementById("newtabSearch")?.focus();
          }}
        >
          <X />
        </Button>
      )}
      <Button
        variant="outline"
        type="submit"
        size="icon"
        className={S.iconButton}
        aria-label="前往"
      >
        <ArrowRight className="size-5 text-iris" />
      </Button>
    </form>
  );
}

function QuickLinks() {
  return (
    <nav
      aria-label="快捷访问"
      className="mt-4 flex justify-center gap-2 [@media(max-height:580px)]:mt-2"
    >
      {shortcuts.map(([panel, label, Icon]) => (
        <Button
          type="button"
          key={panel}
          variant="outline"
          size="sm"
          className="gap-2 border-transparent font-normal text-[13px] hover:border-border hover:text-iris"
          onClick={() => openPanel(panel)}
        >
          <Icon />
          {label}
        </Button>
      ))}
    </nav>
  );
}

function StartList<T>({
  title,
  entries,
  limit,
  render,
  columns,
}: {
  title: string;
  entries: T[];
  limit: number;
  render: (entry: T) => ReactNode;
  columns: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!entries.length) return null;
  return (
    <section aria-label={title} className="mt-5 [@media(max-height:620px)]:mt-2">
      <div className="mb-2 [@media(max-height:620px)]:mb-1 flex h-6 items-center justify-between">
        <h2 className="text-xs text-silver">{title}</h2>
        {entries.length > limit && (
          <Button
            variant="outline"
            size="xs"
            className={S.barAction}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? "收起" : "查看全部（" + entries.length + "）"}
            <ChevronDown className={expanded ? "rotate-180" : ""} />
          </Button>
        )}
      </div>
      <div className={cn("grid gap-2", columns)}>
        {(expanded ? entries : entries.slice(0, limit)).map(render)}
      </div>
    </section>
  );
}

function VideoLinks({
  packages,
  playback,
}: {
  packages: AdapterPackage[];
  playback: PlaybackEntry[];
}) {
  return (
    <>
      <StartList
        title="继续观看"
        entries={playback}
        limit={2}
        columns="grid-cols-2"
        render={(entry) => (
          <Button
            variant="outline"
            key={entry.key}
            className="min-w-0 h-10 [@media(max-height:620px)]:h-9 justify-start text-[13px] font-normal"
            title={entry.title}
            onClick={() => fire(api.navigateBrowser(entry.url))}
          >
            <Play className="size-3.5 text-iris" />
            <span className="truncate">{entry.title || entry.url}</span>
            <span className="ml-auto font-mono text-xs text-muted-foreground">
              {Math.floor(entry.position / 60)}:
              {String(Math.floor(entry.position % 60)).padStart(2, "0")}
            </span>
          </Button>
        )}
      />
      <nav
        aria-label="视频"
        className="mt-4 pt-3 [@media(max-height:620px)]:mt-2 [@media(max-height:620px)]:pt-2 border-t flex flex-wrap items-center gap-1"
      >
        <span className="mr-2 text-xs text-muted-foreground">视频</span>
        <Button
          variant="outline"
          size="xs"
          className={S.barAction}
          onClick={() => openPanel("center")}
        >
          全站数据中心
        </Button>
        <Button
          variant="outline"
          size="xs"
          className={S.barAction}
          onClick={() => openPanel("candidates")}
        >
          候选与推荐
        </Button>
        {packages.map((pkg) => {
          const site = pkg.sites?.[0];
          if (!site) return null;
          const url = "https://" + (pkg.openDomains?.[site] ?? site) + "/";
          return (
            <Button
              key={pkg.file}
              variant="outline"
              size="xs"
              title={url}
              className={cn(S.barAction, "max-w-52")}
              onClick={() => fire(api.navigateBrowser(url))}
            >
              <span className="truncate">{pkg.name}</span>
              <ArrowUpRight />
            </Button>
          );
        })}
      </nav>
    </>
  );
}

export function NewTabPage() {
  const mode = useBrowser((s) => s.mode);
  const activeTabId = useBrowser((s) => s.activeTabId);
  const blank = useBrowser((s) => s.tabs.find((t) => t.id === s.activeTabId)?.url === "");
  const profileId = useBrowser((s) => s.profileId);
  const visible = mode === "browser" && blank;
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [activeTabId]);
  const options = useNewTabOptions(profileId);
  const { layout } = options;
  const showSites = !layout.minimal && layout.sites;
  const { data: packages = [] } = useAdapterPackages();
  const videoPackages = packages.filter(
    (pkg) => pkg.enabled && pkg.capabilities?.some((cap) => cap.id === "playerTakeover"),
  );
  const showVideo = !layout.minimal && layout.video && videoPackages.length > 0;
  const { data: playback = [] } = useQuery({
    queryKey: ["continueWatching", profileId, activeTabId],
    queryFn: () => api.getContinueWatching(),
    enabled: visible && showVideo,
  });
  const { data: recent = [] } = useQuery({
    queryKey: ["browserHistory", profileId, activeTabId],
    queryFn: () => api.getBrowserHistory(),
    enabled: visible && showSites,
  });

  if (!visible) return null;
  const tiles = showSites ? newTabTiles(recent) : [];
  const hasContent = showVideo || tiles.length > 0;
  return (
    <div
      id="newtab"
      key={activeTabId}
      className="group/start relative isolate flex flex-col flex-1 min-h-0 [color-scheme:dark]"
    >
      {!layout.minimal && layout.waves && (
        <div
          aria-hidden
          className={cn(
            "absolute bottom-0 inset-x-0 -z-10 pointer-events-none",
            hasContent
              ? "h-[clamp(6rem,50%_-_12rem,32%)] group-has-[section_[aria-expanded=true]]/start:max-h-[max(6rem,50%_-_19rem)] opacity-35 [@media(min-height:760px)]:opacity-60 [@media(min-height:900px)]:opacity-80"
              : "h-[32%] opacity-75",
          )}
        >
          {waves}
        </div>
      )}
      <main className="min-h-0 flex-1 overflow-y-auto px-8 [scrollbar-width:thin]">
        <div
          className={cn(
            "mx-auto w-full max-w-[640px] min-h-full flex flex-col justify-center pt-5",
            hasContent ? "pb-5 [@media(max-height:620px)]:py-2" : "pb-[clamp(32px,9vh,110px)]",
          )}
        >
          {(layout.minimal || layout.clock) && <Clock compact={hasContent} />}
          <SearchBox query={query} setQuery={setQuery} />
          {!layout.minimal && layout.shortcuts && <QuickLinks />}
          <StartList
            title="常用站点"
            entries={tiles}
            limit={showVideo && playback.length ? 3 : 6}
            columns="grid-cols-3"
            render={({ url, host }) => (
              <button
                key={url}
                type="button"
                title={url}
                className="newtab-tile group flex items-center h-10 [@media(max-height:620px)]:h-9 min-w-0 gap-2 px-3 border rounded cursor-pointer text-[13px] text-silver hover:border-iris/60 hover:text-foreground focus-visible:outline-iris"
                onClick={() => fire(api.openUrl(url))}
              >
                <Globe className="size-3.5 shrink-0 text-muted-foreground group-hover:text-iris" />
                <span className="truncate">{host}</span>
                <ArrowUpRight className="size-3.5 shrink-0 ml-auto opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" />
              </button>
            )}
          />
          {showVideo && <VideoLinks packages={videoPackages} playback={playback} />}
        </div>
      </main>
      <footer className="flex items-center justify-between px-5 h-14 [@media(max-height:580px)]:h-11 shrink-0">
        <span className="flex items-center gap-2 text-[11px] tracking-[.16em] text-silver">
          <img src={logoUrl} alt="" className="size-4" /> ACUMINATA
        </span>
        <NewTabOptions {...options} />
      </footer>
    </div>
  );
}
