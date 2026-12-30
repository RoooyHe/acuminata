// 浏览器外壳：标签页栏 + 导航栏 + 地址栏。
//
// DOM 的 id 与 class 与旧的实现一一对应（冒烟测试按它们找元素）：换掉它们
// 就等于换掉测试契约。

import { useEffect, useRef, useState } from "react";
import * as S from "../styles";
import { cn } from "cn";
import {
  ArrowLeft,
  ArrowRight,
  CircleUser,
  Command,
  Bookmark,
  BookOpen,
  Download,
  Globe,
  Ellipsis,
  X,
  Search,
  Layers,
  ArrowLeftRight,
  VenetianMask,
  RotateCw,
  Settings,
  Star,
} from "lucide-react";
import { Button } from "./ui/button";
import { api, fire, invalidateQueries, useBookmarks, useDownloads, useProfiles } from "../api";
import { useBrowser, useUi } from "../store";
import type { BrowserTabState } from "../../shared/types";
import { destination, selectedEngine } from "./newtab-model";
import { useQuery } from "@tanstack/react-query";
import { TabStrip } from "../features/browser/TabStrip";
import { minSplit, maxSplit } from "../../shared/tab-workspace";
import { PageTools } from "../features/browser/PageTools";
import { shortcutFor } from "../../shared/browser-preferences";
import { FindBar } from "../features/browser/FindBar";
import { suggestions, type Suggestion } from "../features/browser/suggestions";

function scrollAcross(event: React.WheelEvent<HTMLDivElement>) {
  if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY;
}

