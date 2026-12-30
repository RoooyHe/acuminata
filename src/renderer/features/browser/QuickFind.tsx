import { useEffect, useRef, useState } from "react";
import { useQuickMatches } from "./useQuickMatches";
import { QuickCollection } from "./QuickCollection";
import {
  ArrowUpRight,
  Download,
  Ellipsis,
  BookOpen,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Command,
  History,
  Layers,
  Search,
  PanelsTopLeft,
  X,
} from "lucide-react";
import { cn } from "cn";
import { api, fire } from "../../api";
import { useBrowser, useUi } from "../../store";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";

import { shortcutFor } from "../../../shared/browser-preferences";
import * as S from "../../styles";
import {
  resultActions,
  type QuickAction,
  quickQuery,
  scopes,
  sources,
  type Scope,
  type QuickResult,
} from "./quick-find-model";

const icons = {
  tabs: PanelsTopLeft,
  bookmarks: Bookmark,
  history: History,
  reading: BookOpen,
  collections: Layers,
  commands: Command,
  downloads: Download,
};

const hints = {
  tabs: "切换",
  bookmarks: "打开",
  history: "打开",
  reading: "离线阅读",
  collections: "恢复集合",
  commands: "执行",
  downloads: "查看下载",
};

export function QuickFind() {
  const { profileId, tabs, activeTabId, preferences } = useBrowser();
  const { quickReturn, setPanel, openReading, notify } = useUi();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");
  const [filter, setFilter] = useState<Scope>("all");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const { scope, term } = quickQuery(value, filter);
  const { results, pages, loading, errors, count } = useQuickMatches(scope, term, page);
  const [subset, setSubset] = useState<Extract<QuickResult, { kind: "collections" }> | null>(null);
  const active = tabs.find((t) => t.id === activeTabId);
  const index = Math.max(
    0,
    results.findIndex((row) => row.key === selected),
  );
  const current = results[index];
  const actions = current ? resultActions(current, active) : [];

  function focus() {
    input.current?.focus();
    input.current?.select();
  }
  useEffect(() => {
    if (subset) return;
    focus();
    window.addEventListener("quick-focus", focus);
    return () => window.removeEventListener("quick-focus", focus);
  }, [subset]);
  useEffect(() => {
    if (index >= 0)
      document.getElementById("quick-option-" + index)?.scrollIntoView({ block: "nearest" });
  }, [index, current?.key, page, scope, term, subset]);
  useEffect(() => {
    if (!loading && page > 0 && page >= pages) setPage(Math.max(0, pages - 1));
  }, [loading, page, pages]);
  function chooseScope(next: Scope) {
    if (value.trim() !== term) setValue(term);
    setFilter(next);
    setPage(0);
    setSelected("");
    input.current?.focus();
  }
  function turn(delta: number) {
    setPage(page + delta);
    setSelected("");
    input.current?.focus();
  }
  function back() {
    if (quickReturn) setPanel(quickReturn);
    else fire(api.setBrowserMode("browser"));
  }
  async function run(row: QuickResult, action: QuickAction = "open", indices?: number[]) {
    if (busy || useBrowser.getState().profileId !== profileId) return;
    setBusy(true);
    try {
      if (action !== "open") {
        if (!resultActions(row, active).some((a) => a.action === action)) return;
        setSelected(row.key);
        if (action === "subset" && row.kind === "collections") setSubset(row);
        else if (action === "copy" && "url" in row) {
          await navigator.clipboard.writeText(row.url);
          if (useBrowser.getState().profileId === profileId) notify("网址已复制");
        } else if (row.kind === "tabs") {
          if (action === "new") await api.browserTabCommand(row.id, { type: "duplicate" });
          else if (action === "pin" || action === "mute" || action === "split")
            await api.browserTabCommand(row.id, { type: action });
        } else if ((action === "new" || action === "split") && "url" in row) {
          await api.openBrowserResult(profileId, activeTabId, row.url, action);
        } else if (
          row.kind === "downloads" &&
          (action === "pause" || action === "resume" || action === "retry")
        ) {
          await api.controlDownload(profileId, row.job.id, action);
        }
        return;
      }
      switch (row.kind) {
        case "tabs":
          await api.activateBrowserTab(row.id);
          break;
        case "bookmarks":
        case "history":
          await api.openBrowserResult(profileId, activeTabId, row.url, "current");
          break;
        case "reading":
          openReading(row.id);
          break;
        case "downloads":
          if (row.job.state === "completed" && row.job.savePath) {
            if (!(await api.revealDownload(row.job.id)))
              notify("未找到下载文件，可能已移动或删除", "error");
          } else setPanel("downloads");
          break;
        case "collections": {
          const { pages, id, savedAt, name } = row.collection;
          if (
            !indices &&
            pages.length > 1 &&
            !confirm("恢复「" + name + "」中的全部 " + pages.length + " 个网页？")
          )
            return;
          await api.organizeTabs(profileId, {
            type: "restore",
            id,
            revision: savedAt,
            indices: indices ?? pages.map((_, i) => i),
          });
          break;
        }
        case "commands":
          if (row.command === "newTab") await api.newBrowserTab();
          else if (row.command === "private") await api.openPrivateWindow();
          else if (row.command === "reading") openReading(null);
          else if (
            row.command === "pin" ||
            row.command === "mute" ||
            row.command === "duplicate" ||
            row.command === "reader" ||
            row.command === "openPdf"
          ) {
            await api.browserTabCommand(activeTabId, { type: row.command });
          } else setPanel(row.command);
          break;
      }
    } catch (error) {
      if (useBrowser.getState().profileId === profileId) notify(error.message, "error");
    } finally {
      setBusy(false);
    }
  }
  if (subset)
    return (
      <QuickCollection
        entry={subset.collection}
        term={term}
        busy={busy}
        close={() => setSubset(null)}
        restore={(indices) => void run(subset, "open", indices)}
      />
    );
  return (
    <section
      className="mx-auto flex h-full max-w-3xl flex-col gap-3"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          back();
        }
      }}
    >
      <div className="flex items-center gap-3">
        <h2 className={cn(S.panelTitle, "mb-0")}>快速查找</h2>
        <kbd className="border rounded px-1.5 py-1 text-xs text-silver">
          {shortcutFor(preferences, "quick")}
        </kbd>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          aria-label="关闭快速查找"
          onClick={back}
        >
          <X />
          Esc
        </Button>
      </div>
      <div className="relative">
        <Search className="absolute top-3 left-3 text-iris" size={18} />
        <Input
          ref={input}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={!!results.length}
          aria-controls="quick-results"
          aria-label="搜索本机内容"
          autoComplete="off"
          spellCheck={false}
          aria-activedescendant={current ? "quick-option-" + index : undefined}
          className="h-11 pl-10"
          placeholder="搜索本机内容，输入 @书签 限定范围，> 查找操作"
          value={value}
          maxLength={256}
          onChange={(e) => {
            setValue(e.target.value);
            setSelected("");
            setPage(0);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (current)
                void run(
                  current,
                  event.shiftKey ? "split" : event.ctrlKey || event.metaKey ? "new" : "open",
                );
              return;
            }
            if (event.key === "PageDown" || event.key === "PageUp") {
              event.preventDefault();
              const delta = event.key === "PageDown" ? 1 : -1;
              if (page + delta >= 0 && page + delta < pages) turn(delta);
              return;
            }
            if (!results.length || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
            event.preventDefault();
            const next = event.key === "ArrowDown" ? index + 1 : (index < 0 ? 0 : index) - 1;
            setSelected(results[(next + results.length) % results.length].key);
          }}
        />
      </div>
      <div role="group" aria-label="查找范围" className="flex flex-wrap gap-1.5">
        {(["all", ...sources] as Scope[]).map((key) => (
          <Button
            variant="outline"
            size="xs"
            key={key}
            title={key === "all" ? "全部来源" : "@" + scopes[key] + " 关键词"}
            aria-pressed={scope === key}
            className="aria-pressed:border-iris/60 aria-pressed:text-iris"
            onClick={() => chooseScope(key)}
          >
            {scopes[key]}
          </Button>
        ))}
      </div>
      {!!errors.length && (
        <div className="flex items-center gap-2 text-sm text-silver" role="alert">
          {errors.map(([kind]) => scopes[kind]).join("、")}暂时无法读取
          <Button
            variant="outline"
            size="xs"
            onClick={() => errors.forEach(([, query]) => void query.refetch())}
          >
            重试
          </Button>
        </div>
      )}
      <div
        id="quick-results"
        role="listbox"
        aria-label="查找结果"
        aria-busy={loading}
        className="min-h-0 flex-1 overflow-y-auto rounded-lg border [scrollbar-width:thin]"
      >
        {!results.length && (
          <div className={S.emptyState} role="status">
            {loading ? "正在查找…" : errors.length ? "未能加载全部来源" : "没有匹配的本机内容"}
          </div>
        )}
        {results.map((item, i) => {
          const Icon = icons[item.kind];
          const hasActions = resultActions(item, active).length > 0;
          return (
            <div
              role="presentation"
              key={item.key}
              className="flex items-center border-b last:border-b-0 pr-1"
            >
              <button
                role="option"
                type="button"
                id={"quick-option-" + i}
                onContextMenu={(e) => {
                  if (hasActions) {
                    e.preventDefault();
                    setSelected(item.key);
                    input.current?.focus();
                  }
                }}
                aria-selected={i === index}
                tabIndex={-1}
                className="flex min-w-0 flex-1 items-center gap-3 border-l-2 border-l-transparent px-3 py-2.5 text-left aria-selected:border-l-iris aria-selected:bg-muted hover:text-iris cursor-pointer"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void run(item)}
                disabled={busy}
              >
                <Icon size={16} className="shrink-0 text-iris" />
                <span className="w-14 shrink-0 text-xs text-silver">{scopes[item.kind]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{item.title}</span>
                  {item.kind !== "commands" && (
                    <span className="block truncate text-xs text-silver mt-1">{item.detail}</span>
                  )}
                </span>
                <span className="flex items-center gap-1 text-xs text-silver">
                  {item.kind === "downloads" && item.job.state === "completed" && item.job.savePath
                    ? "定位文件"
                    : hints[item.kind]}
                  <ArrowUpRight size={13} />
                </span>
              </button>
              {hasActions && (
                <Button
                  variant="outline"
                  size="icon-xs"
                  className="border-transparent"
                  title="选择此项以显示操作"
                  tabIndex={-1}
                  aria-label={"更多操作 " + item.title}
                  onClick={() => {
                    setSelected(item.key);
                    input.current?.focus();
                  }}
                >
                  <Ellipsis />
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {current && actions.length > 0 && (
        <div role="group" aria-label="结果操作" className="flex flex-wrap items-center gap-1.5">
          {actions.map(({ action, label }) => (
            <Button
              variant="outline"
              size="xs"
              key={action}
              disabled={busy}
              title={action === "new" ? "Ctrl+Enter" : action === "split" ? "Shift+Enter" : label}
              onClick={() => void run(current, action)}
            >
              {label}
            </Button>
          ))}
          <span className="min-w-0 flex-1 truncate text-right text-xs text-silver">
            {current.title}
          </span>
        </div>
      )}
      <div className="flex items-center gap-2 text-xs text-silver flex-wrap">
        <span>↑ ↓ 选择　Enter 打开</span>
        <span role="status" className="ml-auto">
          {loading
            ? "正在查找…"
            : scope === "all"
              ? term
                ? "每类最多显示 4 条，选择范围查看更多"
                : "输入文字查找更多本机内容"
              : "共 " + count + " 条"}
        </span>
        {pages > 1 && (
          <>
            <Button
              variant="outline"
              size="icon-xs"
              aria-label="上一页"
              disabled={page === 0}
              onClick={() => turn(-1)}
            >
              <ChevronLeft />
            </Button>
            <span className="font-mono">
              {page + 1} / {pages}
            </span>
            <Button
              variant="outline"
              size="icon-xs"
              aria-label="下一页"
              disabled={page + 1 >= pages}
              onClick={() => turn(1)}
            >
              <ChevronRight />
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
