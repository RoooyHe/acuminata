import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ExternalLink,
  FileDown,
  Highlighter,
  NotebookPen,
  X,
  Search,
  ChevronUp,
  ChevronDown,
  Plus,
  Minus,
} from "lucide-react";
import {
  maxNoteLength,
  maxTags,
  readingTags,
  type ReadingArticle,
  type Highlight,
  type ReadingEdit,
} from "../../../shared/reading-list";
import { api, fire } from "../../api";
import { useBrowser, useUi } from "../../store";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import * as S from "../../styles";

function markedText({ body, highlights }: ReadingArticle, match?: Highlight) {
  // 查找标记独立于持久摘录。即使横跨高亮边界，也保持正文的 UTF-16 偏移不变。
  function segment(start: number, end: number) {
    if (!match || match.start >= end || match.end <= start) return body.slice(start, end);
    const from = Math.max(start, match.start),
      to = Math.min(end, match.end);
    return (
      <span key={"part-" + start}>
        {body.slice(start, from)}
        <span data-reading-match className="bg-foreground text-background">
          {body.slice(from, to)}
        </span>
        {body.slice(to, end)}
      </span>
    );
  }
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const { start, end } of highlights) {
    parts.push(
      segment(cursor, start),
      <mark
        key={start}
        data-offset={start}
        className="bg-iris/20 text-foreground underline decoration-iris underline-offset-4"
      >
        {segment(start, end)}
      </mark>,
    );
    cursor = end;
  }
  parts.push(segment(cursor, body.length));
  return parts;
}

