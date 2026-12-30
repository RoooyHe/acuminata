import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownWideNarrow,
  Bookmark,
  Folder,
  FileDown,
  FileUp,
  Search,
  SearchX,
  X,
} from "lucide-react";
import { cn } from "cn";
import { shortcutFor } from "../../shared/browser-preferences";
import { api, useBookmarks } from "../api";
import { BookmarkItem, type BookmarkAction } from "../features/browser/BookmarkItem";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useBrowser, useUi } from "../store";

const pageSize = 100;
const collator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" });

function FolderOption({ value, name, count }: { value: string; name: string; count: number }) {
  return (
    <SelectItem
      value={value}
      textValue={name}
      className="*:[span]:last:flex-1 *:[span]:last:justify-between"
    >
      <span className="max-w-48 truncate" title={name}>
        {name}
      </span>
      <span className="text-xs tabular-nums text-silver">{count}</span>
    </SelectItem>
  );
}

export function BookmarksPanel({ active }: { active: boolean }) {
  const { data: bookmarks = [], isPending, isError } = useBookmarks();
  const profile = useBrowser((s) => s.profileId);
  const shortcut = useBrowser((s) => shortcutFor(s.preferences, "bookmark"));
  const notify = useUi((s) => s.notify);
  const [term, setTerm] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("original");
  const [action, setAction] = useState<BookmarkAction | null>(null);
  const [limit, setLimit] = useState(pageSize);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const { counts, folders } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const { folder } of bookmarks) counts.set(folder, (counts.get(folder) ?? 0) + 1);
    return { counts, folders: [...counts.keys()].filter(Boolean).sort(collator.compare) };
  }, [bookmarks]);

  // 移走文件夹内最后一条书签后，回到全部书签。
  const current = filter.startsWith("folder:") && !counts.has(filter.slice(7)) ? "all" : filter;
  useEffect(() => {
    if (current !== filter) setFilter(current);
    if (!bookmarks.length && !isPending) {
      setTerm("");
      setFilter("all");
    }
  }, [bookmarks.length, current, filter, isPending]);
  const query = term.trim().toLowerCase();
  const matches = useMemo(() => {
    if (!active) return [];
    const rows = bookmarks.filter(
      (b) =>
        (current === "all" || (current === "bar" ? !b.folder : current === "folder:" + b.folder)) &&
        (!query || [b.title, b.url, b.folder].some((value) => value.toLowerCase().includes(query))),
    );
    if (sort === "recent") rows.reverse();
    if (sort === "title") rows.sort((a, b) => collator.compare(a.title || a.url, b.title || b.url));
    return rows;
  }, [active, bookmarks, current, query, sort]);

  if (!active) return null;
  function resetList() {
    setLimit(pageSize);
    setAction(null);
    list.current?.scrollTo(0, 0);
  }
  function chooseFolder(next: string) {
    setFilter(next);
    resetList();
  }
  function clearSearch() {
    setTerm("");
    resetList();
    search.current?.focus();
  }

  async function transfer(action: "import" | "export") {
    setBusy(true);
    try {
      const result = await api.bookmarkFile(profile, action);
      if (!result || profile !== useBrowser.getState().profileId) return;
      if (action === "import") {
        setFilter("all");
        setTerm("");
        resetList();
      }
      notify(
        `已${action === "import" ? "导入" : "导出"} ${result.count} 条书签` +
          (result.skipped ? `，跳过 ${result.skipped} 条重复或无效书签` : ""),
      );
    } catch (error) {
      notify(error.message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="shrink-0 border-b px-4 pt-4 pb-3 md:px-6">
        <div className="mx-auto max-w-[900px]">
          <div className="flex items-center gap-3">
            <h2 className={cn(S.panelTitle, "mb-0")}>书签</h2>
            <span className="text-xs tabular-nums text-silver" role="status">
              {!!bookmarks.length &&
                (current === "all" && !query
                  ? "共 " + bookmarks.length + " 条"
                  : matches.length + " / " + bookmarks.length + " 条")}
            </span>
            <div className="ml-auto flex gap-2">
              <Button
                variant="outline"
                size="sm"
                className="text-[13px] font-normal"
                onClick={() => transfer("import")}
                disabled={busy}
              >
                <FileUp />
                导入 HTML
              </Button>
              {!!bookmarks.length && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-[13px] font-normal"
                  onClick={() => transfer("export")}
                  disabled={busy}
                >
                  <FileDown />
                  导出全部
                </Button>
              )}
            </div>
          </div>
          {!!bookmarks.length && (
            <div className="mt-3 flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-muted-foreground" />
                <Input
                  ref={search}
                  aria-label="搜索书签"
                  placeholder="搜索标题、网址或文件夹"
                  autoComplete="off"
                  className="h-8 pl-9 pr-8 text-[13px] md:text-[13px]"
                  value={term}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && term && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      clearSearch();
                    }
                  }}
                  onChange={(e) => {
                    setTerm(e.target.value);
                    resetList();
                  }}
                />
                {term && (
                  <Button
                    size="icon-xs"
                    variant="outline"
                    aria-label="清空搜索"
                    className="absolute right-1 top-1 border-transparent"
                    onClick={clearSearch}
                  >
                    <X />
                  </Button>
                )}
              </div>
              <Select value={current} onValueChange={chooseFolder}>
                <SelectTrigger
                  size="sm"
                  aria-label="筛选文件夹"
                  className={cn(
                    "w-36 md:w-44 gap-1.5 px-2 text-[13px]",
                    current !== "all" && "text-iris border-iris/50",
                  )}
                >
                  <Folder />
                  <span className="flex-1 truncate text-left">
                    {current === "all"
                      ? "全部书签"
                      : current === "bar"
                        ? "书签栏"
                        : current.slice(7)}
                  </span>
                </SelectTrigger>
                <SelectContent position="popper" align="end" className="max-w-80">
                  <FolderOption value="all" name="全部书签" count={bookmarks.length} />
                  <FolderOption value="bar" name="书签栏" count={counts.get("") ?? 0} />
                  {folders.map((name) => (
                    <FolderOption
                      key={name}
                      name={name}
                      value={"folder:" + name}
                      count={counts.get(name)!}
                    />
                  ))}
                </SelectContent>
              </Select>
              <Select
                value={sort}
                onValueChange={(value) => {
                  setSort(value);
                  resetList();
                }}
              >
                <SelectTrigger
                  size="sm"
                  aria-label="书签排序"
                  className="w-28 gap-1 px-2 text-[13px]"
                >
                  <ArrowDownWideNarrow />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent position="popper" align="end">
                  <SelectItem value="original">添加顺序</SelectItem>
                  <SelectItem value="recent">最近添加</SelectItem>
                  <SelectItem value="title">按标题</SelectItem>
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      </header>
      <div
        ref={list}
        id="bookmarksContainer"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 md:px-6 [scrollbar-width:thin]"
      >
        <div className="mx-auto max-w-[900px]">
          {matches.length === 0 ? (
            <div className={S.emptyState}>
              {isPending ? (
                "正在加载书签…"
              ) : isError ? (
                "加载书签失败"
              ) : bookmarks.length ? (
                <>
                  <SearchX className="text-muted-foreground" />
                  <p>没有找到匹配的书签</p>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setFilter("all");
                      clearSearch();
                    }}
                  >
                    清除筛选
                  </Button>
                </>
              ) : (
                <>
                  <Bookmark className="text-iris" />
                  <h3 className="text-base font-medium text-foreground">还没有书签</h3>
                  <p>浏览网页时点击地址栏的星标{shortcut && "，或按 " + shortcut} 收藏当前页。</p>
                  <p>也可以从右上角导入其他浏览器的 HTML 书签文件。</p>
                </>
              )}
            </div>
          ) : (
            matches
              .slice(0, limit)
              .map((item) => (
                <BookmarkItem
                  key={item.id}
                  item={item}
                  action={action?.id === item.id ? action.kind : undefined}
                  setAction={setAction}
                  filtered={current !== "all"}
                  filterFolder={(folder) =>
                    chooseFolder(current !== "all" ? "all" : folder ? "folder:" + folder : "bar")
                  }
                />
              ))
          )}
          {action?.kind === "edit" && (
            <datalist id="bookmark-folders">
              {folders.map((name) => (
                <option value={name} key={name} />
              ))}
            </datalist>
          )}
          {limit < matches.length && (
            <Button
              variant="outline"
              className="mx-auto my-3 flex"
              onClick={() => setLimit(limit + pageSize)}
            >
              显示更多（剩余 {matches.length - limit} 条）
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