export function BrowserChrome({ privateWindow = false }: { privateWindow?: boolean }) {
  const { data: downloads = [] } = useDownloads(!privateWindow);
  const downloading = downloads.some((d) => d.state === "in-progress");
  const addressRef = useRef<HTMLInputElement>(null);

  const mode = useBrowser((s) => s.mode);
  const split = useBrowser((s) => s.split);
  const preferences = useBrowser((s) => s.preferences);
  const activeTabId = useBrowser((s) => s.activeTabId);
  const tabs = useBrowser((s) => s.tabs);
  const active = tabs.find((t) => t.id === activeTabId);
  const blank = active?.url === "";
  useEffect(() => {
    if (mode === "browser" && blank) addressRef.current?.focus();
  }, [activeTabId, mode, blank]);
  const [address, setAddress] = useState("");
  const [navError, setNavError] = useState("");
  useEffect(() => {
    const report = (event: Event) => setNavError((event as CustomEvent).detail);
    window.addEventListener("browser-tool-error", report);
    return () => window.removeEventListener("browser-tool-error", report);
  }, []);
  const editing = useRef(false);
  const activeUrl = active?.pdf ? active.title : active?.url || "";
  const [bar, setBar] = useState<"tools" | "find" | "profiles" | null>(null);
  const toolsRef = useRef<HTMLButtonElement>(null);
  const profilesRef = useRef<HTMLButtonElement>(null);
  const canFind = mode === "browser" && !!activeUrl && !active?.reader;
  const [search, setSearch] = useState<"tabs" | "local" | null>(null);
  const [selection, setSelection] = useState(-1);
  const profileId = useBrowser((s) => s.profileId);
  const { data: bookmarks = [] } = useBookmarks(!privateWindow);
  const { data: history = [] } = useQuery({
    queryKey: ["browserHistory", profileId, "address"],
    queryFn: () => api.getBrowserHistory(),
    enabled: !privateWindow && search === "local",
  });
  const choices = search
    ? suggestions(address, search === "tabs", activeTabId, tabs, bookmarks, history)
    : [];
  const selected = choices[selection];
  function choose(item: Suggestion) {
    setSearch(null);
    editing.current = false;
    addressRef.current?.blur();
    fire(item.tabId ? api.activateBrowserTab(item.tabId) : api.navigateBrowser(item.url));
  }
  function focusAddress(tabsOnly: boolean) {
    setBar(null);
    setSearch(tabsOnly ? "tabs" : null);
    setSelection(tabsOnly ? 0 : -1);
    editing.current = tabsOnly;
    setAddress(tabsOnly ? "" : activeUrl);
    addressRef.current?.focus();
    requestAnimationFrame(() => addressRef.current?.select());
  }
  function openFind() {
    if (!canFind) return;
    addressRef.current?.blur();
    setSearch(null);
    setBar("find");
    document.querySelector<HTMLInputElement>("#browserFindInput")?.select();
  }
  useEffect(() => {
    function focus(event: Event) {
      const key = (event as CustomEvent).detail;
      if (key === "f") openFind();
      else focusAddress(key === "tabs");
    }
    window.addEventListener("chrome-focus", focus);
    return () => window.removeEventListener("chrome-focus", focus);
  }, [mode, activeUrl, !!active?.reader]);
  useEffect(() => {
    setBar(null);
  }, [mode, activeUrl, activeTabId, !!active?.reader]);
  useEffect(() => {
    document
      .getElementById("address-option-" + selection)
      ?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [selection, search, address]);
  useEffect(() => {
    editing.current = false;
    setSearch(null);
    setAddress("");
    setNavError("");
  }, [activeTabId]);
  useEffect(() => {
    if (!editing.current) setAddress(activeUrl);
  }, [activeUrl, activeTabId]);

  return (
    <header
      id="browserChrome"
      className={S.chrome}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || (bar !== "tools" && bar !== "profiles")) return;
        event.stopPropagation();
        setBar(null);
        (bar === "tools" ? toolsRef : profilesRef).current?.focus();
      }}
    >
      <TabStrip onSearch={() => focusAddress(true)} />
      <div id="browserToolbar" aria-label="浏览器工具栏" className={S.toolbarRow}>
        <Button
          variant="outline"
          size="icon"
          className={S.iconButton}
          type="button"
          id="browserBack"
          aria-label="后退"
          title="后退"
          disabled={!active || !active.canGoBack}
          onClick={() => fire(api.browserAction("back"))}
        >
          <ArrowLeft />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className={S.iconButton}
          type="button"
          id="browserForward"
          aria-label="前进"
          title="前进"
          disabled={!active?.canGoForward}
          onClick={() => fire(api.browserAction("forward"))}
        >
          <ArrowRight />
        </Button>
        <Button
          variant="outline"
          size="icon"
          className={S.iconButton}
          type="button"
          id="browserReload"
          aria-label="刷新"
          title="刷新"
          disabled={!active || !active.url}
          onClick={() => fire(api.browserAction("reload"))}
        >
          <RotateCw />
        </Button>
        <form
          id="browserAddressForm"
          className={S.addressForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (selected) return choose(selected);
            if (search === "tabs") return;
            setSearch(null);
            // 读输入框当前的值，不读 React 的 state：state 是异步更新的，
            // 刚敲完就回车时它还是旧值（外部程序设值也一样）。
            const input = event.currentTarget.elements.namedItem(
              "address",
            ) as HTMLInputElement | null;
            editing.current = false;
            setNavError("");
            const url = destination(
              input ? input.value : address,
              selectedEngine(preferences, profileId),
              preferences.engines,
            );
            if (!url) return;
            api.navigateBrowser(url).catch((e) => setNavError(String((e && e.message) || e)));
          }}
        >
          <div className="relative min-w-0 flex-1">
            <span className="absolute top-1/2 left-3 -translate-y-1/2 text-silver pointer-events-none">
              {activeUrl ? <Globe size={15} /> : <Search size={15} />}
            </span>
            <input
              type="text"
              id="browserAddress"
              name="address"
              className={cn(S.addressInput, "pr-9")}
              ref={addressRef}
              aria-label={`地址栏 (${shortcutFor(preferences, "l")})`}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={!!choices.length}
              aria-controls={choices.length || search === "tabs" ? "address-options" : undefined}
              aria-activedescendant={selected ? "address-option-" + selection : undefined}
              placeholder={search === "tabs" ? "搜索已打开的标签页" : "搜索或输入网址"}
              autoComplete="off"
              spellCheck={false}
              value={address}
              onKeyDown={(event) => {
                if (
                  choices.length &&
                  !event.nativeEvent.isComposing &&
                  ["ArrowDown", "ArrowUp"].includes(event.key)
                ) {
                  event.preventDefault();
                  const step = event.key === "ArrowDown" ? 1 : -1;
                  setSelection((i) =>
                    i < 0
                      ? step === 1
                        ? 0
                        : choices.length - 1
                      : (i + step + choices.length) % choices.length,
                  );
                  return;
                }
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  setAddress(activeUrl);
                  setNavError("");
                  event.currentTarget.blur();
                }
              }}
              onFocus={(event) => {
                setBar(null);
                event.currentTarget.select();
              }}
              onChange={(event) => {
                editing.current = true;
                setBar(null);
                setSearch(search === "tabs" ? "tabs" : "local");
                setSelection(search === "tabs" ? 0 : -1);
                setNavError("");
                setAddress(event.target.value);
              }}
              onBlur={() => {
                setSearch(null);
                editing.current = false;
                setAddress(activeUrl);
              }}
            />
            {!privateWindow && <BookmarkStar tab={active} />}
          </div>
        </form>
        {canFind && active && active.zoom !== 100 && (
          <Button
            variant="outline"
            size="xs"
            className="font-mono"
            title={`页内查找与缩放 (${shortcutFor(preferences, "f")})`}
            aria-label="页内查找与缩放"
            onClick={openFind}
          >
            {active.zoom}%
          </Button>
        )}
        {active?.packageName && (
          <span
            className="max-w-28 truncate text-xs text-muted-foreground"
            title={active.packageName}
          >
            {active.playbackState === "fallback"
              ? "站点播放器"
              : active.playbackState === "active"
                ? "Acuminata 播放器"
                : active.packageName}
          </span>
        )}
        {privateWindow ? (
          <span className="flex items-center gap-2 px-2 text-sm text-iris">
            <VenetianMask size={17} />
            隐私窗口
          </span>
        ) : (
          <>
            <Button
              variant="outline"
              size="icon"
              className={S.iconButton}
              aria-label="快速查找"
              title={"快速查找 (" + shortcutFor(preferences, "quick") + ")"}
              onClick={() => {
                setBar(null);
                useUi.getState().openQuick();
              }}
            >
              <Command />
            </Button>
            <Button
              variant="outline"
              type="button"
              id="browserDownloads"
              aria-label="下载"
              title={`${downloading ? "正在下载" : "下载"} (${shortcutFor(preferences, "j")})`}
              size="icon"
              className={S.iconButton}
              onClick={() => {
                setBar(null);
                useUi.getState().setPanel("downloads");
                fire(api.setBrowserMode("settings"));
              }}
            >
              <Download className={downloading ? "text-iris motion-safe:animate-pulse" : ""} />
            </Button>
            <ProfileSwitch
              trigger={profilesRef}
              expanded={bar === "profiles"}
              toggle={() => setBar(bar === "profiles" ? null : "profiles")}
            />
            <Button
              variant="outline"
              size="icon"
              className={cn(S.iconButton, mode === "settings" && "text-iris border-iris/40")}
              type="button"
              id="browserSettings"
              aria-label={mode === "settings" ? "返回浏览" : "设置"}
              title={mode === "settings" ? "返回浏览" : "设置"}
              aria-controls="agentWorkspace"
              aria-pressed={mode === "settings"}
              onClick={() => {
                if (mode === "browser") useUi.getState().setPanel("settings");
                fire(api.setBrowserMode(mode === "settings" ? "browser" : "settings"));
              }}
            >
              {mode === "settings" ? <X /> : <Settings />}
            </Button>
          </>
        )}
        <Button
          ref={toolsRef}
          variant="outline"
          size="icon"
          className={cn(S.iconButton, "aria-expanded:border-border aria-expanded:text-iris")}
          title="网页工具与更多操作"
          aria-label="网页工具"
          aria-expanded={bar === "tools"}
          aria-controls={bar === "tools" ? "browserTools" : undefined}
          onClick={() => {
            setBar(bar === "tools" ? null : "tools");
            setNavError("");
          }}
        >
          <Ellipsis />
        </Button>
        <span
          id="browserError"
          role="alert"
          className={S.errorText}
          hidden={!(active && active.error) && !navError}
        >
          {active?.error || navError}
        </span>
      </div>
      {bar === "profiles" && !privateWindow ? (
        <ProfileBar close={() => setBar(null)} />
      ) : bar === "tools" && active ? (
        <PageTools
          tab={active}
          privateWindow={privateWindow}
          openFind={canFind ? openFind : undefined}
          close={() => setBar(null)}
          fail={setNavError}
        />
      ) : bar === "find" && active && mode === "browser" ? (
        <FindBar
          key={active.id}
          tab={active}
          close={() => {
            setBar(null);
            fire(api.activateBrowserTab(active.id));
          }}
        />
      ) : search && (choices.length > 0 || search === "tabs") ? (
        <div
          className={S.bookmarkBar}
          onWheel={scrollAcross}
          id="address-options"
          role="listbox"
          aria-label="本地建议"
        >
          {!choices.length && (
            <span className="text-xs text-muted-foreground">没有匹配的其他标签页</span>
          )}
          {choices.map((item, i) => (
            <button
              key={item.tabId || item.url}
              id={"address-option-" + i}
              role="option"
              type="button"
              className={cn(
                S.bookmarkItem,
                "max-w-72",
                i === selection && "text-foreground border-iris",
              )}
              aria-selected={i === selection}
              title={item.url}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(item)}
            >
              <span className="text-iris">{item.kind}</span>
              <span className="truncate">{item.title || item.url}</span>
              <span className="max-w-24 truncate text-muted-foreground">
                {new URL(item.url).host}
              </span>
            </button>
          ))}
        </div>
      ) : split && mode === "browser" ? (
        <div className={S.bookmarkBar} onWheel={scrollAcross} aria-label="分屏工具" role="group">
          {[split.left, split.right].map((id, i) => {
            const title = tabs.find((t) => t.id === id)?.title;
            return (
              <Button
                variant="outline"
                size="xs"
                key={id}
                title={title}
                aria-pressed={activeTabId === id}
                className="min-w-16 max-w-44 shrink aria-pressed:text-iris aria-pressed:border-iris/60"
                onClick={() => fire(api.activateBrowserTab(id))}
              >
                {i ? "右" : "左"}
                <span className="truncate">{title}</span>
              </Button>
            );
          })}
          <Button
            size="xs"
            variant="outline"
            onClick={() => fire(api.browserTabCommand(activeTabId, { type: "swapSplit" }))}
          >
            <ArrowLeftRight />
            交换
          </Button>
          {([40, 50, 60] as const).map((ratio) => (
            <Button
              key={ratio}
              size="xs"
              variant="outline"
              className="font-mono aria-pressed:text-iris"
              aria-pressed={split.ratio === ratio}
              onClick={() =>
                fire(api.browserTabCommand(activeTabId, { type: "resizeSplit", ratio }))
              }
            >
              {ratio} / {100 - ratio}
            </Button>
          ))}
          <SplitRatio key={split.left + "-" + split.right} id={activeTabId} ratio={split.ratio} />
          {!privateWindow && (
            <Button
              size="xs"
              variant="outline"
              aria-label="标签管理"
              title="标签管理"
              onClick={() => {
                useUi.getState().setPanel("tabs");
                fire(api.setBrowserMode("settings"));
              }}
            >
              <Layers />
            </Button>
          )}
          <Button
            size="xs"
            variant="outline"
            className="ml-auto"
            onClick={() => fire(api.browserTabCommand(activeTabId, { type: "exitSplit" }))}
          >
            <X />
            退出分屏
          </Button>
        </div>
      ) : privateWindow ? (
        <div className={S.bookmarkBar}>
          <span className="text-xs text-muted-foreground">
            关闭窗口后清除本次站点数据 · 下载的文件会保留
          </span>
        </div>
      ) : (
        <BookmarkBar />
      )}
    </header>
  );
}

