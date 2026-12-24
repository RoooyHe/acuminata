// 网页常用站点以及已启用视频包的入口。
//
// 渲染在外壳渲染层里（站点视图在 url 为空时是隐藏的），所以内核不用动。

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  Bookmark,
  Download,
  History,
  Library,
  Orbit,
  ArrowUpRight,
  Eye,
  EyeOff,
} from "lucide-react";
import { Button } from "./ui/button";
import * as S from "../styles";
import { api, fire, useAdapterPackages } from "../api";
import { useBrowser, useUi } from "../store";
import { Input } from "./ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "./ui/select";
import {
  newTabTiles,
  destination,
  ENGINE_KEY,
  SEARCH_ENGINES,
  type SearchEngineId,
} from "./newtab-model";

const shortcuts = [
  ["bookmarks", "书签", Bookmark, "text-[#b9b6ff]"],
  ["browser-history", "历史记录", History, "text-[#97cffa]"],
  ["downloads", "下载", Download, "text-[#95decb]"],
  ["works", "作品库", Library, "text-[#edc5a4]"],
] as const;

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), 60000 - (now.getTime() % 60000));
    return () => clearTimeout(timer);
  }, [now]);
  return (
    <div className="text-center">
      <time className="block text-[clamp(64px,12vh,108px)] font-extralight tabular-nums leading-none tracking-[-0.055em] pr-[0.055em]">
        {now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
      </time>
      <div className="mt-3 text-[13px] tracking-[.14em] text-silver">
        {now.toLocaleDateString("zh-CN", { month: "long", day: "numeric" })}
        <span aria-hidden="true" className="mx-2 text-muted-foreground">
          ·
        </span>
        {now.toLocaleDateString("zh-CN", { weekday: "long" })}
      </div>
    </div>
  );
}

// 两组曲线共用相同的控制点序列，在不同窗口尺寸下保持连续。
const waves = (
  <svg
    aria-hidden="true"
    className="pointer-events-none absolute inset-x-0 bottom-0 w-full h-[46%]"
    viewBox="0 0 1440 320"
    preserveAspectRatio="none"
    fill="none"
    strokeWidth="0.85"
  >
    {Array.from({ length: 48 }, (_, i) => {
      const t = i / 47;
      return (
        <path
          key={i}
          stroke="#8885fa"
          opacity={0.64 - t * 0.52}
          d={`M -20 ${40 + 270 * t} C 310 ${-22 + 310 * t} 425 ${390 - 290 * t} 845 ${182 + 35 * t} S 1210 ${15 + 360 * t} 1460 ${108 + 70 * t}`}
        />
      );
    })}
    {Array.from({ length: 42 }, (_, i) => {
      const t = i / 41;
      return (
        <path
          key={i}
          stroke="#78bdf4"
          opacity={0.5 - t * 0.41}
          d={`M -20 ${138 + 60 * t} C 320 ${375 - 410 * t} 640 ${48 + 310 * t} 912 ${176 + 75 * t} S 1250 ${55 + 340 * t} 1460 ${20 + 215 * t}`}
        />
      );
    })}
  </svg>
);

