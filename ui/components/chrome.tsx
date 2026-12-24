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
  Bookmark,
  Download,
  Globe,
  LoaderCircle,
  Search,
  X,
  PanelsTopLeft,
  History,
  Plus,
  RotateCw,
  Settings,
  Star,
} from "lucide-react";
import { Button } from "./ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "./ui/select";
import { api, fire, invalidateQueries, useBookmarks, useDownloads, useProfiles } from "../api";
import { useBrowser, useUi } from "../store";
import type { BrowserTabState } from "../../shared/types";
// 图标用 import 引入：Vite 才知道要把它打包（渲染层的根是 ui/，直接写相对路径
// 打包后指不到文件）。
import { destination, ENGINE_KEY } from "./newtab-model";
import logoUrl from "../../build/icon.png";

function scrollAcross(event: React.WheelEvent<HTMLDivElement>) {
  if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY;
}

export function BrowserChrome() {
  const { data: downloads = [] } = useDownloads();
  const downloading = downloads.some((d) => d.state === "in-progress");
  const addressRef = useRef<HTMLInputElement>(null);

  const mode = useBrowser((s) => s.mode);
  const activeTabId = useBrowser((s) => s.activeTabId);
  const tabs = useBrowser((s) => s.tabs);
  const active = tabs.find((t) => t.id === activeTabId);
  const blank = active?.url === "";
  useEffect(() => {
    document
      .querySelector(`[data-tab-id="${activeTabId}"]`)
      ?.parentElement?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [activeTabId, tabs.length]);
  useEffect(() => {
    if (mode === "browser" && blank) addressRef.current?.focus();
  }, [activeTabId, mode, blank]);
  const [address, setAddress] = useState("");
  const [navError, setNavError] = useState("");
  const editing = useRef(false);
  const activeUrl = active?.url || "";
  useEffect(() => {
    editing.current = false;
    setAddress("");
    setNavError("");
  }, [activeTabId]);
  useEffect(() => {
    if (!editing.current) setAddress(activeUrl);
  }, [activeUrl, activeTabId]);

  return (
    <header id="browserChrome" className={S.chrome}>
      <div id="browserTabStrip" className={S.tabStrip}>
        <img
          id="browserLogo"
          src={logoUrl}
          alt="Acuminata"
          className="w-5 h-5 mr-1 object-contain flex-none [-webkit-app-region:no-drag]"
        />
        <div
          id="browserTabs"
          role="tablist"
          aria-label="标签页"
          className={S.tabList}
          onWheel={scrollAcross}
        >
          {tabs.map((tab) => (
            <div
              key={tab.id}
              onAuxClick={(event) => {
                if (event.button === 1) fire(api.closeBrowserTab(tab.id));
              }}
              className={cn(S.tab, tab.id === activeTabId && S.tabActive)}
            >
              <button
                type="button"
                className={S.tabButton}
                data-tab-id={tab.id}
                role="tab"
                aria-selected={tab.id === activeTabId}
                title={tab.url ? tab.title : "新标签页"}
                onClick={() => fire(api.activateBrowserTab(tab.id))}
              >
                {tab.isLoading ? (
                  <LoaderCircle className="size-3.5 shrink-0 animate-spin text-iris" />
                ) : tab.url ? (
                  <Globe className="size-3.5 shrink-0" />
                ) : (
                  <PanelsTopLeft className="size-3.5 shrink-0 text-iris" />
                )}
                <span className="truncate">{tab.url ? tab.title : "新标签页"}</span>
              </button>
              <button
                type="button"
                className={S.tabClose}
                data-close-tab-id={tab.id}
                title="关闭标签页 (Ctrl+W)"
                aria-label={`关闭 ${tab.title}`}
                onClick={() => fire(api.closeBrowserTab(tab.id))}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </div>
        <Button
          variant="outline"
          size="icon"
          className={S.iconButton}
          type="button"
          id="browserNewTab"
          aria-label="新建标签页 (Ctrl+T)"
          title="新建标签页 (Ctrl+T)"
          onClick={() => fire(api.newBrowserTab())}
        >
          <Plus />
        </Button>
      </div>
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
            // 读输入框当前的值，不读 React 的 state：state 是异步更新的，
            // 刚敲完就回车时它还是旧值（外部程序设值也一样）。
            const input = event.currentTarget.elements.namedItem(
              "address",
            ) as HTMLInputElement | null;
            editing.current = false;
            setNavError("");
            const url = destination(
              input ? input.value : address,
              localStorage.getItem(ENGINE_KEY) || "",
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
              aria-label="地址栏 (Ctrl+L)"
              placeholder="搜索或输入网址"
              autoComplete="off"
              spellCheck={false}
              value={address}
              onKeyDown={(event) => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                  setAddress(activeUrl);
                  setNavError("");
                  event.currentTarget.blur();
                }
              }}
              onFocus={(event) => {
                event.currentTarget.select();
              }}
              onChange={(event) => {
                editing.current = true;
                setNavError("");
                setAddress(event.target.value);
              }}
              onBlur={() => {
                editing.current = false;
                setAddress(activeUrl);
              }}
            />
            <BookmarkStar tab={active} />
          </div>
        </form>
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
        <Button
          variant="outline"
          size="icon"
          className={S.iconButton}
          type="button"
          id="browserHistory"
          aria-label="网页历史 (Ctrl+H)"
          aria-controls="browser-history"
          title="网页历史 (Ctrl+H)"
          onClick={() => {
            fire(api.setBrowserMode("settings"));
            useUi.getState().setPanel("browser-history");
          }}
        >
          <History />
        </Button>
        <Button
          variant="outline"
          type="button"
          id="browserDownloads"
          aria-label="下载"
          title={downloading ? "正在下载 (Ctrl+J)" : "下载 (Ctrl+J)"}
          size="icon"
          className={S.iconButton}
          onClick={() => {
            useUi.getState().setPanel("downloads");
            fire(api.setBrowserMode("settings"));
          }}
        >
          <Download className={downloading ? "text-iris motion-safe:animate-pulse" : ""} />
        </Button>
        <span className="h-4 w-px mx-1 bg-border" />
        <ProfileSwitch />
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
        <span
          id="browserError"
          role="alert"
          className={S.errorText}
          hidden={!(active && active.error) && !navError}
        >
          {active?.error || navError}
        </span>
      </div>
      <BookmarkBar />
    </header>
  );
}

/** 地址框里的星：收藏 / 取消收藏当前页。 */
function BookmarkStar({ tab }: { tab?: BrowserTabState }) {
  const { data: bookmarks = [] } = useBookmarks();
  const current = bookmarks.find((b) => b.url === tab?.url);
  const can = !!tab && !!tab.url;
  return (
    <button
      type="button"
      id="browserBookmark"
      className="absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7 p-0 inline-flex items-center justify-center border-0 bg-transparent text-muted-foreground cursor-pointer hover:text-foreground disabled:opacity-35 disabled:cursor-default [&_svg]:size-4"
      aria-label={current ? "Remove bookmark" : "Bookmark"}
      title={current ? "移除书签" : "添加书签"}
      disabled={!can}
      onClick={async () => {
        if (!tab) return;
        if (current) await api.removeBookmark(current.id);
        else await api.addBookmark(tab.url, tab.title, "");
        invalidateQueries([["bookmarks"]]);
      }}
    >
      <Star className={current ? "text-iris" : ""} fill={current ? "currentColor" : "none"} />
    </button>
  );
}

/** 书签栏：folder 为空的那一摞，点一下就在当前标签页打开。 */
function BookmarkBar() {
  const { data: bookmarks = [] } = useBookmarks();

  return (
    <div id="browserBookmarkBar" className={S.bookmarkBar} onWheel={scrollAcross}>
      <button
        type="button"
        className="mr-1 flex shrink-0 items-center gap-1.5 text-xs text-silver hover:text-iris cursor-pointer"
        onClick={() => {
          useUi.getState().setPanel("bookmarks");
          fire(api.setBrowserMode("settings"));
        }}
      >
        <Bookmark size={13} />
        全部书签
      </button>
      {bookmarks.length > 0 && <span className="h-3 w-px shrink-0 bg-border" />}
      {bookmarks.map((b) => (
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
  );
}

/** Profile 切换：换 session，Cookie 与登录态互不相通。 */
function ProfileSwitch() {
  const { data: profiles = [] } = useProfiles();
  const current = useBrowser((s) => s.profileId);
  if (profiles.length === 0) return null;
  return (
    <Select
      value={current}
      onValueChange={async (id) => {
        await api.switchProfile(id);
        invalidateQueries([["profiles"]]);
      }}
    >
      <SelectTrigger
        id="browserProfile"
        size="sm"
        className={cn(
          S.profileSelect,
          "cursor-pointer hover:text-iris [-webkit-app-region:no-drag]",
        )}
        aria-label="切换用户"
        title="切换用户"
      >
        <CircleUser className="size-4" />
      </SelectTrigger>
      <SelectContent>
        {profiles.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
