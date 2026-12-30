import { Fragment, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  NotebookPen,
  Trash2,
  X,
} from "lucide-react";
import { cn } from "cn";
import {
  readingFilters,
  readingOrders,
  type ReadingBatch,
  type ReadingArchive,
  readingPageSize,
  type ReadingEdit,
  type ReadingQuery,
} from "../../../shared/reading-list";
import { api } from "../../api";
import { useBrowser, useUi } from "../../store";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import * as S from "../../styles";
import { OfflineReader } from "./OfflineReader";

const names = { all: "全部", unread: "未读", done: "已读", annotated: "有批注" };
const orders = { newest: "最近保存", oldest: "最早保存", title: "按标题", progress: "进度优先" };
export function ReadingPanel({ active }: { active: boolean }) {
  const profile = useBrowser((s) => s.profileId);
  const { readingId, openReading, notify } = useUi();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState<ReadingQuery>({ filter: "all", search: "", page: 0 });
  const [selection, setSelection] = useState<string[] | null>(null);
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setSelection(null);
    setLabel("");
  }, [query, readingId]);
  useEffect(() => {
    if (search.trim() === query.search) return;
    const timer = setTimeout(
      () => setQuery((prev) => ({ ...prev, search: search.trim(), page: 0 })),
      180,
    );
    return () => clearTimeout(timer);
  }, [search, query.search]);
  // 两项查询仅读本地 SQLite，系统离线时也不能因网络状态暂停。
  const list = useQuery({
    queryKey: ["readingList", profile, query],
    queryFn: () => api.getReadingList(profile, query),
    networkMode: "always",
    enabled: active && !readingId,
  });
  const article = useQuery({
    queryKey: ["readingArticle", readingId, profile],
    queryFn: () => api.getReadingArticle(profile, readingId!),
    networkMode: "always",
    gcTime: 0,
    enabled: active && !!readingId,
  });
  const { data } = list;
  const ids = data?.items.map((item) => item.id) ?? [];
  const selected = ids.filter((id) => selection?.includes(id));
  function toggle(id: string) {
    setSelection(
      selected.includes(id) ? selected.filter((value) => value !== id) : [...selected, id],
    );
  }
  async function batch(action: ReadingBatch) {
    if (!selected.length || busy) return;
    if (
      action.type === "remove" &&
      !confirm("永久移除所选 " + selected.length + " 篇文章及其笔记和摘录？此操作无法撤销。")
    )
      return;
    setBusy(true);
    try {
      await api.batchReadingArticles(profile, selected, action);
      if (useBrowser.getState().profileId !== profile) return;
      notify("已处理 " + selected.length + " 篇文章");
      setSelection(null);
      setLabel("");
    } catch (e) {
      if (useBrowser.getState().profileId === profile) notify(e.message, "error");
    } finally {
      setBusy(false);
    }
  }
  async function archive(action: ReadingArchive) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await api.readingArchiveFile(profile, action);
      if (!result || useBrowser.getState().profileId !== profile) return;
      if (action.type === "import") {
        notify("已导入 " + result.count + " 篇，跳过 " + result.skipped + " 篇重复文章");
        if (result.count) {
          setSearch("");
          setQuery({ filter: "all", search: "", page: 0 });
        }
      } else notify("已导出 " + result.count + " 篇文章");
    } catch (e) {
      if (useBrowser.getState().profileId === profile) notify(e.message, "error");
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    if (data && !data.items.length && query.page > 0)
      setQuery((prev) => ({ ...prev, page: Math.max(0, prev.page - 1) }));
  }, [data, query.page]);
  async function change(id: string, edit: ReadingEdit) {
    if (edit.type === "remove" && !confirm("移除这篇离线文章及其笔记和摘录？此操作无法撤销。"))
      return;
    try {
      await api.editReadingArticle(profile, id, edit);
    } catch (e) {
      if (useBrowser.getState().profileId === profile) notify(e.message, "error");
    }
  }
  if (readingId) {
    if (article.data)
      return (
        <OfflineReader key={readingId} article={article.data} profile={profile} active={active} />
      );
    return (
      <div className={S.emptyState}>
        {article.isError ? "文章已移除或无法读取" : "正在打开离线文章…"}
        <Button variant="outline" size="sm" onClick={() => openReading(null)}>
          返回稍后读
        </Button>
      </div>
    );
  }
  const pages = Math.ceil((data?.total ?? 0) / readingPageSize);
  return (
    <section>
      <div className={S.panelHeader}>
        <h2 className={S.panelTitle}>稍后读</h2>
        {data && (
          <span className={cn(S.sectionDesc, "mr-auto")}>
            {data.unread} 篇未读 · {data.total} 篇匹配
          </span>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => archive({ type: "import" })}
        >
          导入备份
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={busy}
          title="导出当前用户的所有文章、笔记和摘录"
          onClick={() => archive({ type: "export" })}
        >
          导出全部
        </Button>
      </div>
      <Input
        id="reading-search"
        type="search"
        aria-label="搜索稍后读"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        maxLength={256}
        placeholder="搜索标题、网址、正文、笔记或标签"
      />
      <div className="my-4 flex items-center gap-2 flex-wrap">
        {readingFilters.map((filter) => (
          <Button
            variant="outline"
            size="sm"
            key={filter}
            aria-pressed={query.filter === filter}
            className="aria-pressed:text-iris aria-pressed:border-iris/60"
            onClick={() => setQuery({ ...query, filter, page: 0 })}
          >
            {names[filter]}
          </Button>
        ))}
        {query.tag && (
          <Button
            variant="outline"
            size="sm"
            className="text-iris"
            aria-label="清除标签筛选"
            onClick={() => setQuery({ ...query, tag: undefined, page: 0 })}
          >
            <span className="max-w-36 truncate">#{query.tag}</span>
            <X />
          </Button>
        )}
        <Select
          value={query.order ?? "newest"}
          onValueChange={(order) =>
            setQuery({ ...query, order: order as ReadingQuery["order"], page: 0 })
          }
        >
          <SelectTrigger aria-label="文章排序" size="sm" className="ml-auto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {readingOrders.map((key) => (
              <SelectItem key={key} value={key}>
                {orders[key]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="outline"
          size="sm"
          disabled={busy || !ids.length}
          aria-pressed={!!selection}
          onClick={() => setSelection(selection ? null : [])}
        >
          {selection ? "取消选择" : "批量管理"}
        </Button>
      </div>
      {selection && !!ids.length && (
        <fieldset
          disabled={busy}
          className="mb-4 flex flex-wrap gap-2 items-center border rounded-lg p-3"
        >
          <Button
            variant="outline"
            size="xs"
            onClick={() => setSelection(selected.length === ids.length ? [] : ids)}
          >
            {selected.length === ids.length ? "取消全选" : "本页全选"}
          </Button>
          <span className={cn(S.sectionDesc, "mr-auto")}>已选 {selected.length} 篇</span>
          <Button
            variant="outline"
            size="xs"
            disabled={!selected.length}
            onClick={() => batch({ type: "done", value: true })}
          >
            标为已读
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={!selected.length}
            onClick={() => batch({ type: "done", value: false })}
          >
            标为未读
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={!selected.length}
            onClick={() => archive({ type: "export", ids: selected })}
          >
            导出所选
          </Button>
          <Button
            variant="destructive"
            size="xs"
            disabled={!selected.length}
            onClick={() => batch({ type: "remove" })}
          >
            移除所选
          </Button>
          <div className="flex w-full gap-2 items-center">
            <Input
              aria-label="批量标签"
              value={label}
              maxLength={32}
              placeholder="输入一个标签"
              onChange={(e) => setLabel(e.target.value)}
              className="h-8 flex-1 min-w-0"
            />
            <Button
              variant="outline"
              size="xs"
              disabled={!selected.length || !label.trim() || /[,，、]/.test(label)}
              onClick={() => batch({ type: "tag", tag: label.trim() })}
            >
              添加标签
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={!selected.length || !label.trim() || /[,，、]/.test(label)}
              onClick={() => batch({ type: "untag", tag: label.trim() })}
            >
              移除标签
            </Button>
          </div>
        </fieldset>
      )}
      {list.isPending ? (
        <p role="status">正在加载稍后读…</p>
      ) : list.isError ? (
        <p role="alert">无法加载稍后读</p>
      ) : !data?.items.length ? (
        <div className={S.emptyState}>
          <BookOpen className="text-iris" />
          {query.search || query.tag || query.filter !== "all"
            ? "没有匹配的文章"
            : "在网页工具或阅读模式中点击「加入稍后读」，就可以离线阅读。"}
        </div>
      ) : (
        <ul className={S.dataList}>
          {data.items.map((item) => (
            <li key={item.id} className={cn(S.dataRow, "flex-wrap")}>
              {selection && (
                <input
                  type="checkbox"
                  className="accent-iris"
                  disabled={busy}
                  checked={selected.includes(item.id)}
                  aria-label={"选择 " + item.title}
                  onChange={() => toggle(item.id)}
                />
              )}
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  className="w-full text-left cursor-pointer group"
                  disabled={busy}
                  onClick={() => (selection ? toggle(item.id) : openReading(item.id))}
                >
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-silver">
                    <span className={item.done ? "" : "text-iris"}>
                      {item.done
                        ? "已读"
                        : item.progress
                          ? "读至 " + Math.round(item.progress / 100) + "%"
                          : "未读"}
                    </span>
                    <span className="truncate max-w-48">{new URL(item.url).hostname}</span>
                    <time>{new Date(item.savedAt).toLocaleDateString()}</time>
                    {item.highlightCount > 0 && (
                      <span className="flex gap-1">
                        <Highlighter size={13} />
                        {item.highlightCount}
                      </span>
                    )}
                    {item.hasNote && <NotebookPen size={13} aria-label="有笔记" />}
                  </span>
                  <span className="block truncate text-base my-1.5 group-hover:text-iris">
                    {item.title}
                  </span>
                  <span className="block truncate text-xs text-silver">{item.preview}</span>
                </button>
                {item.tags.length > 0 && (
                  <span className="block mt-2 text-xs text-iris wrap-anywhere">
                    {item.tags.map((t, i) => (
                      <Fragment key={t}>
                        {i > 0 ? "　" : ""}
                        <button
                          type="button"
                          className="cursor-pointer hover:underline"
                          title="按此标签筛选"
                          disabled={busy}
                          onClick={() => setQuery({ ...query, tag: t, page: 0 })}
                        >
                          #{t}
                        </button>
                      </Fragment>
                    ))}
                  </span>
                )}
              </div>
              {!selection && (
                <>
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => void change(item.id, { type: "done", value: !item.done })}
                  >
                    {!item.done && <Check />}
                    {item.done ? "标为未读" : "标为已读"}
                  </Button>
                  <Button
                    variant="destructive"
                    size="icon-xs"
                    aria-label={"移除 " + item.title}
                    onClick={() => void change(item.id, { type: "remove" })}
                  >
                    <Trash2 />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-5 flex items-center justify-center gap-3">
          <Button
            variant="outline"
            size="sm"
            disabled={query.page === 0}
            onClick={() => setQuery({ ...query, page: query.page - 1 })}
          >
            <ChevronLeft />
            上一页
          </Button>
          <span className="text-xs font-mono">
            {query.page + 1} / {pages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={query.page + 1 >= pages}
            onClick={() => setQuery({ ...query, page: query.page + 1 })}
          >
            下一页
            <ChevronRight />
          </Button>
        </div>
      )}
    </section>
  );
}