export function NewTabPage() {
  const mode = useBrowser((s) => s.mode);
  const activeTabId = useBrowser((s) => s.activeTabId);
  const tabs = useBrowser((s) => s.tabs);
  const active = tabs.find((t) => t.id === activeTabId);
  const profileId = useBrowser((s) => s.profileId);
  const visible = mode === "browser" && !!active && !active.url;
  const { data: packages = [] } = useAdapterPackages();
  const videoPackages = packages.filter(
    (pkg) => pkg.enabled && pkg.capabilities?.some((cap) => cap.id === "playerTakeover"),
  );
  const { data: playback = [] } = useQuery({
    queryKey: ["continueWatching", profileId, activeTabId],
    queryFn: () => api.getContinueWatching(),
    enabled: visible && videoPackages.length > 0,
  });
  const [minimal, setMinimal] = useState(() => localStorage.getItem("newtab.minimal") === "1");
  const [query, setQuery] = useState("");
  // 换标签页就是换一页：上一个标签页里敲的词不该留在这一页的搜索框里。
  useEffect(() => setQuery(""), [activeTabId]);
  const [engine, setEngine] = useState<SearchEngineId>(() => {
    const saved = localStorage.getItem(ENGINE_KEY);
    return SEARCH_ENGINES.some((e) => e.id === saved) ? (saved as SearchEngineId) : "yandex";
  });
  const { data: recent = [] } = useQuery({
    queryKey: ["browserHistory", profileId, activeTabId],
    queryFn: () => api.getBrowserHistory(),
    enabled: visible,
  });

  if (!visible) return null;
  const tiles = newTabTiles(recent);

  return (
    <div
      id="newtab"
      className="relative isolate flex-1 min-h-0 overflow-y-auto [color-scheme:dark] [scrollbar-width:thin]"
    >
      <div className="relative min-h-full flex flex-col items-center px-10 pt-[clamp(18px,calc(25vh-100px),200px)] pb-16 [@media(max-height:580px)]:pb-10">
        {!minimal && <div className="absolute inset-0 -z-10">{waves}</div>}
        <Clock />
        <form
          id="newtabSearchForm"
          className="mt-[clamp(22px,5vh,48px)] w-full max-w-[620px] h-14 flex items-center gap-3 px-3 rounded-lg bg-[#121319] border border-[#343640] focus-within:border-iris/80 transition-colors"
          onSubmit={(event) => {
            event.preventDefault();
            const input = event.currentTarget.elements.namedItem("q") as HTMLInputElement;
            const url = destination(input.value, engine);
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
              setEngine(id as SearchEngineId);
              localStorage.setItem(ENGINE_KEY, id);
            }}
          >
            <SelectTrigger
              id="newtabEngine"
              size="sm"
              className="border-transparent px-1 text-silver hover:text-white"
              aria-label="搜索引擎"
              title="切换搜索引擎"
            >
              {SEARCH_ENGINES.find((e) => e.id === engine)?.name}
            </SelectTrigger>
            <SelectContent
              position="popper"
              align="start"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                document.getElementById("newtabSearch")?.focus();
              }}
            >
              {SEARCH_ENGINES.map((e) => (
                <SelectItem key={e.id} value={e.id} data-engine={e.id}>
                  {e.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="h-5 w-px bg-[#363842]" />
          <Input
            id="newtabSearch"
            name="q"
            className="flex-1 border-0 px-0 md:text-[15px] placeholder:text-[#9298a8]"
            aria-label="搜索或输入网址"
            placeholder="搜索或输入网址"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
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
        {!minimal && (
          <>
            <nav
              aria-label="快捷访问"
              className="flex justify-center gap-5 mt-7 mb-6 [@media(max-height:580px)]:my-4"
            >
              {shortcuts.map(([panel, label, Icon, color]) => (
                <button
                  type="button"
                  key={panel}
                  className="group w-[72px] flex flex-col items-center gap-2 text-xs text-silver hover:text-white cursor-pointer"
                  onClick={() => {
                    useUi.getState().setPanel(panel);
                    fire(api.setBrowserMode("settings"));
                  }}
                >
                  <span className="grid size-12 [@media(max-height:580px)]:size-10 place-items-center border border-border rounded-lg bg-surface transition-colors group-hover:border-iris/60">
                    <Icon className={color} size={21} strokeWidth={1.65} />
                  </span>
                  {label}
                </button>
              ))}
            </nav>
            <div className="w-full max-w-[620px]">
              {videoPackages.length > 0 && (
                <section className="mb-3 space-y-3 rounded-lg border bg-chrome p-3">
                  <nav className="flex flex-wrap gap-2" aria-label="视频">
                    {(
                      [
                        { panel: "center", label: "全站数据中心" },
                        { panel: "candidates", label: "候选与推荐" },
                      ] as const
                    ).map(({ panel, label }) => (
                      <button
                        key={panel}
                        type="button"
                        className="cursor-pointer hover:border-iris rounded border border-border px-3 py-1.5 text-xs text-silver"
                        onClick={() => {
                          useUi.getState().setPanel(panel);
                          fire(api.setBrowserMode("settings"));
                        }}
                      >
                        {label}
                      </button>
                    ))}
                    {videoPackages.map(
                      (pkg) =>
                        pkg.sites?.[0] && (
                          <button
                            key={pkg.file}
                            type="button"
                            className="cursor-pointer hover:border-iris rounded border border-border px-3 py-1.5 text-xs text-silver"
                            onClick={() => fire(api.navigateBrowser(`https://${pkg.openDomains?.[pkg.sites[0]] ?? pkg.sites[0]}/`))}
                          >
                            {pkg.name}
                          </button>
                        ),
                    )}
                  </nav>
                  {playback.length > 0 && <h2 className="text-xs text-silver">继续观看</h2>}
                  {playback.map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      className="flex w-full justify-between gap-3 cursor-pointer hover:border-iris rounded border border-border px-3 py-2 text-left text-sm"
                      onClick={() => fire(api.navigateBrowser(entry.url))}
                    >
                      <span className="truncate">{entry.title}</span>
                      <span className="font-mono text-muted-foreground">
                        {Math.floor(entry.position / 60)}:
                        {String(Math.floor(entry.position % 60)).padStart(2, "0")}
                      </span>
                    </button>
                  ))}
                </section>
              )}
              {tiles.length > 0 && (
                <div aria-label="常用站点" className="grid grid-cols-3 gap-2">
                  {tiles.map(({ url, host }) => (
                    <button
                      key={url}
                      type="button"
                      title={url}
                      className="newtab-tile flex items-center justify-between gap-2 p-3 border border-border rounded bg-chrome text-xs text-silver cursor-pointer hover:border-iris/60 hover:text-white"
                      onClick={() => fire(api.openUrl(url))}
                    >
                      <span className="truncate">{host}</span>
                      <ArrowUpRight size={14} className="shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
        <footer className="absolute inset-x-5 bottom-4 [@media(max-height:580px)]:bottom-1 flex items-center justify-between text-silver">
          <span className="flex items-center gap-2 text-[11px] font-medium tracking-[.18em]">
            <Orbit className="size-4 text-iris" />
            ACUMINATA
          </span>
          <Button
            variant="outline"
            size="icon"
            className={S.iconButton}
            aria-label="极简模式"
            aria-pressed={minimal}
            title={minimal ? "显示背景和快捷访问" : "只显示时钟和搜索"}
            onClick={() => {
              localStorage.setItem("newtab.minimal", minimal ? "0" : "1");
              setMinimal(!minimal);
            }}
          >
            {minimal ? <Eye /> : <EyeOff />}
          </Button>
        </footer>
      </div>
    </div>
  );
}