export function OfflineReader({
  article,
  profile,
  active,
}: {
  article: ReadingArticle;
  profile: string;
  active: boolean;
}) {
  const { id, progress, done, title, url, savedAt, body, highlights, truncated } = article;
  const scroll = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(window.innerWidth >= 1100);
  const [position, setPosition] = useState(progress);
  const last = useRef(progress);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const noteTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [fontSize, setFontSize] = useState(16);
  const [find, setFind] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const findBox = useRef<HTMLInputElement>(null);
  const matches = useMemo(() => {
    if (!find) return [];
    const literal = find.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return Array.from(body.matchAll(new RegExp(literal, "giu")), (hit) => ({
      start: hit.index,
      end: hit.index + hit[0].length,
    }));
  }, [body, find]);
  const match = matches[index];
  const content = useMemo(() => markedText(article, match), [article, match]);
  function step(direction: number) {
    if (matches.length) setIndex((index + direction + matches.length) % matches.length);
  }
  function showFind() {
    setFind((prev) => prev ?? "");
    findBox.current?.focus();
    findBox.current?.select();
  }
  useEffect(() => {
    if (!active) return;
    window.addEventListener("reading-find", showFind);
    return () => window.removeEventListener("reading-find", showFind);
  }, [active]);
  const [note, setNote] = useState(article.note);
  const [tags, setTags] = useState(article.tags.join("，"));
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const parsed = readingTags(tags);
  const invalid = parsed.length > maxTags || parsed.some((tag) => tag.length > 32);
  const dirty = note !== article.note || JSON.stringify(parsed) !== JSON.stringify(article.tags);
  function report(message: string, error = false) {
    if (useBrowser.getState().profileId === profile)
      useUi.getState().notify(message, error ? "error" : "success");
  }
  async function change(edit: ReadingEdit) {
    if (useBrowser.getState().profileId !== profile) return false;
    try {
      await api.editReadingArticle(profile, id, edit);
      return true;
    } catch (e) {
      report(e.message, true);
      return false;
    }
  }
  function flush() {
    if (!timer.current) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    void change({ type: "progress", value: last.current });
  }
  useLayoutEffect(() => {
    if (!active) return;
    const el = scroll.current!;
    el.scrollTop = ((el.scrollHeight - el.clientHeight) * last.current) / 10000;
    return flush;
  }, [active, id, side, fontSize, find === null]);
  useLayoutEffect(() => {
    if (active && match)
      text.current?.querySelector("[data-reading-match]")?.scrollIntoView({ block: "center" });
  }, [active, match, fontSize, side]);
  function track() {
    const el = scroll.current!;
    const max = el.scrollHeight - el.clientHeight;
    if (!active || !el.clientHeight || max <= 0) return;
    const value = Math.max(0, Math.min(10000, Math.round((10000 * el.scrollTop) / max)));
    if (last.current === value) return;
    last.current = value;
    setPosition(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 250);
  }
  async function highlight() {
    const selection = document.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    const root = text.current;
    if (
      !root ||
      !range ||
      !root.contains(range.startContainer) ||
      !root.contains(range.endContainer) ||
      !range.toString().trim()
    ) {
      report("请先选中正文中的一段文字", true);
      return;
    }
    const prefix = range.cloneRange();
    prefix.selectNodeContents(root);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length;
    if (await change({ type: "highlight", start, end: start + range.toString().length })) {
      selection?.removeAllRanges();
      setSide(true);
    }
  }
  useEffect(() => {
    if (!dirty || invalid) return;
    noteTimer.current = setTimeout(saveNote, 600);
    return () => clearTimeout(noteTimer.current);
  }, [note, tags, dirty, invalid]);
  async function saveNote() {
    clearTimeout(noteTimer.current);
    if (!dirty) return true;
    if (invalid) {
      report("最多 12 个标签，每个不超过 32 个字符", true);
      return false;
    }
    setSaving(true);
    const ok = await change({ type: "annotate", note, tags: parsed });
    setSaving(false);
    return ok;
  }
  async function download() {
    if (!(await saveNote())) return;
    setExporting(true);
    try {
      if (await api.exportReadingArticle(profile, id)) report("文章已导出");
    } catch (e) {
      report(e.message, true);
    } finally {
      setExporting(false);
    }
  }
  return (
    <section className="flex h-full min-h-0 flex-col gap-3">
      <div className="flex flex-wrap gap-2 items-center">
        <Button
          variant="outline"
          size="sm"
          onMouseDown={(e) => e.preventDefault()}
          onClick={async () => {
            if (
              ((await saveNote()) || confirm("笔记尚未保存，确定放弃修改？")) &&
              useBrowser.getState().profileId === profile
            )
              useUi.getState().openReading(null);
          }}
        >
          <ArrowLeft />
          返回稍后读
        </Button>
        <span className="mr-auto text-xs text-silver font-mono">{Math.round(position / 100)}%</span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="查找正文"
          title="查找正文"
          aria-expanded={find !== null}
          onClick={() => (find === null ? showFind() : setFind(null))}
        >
          <Search />
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void change({ type: "done", value: !done })}
        >
          {done ? "标为未读" : "标为已读"}
        </Button>
        <Button
          variant="outline"
          size="sm"
          onMouseDown={(e) => e.preventDefault()}
          onClick={highlight}
        >
          <Highlighter />
          摘录选中内容
        </Button>
        <Button variant="outline" size="sm" aria-expanded={side} onClick={() => setSide(!side)}>
          <NotebookPen />
          笔记与摘录
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={exporting || invalid || saving}
          onMouseDown={(e) => e.preventDefault()}
          onClick={download}
        >
          <FileDown />
          导出 Markdown
        </Button>
      </div>
      {find !== null && (
        <div className="flex gap-2 items-center">
          <Input
            autoFocus
            ref={findBox}
            type="text"
            maxLength={256}
            aria-label="在正文中查找"
            value={find}
            placeholder="在正文中查找"
            onChange={(e) => {
              setFind(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") setFind(null);
              if (e.key === "Enter") {
                e.preventDefault();
                step(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <span role="status" className="shrink-0 font-mono text-xs text-silver">
            {match ? index + 1 : 0} / {matches.length}
          </span>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={!matches.length}
            aria-label="上一处"
            onClick={() => step(-1)}
          >
            <ChevronUp />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            disabled={!matches.length}
            aria-label="下一处"
            onClick={() => step(1)}
          >
            <ChevronDown />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label="关闭正文查找"
            onClick={() => setFind(null)}
          >
            <X />
          </Button>
        </div>
      )}
      <div className="h-px bg-border">
        <div className="h-full bg-iris" style={{ width: position / 100 + "%" }} />
      </div>
      <div className="flex flex-1 min-h-0 gap-4">
        <div
          ref={scroll}
          onScroll={track}
          role="region"
          aria-label="离线阅读"
          tabIndex={0}
          className="min-w-0 flex-1 overflow-y-auto [scrollbar-width:thin]"
        >
          <article className="mx-auto max-w-[68ch] py-4 pr-3 pb-14 wrap-anywhere">
            <h2 className={S.panelTitle}>{title}</h2>
            <div className="mb-6 flex flex-wrap items-center gap-3 text-xs text-silver">
              <span title={url}>{new URL(url).hostname}</span>
              <span>保存于 {new Date(savedAt).toLocaleDateString()}</span>
              <Button variant="outline" size="xs" onClick={() => fire(api.openUrl(url))}>
                打开原网页
                <ExternalLink />
              </Button>
              <div className="flex gap-1.5 items-center ml-auto">
                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label="缩小正文字号"
                  disabled={fontSize <= 14}
                  onClick={() => setFontSize(fontSize - 2)}
                >
                  <Minus />
                </Button>
                <span className="font-mono">{fontSize}</span>
                <Button
                  variant="outline"
                  size="icon-xs"
                  aria-label="放大正文字号"
                  disabled={fontSize >= 28}
                  onClick={() => setFontSize(fontSize + 2)}
                >
                  <Plus />
                </Button>
              </div>
            </div>
            <div
              ref={text}
              id="offline-body"
              style={{ fontSize }}
              className="select-text whitespace-pre-wrap text-base leading-[1.4]"
            >
              {content}
            </div>
            {truncated && <p className="mt-6 text-sm text-silver">仅保存了前 60,000 个字符。</p>}
          </article>
        </div>
        <aside
          hidden={!side}
          className="w-[34%] min-w-52 max-w-80 overflow-y-auto border-l pl-4 pr-1 [scrollbar-width:thin]"
        >
          <h3 className={S.sectionTitle}>阅读笔记</h3>
          <Textarea
            aria-label="阅读笔记"
            className="mt-3 min-h-32 max-h-64"
            placeholder="写下你的想法…"
            maxLength={maxNoteLength}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onBlur={saveNote}
          />
          <Input
            aria-label="文章标签"
            placeholder="标签，用逗号分隔"
            className="my-2"
            value={tags}
            maxLength={512}
            onChange={(e) => setTags(e.target.value)}
            onBlur={() => {
              setTags(parsed.join("，"));
              void saveNote();
            }}
          />
          {invalid && (
            <p role="alert" className={S.sectionDesc}>
              最多 12 个标签，每个不超过 32 个字符。
            </p>
          )}
          <Button
            variant="outline"
            size="xs"
            disabled={!dirty || saving || invalid}
            onMouseDown={(e) => e.preventDefault()}
            onClick={saveNote}
          >
            {saving ? "保存中…" : dirty ? "保存笔记" : "笔记已保存"}
          </Button>
          <h3 className={"mt-6 " + S.sectionTitle}>摘录 · {highlights.length}</h3>
          {!highlights.length && (
            <p className={"pt-3 " + S.sectionDesc}>选中正文后点击「摘录选中内容」。</p>
          )}
          {highlights.map(({ start, end }, i) => (
            <div key={start} className="flex gap-1 items-start border-b py-3">
              <button
                type="button"
                className="flex-1 line-clamp-4 text-sm wrap-anywhere text-left cursor-pointer hover:text-iris"
                title="定位到正文"
                onClick={() =>
                  text.current
                    ?.querySelector('[data-offset="' + start + '"]')
                    ?.scrollIntoView({ block: "center" })
                }
              >
                {body.slice(start, end)}
              </button>
              <Button
                variant="outline"
                size="icon-xs"
                aria-label={"删除摘录 " + (i + 1)}
                onClick={() => void change({ type: "unhighlight", start, end })}
              >
                <X />
              </Button>
            </div>
          ))}
        </aside>
      </div>
    </section>
  );
}