/** 地址框里的星：收藏 / 取消收藏当前页。 */
function BookmarkStar({ tab }: { tab?: BrowserTabState }) {
  const preferences = useBrowser((s) => s.preferences);
  const { data: bookmarks = [] } = useBookmarks();
  const matches = bookmarks.filter((b) => b.url === tab?.url);
  const current = matches[0];
  const can = !!tab && /^https?:\/\//.test(tab.url);
  return (
    <button
      type="button"
      id="browserBookmark"
      className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 p-0 inline-flex items-center justify-center border-0 bg-transparent text-muted-foreground cursor-pointer hover:text-foreground disabled:opacity-35 disabled:cursor-default [&_svg]:size-4"
      aria-label={current ? "Remove bookmark" : "Bookmark"}
      title={
        matches.length > 1
          ? "管理多个书签"
          : `${current ? "移除书签" : "添加书签"} (${shortcutFor(preferences, "bookmark")})`
      }
      disabled={!can}
      onClick={async () => {
        if (!tab) return;
        if (matches.length > 1) {
          useUi.getState().setPanel("bookmarks");
          fire(api.setBrowserMode("settings"));
          return;
        }
        if (current) await api.removeBookmark(current.id);
        else await api.addBookmark(tab.url, tab.title, "");
        invalidateQueries([["bookmarks"]]);
      }}
    >
      <Star className={current ? "text-iris" : ""} fill={current ? "currentColor" : "none"} />
    </button>
  );
}

function SplitRatio({ id, ratio }: { id: number; ratio: number }) {
  const [draft, setDraft] = useState<number>();
  function commit(value: number) {
    setDraft(undefined);
    if (value !== ratio) fire(api.browserTabCommand(id, { type: "resizeSplit", ratio: value }));
  }
  return (
    <label className="flex shrink-0 items-center gap-1 px-1 font-mono text-xs text-silver">
      <input
        type="range"
        min={minSplit}
        max={maxSplit}
        aria-label="左侧宽度"
        title="调整分屏宽度"
        className="w-20 cursor-ew-resize accent-iris"
        value={draft ?? ratio}
        onChange={(e) => setDraft(e.currentTarget.valueAsNumber)}
        onPointerUp={(e) => commit(e.currentTarget.valueAsNumber)}
        onPointerCancel={() => setDraft(undefined)}
        onKeyUp={(e) => commit(e.currentTarget.valueAsNumber)}
        onBlur={(e) => {
          if (draft !== undefined) commit(e.currentTarget.valueAsNumber);
        }}
      />
      {draft ?? ratio}%
    </label>
  );
}

function BookmarkBar() {
  const { data = [] } = useBookmarks();
  const [limit, setLimit] = useState(80);
  const bookmarks = data.filter((b) => !b.folder);

  return (
    <div id="browserBookmarkBar" className={cn(S.bookmarkBar, "px-2")}>
      <Button
        variant="outline"
        size="xs"
        className={S.barAction}
        onClick={() => {
          useUi.getState().setPanel("bookmarks");
          fire(api.setBrowserMode("settings"));
        }}
      >
        <Bookmark className="size-3.5" />
        全部书签
      </Button>
      {bookmarks.length > 0 && <span className={S.barDivider} />}
      <div
        className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [scrollbar-width:none]"
        onWheel={scrollAcross}
        onScroll={(event) => {
          const el = event.currentTarget;
          if (limit < bookmarks.length && el.scrollLeft + el.clientWidth >= el.scrollWidth - 300)
            setLimit(limit + 80);
        }}
      >
        {bookmarks.slice(0, limit).map((b) => (
          <button
            key={b.id}
            type="button"
            className={S.bookmarkItem}
            data-bookmark-id={b.id}
            title={b.url}
            onClick={() => fire(api.openUrl(b.url))}
          >
            <Globe className="size-3 shrink-0" />
            <span className="truncate">{b.title || b.url}</span>
          </button>
        ))}
      </div>
      {bookmarks.length > 0 && <span className={S.barDivider} />}
      <Button
        variant="outline"
        size="xs"
        className={S.barAction}
        onClick={() => {
          useUi.getState().setPanel("tabs");
          fire(api.setBrowserMode("settings"));
        }}
      >
        <Layers className="size-3.5" />
        标签管理
      </Button>
      <Button
        variant="outline"
        size="xs"
        className={S.barAction}
        onClick={() => {
          useUi.getState().openReading(null);
          fire(api.setBrowserMode("settings"));
        }}
      >
        <BookOpen className="size-3.5" />
        稍后读
      </Button>
    </div>
  );
}

// 网页由原生视图承载，用户列表留在顶部，避免下拉菜单被网页遮住。
function ProfileSwitch({
  trigger,
  expanded,
  toggle,
}: {
  trigger: React.Ref<HTMLButtonElement>;
  expanded: boolean;
  toggle: () => void;
}) {
  const { data: profiles = [] } = useProfiles();
  const current = useBrowser((s) => s.profileId);
  if (profiles.length < 2) return null;
  return (
    <Button
      ref={trigger}
      variant="outline"
      size="icon"
      id="browserProfile"
      className={cn(S.iconButton, "aria-expanded:border-border aria-expanded:text-iris")}
      aria-label="切换用户"
      aria-expanded={expanded}
      title={`切换用户 · ${profiles.find((p) => p.id === current)?.name ?? current}`}
      onClick={toggle}
    >
      <CircleUser />
    </Button>
  );
}

function ProfileBar({ close }: { close: () => void }) {
  const { data: profiles = [] } = useProfiles();
  const current = useBrowser((s) => s.profileId);
  return (
    <div className={S.bookmarkBar} role="group" aria-label="切换用户" onWheel={scrollAcross}>
      <span className="shrink-0 px-1 text-xs text-muted-foreground">切换用户</span>
      {profiles.map((p) => (
        <Button
          key={p.id}
          size="xs"
          variant="outline"
          className={cn(S.barAction, "max-w-44 aria-pressed:text-iris aria-pressed:border-iris/50")}
          aria-pressed={current === p.id}
          title={p.name}
          onClick={async () => {
            close();
            if (current === p.id) return;
            try {
              await api.switchProfile(p.id);
              invalidateQueries([["profiles"]]);
            } catch {
              useUi.getState().notify("切换用户失败，请检查数据库是否可用", "error");
            }
          }}
        >
          <span className="truncate">{p.name}</span>
        </Button>
      ))}
      <Button
        variant="outline"
        size="icon-xs"
        className="ml-auto"
        onClick={close}
        aria-label="收起用户列表"
      >
        <X />
      </Button>
    </div>
  );
}
