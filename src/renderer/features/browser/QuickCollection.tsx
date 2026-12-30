import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Layers } from "lucide-react";
import type { TabCollection } from "../../../shared/tab-workspace";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { collectionMatches } from "./quick-find-model";

export function QuickCollection({
  entry,
  term,
  busy,
  close,
  restore,
}: {
  entry: TabCollection;
  term: string;
  busy: boolean;
  close: () => void;
  restore: (indices: number[]) => void;
}) {
  const initial = term && collectionMatches(entry, term).length ? term : "";
  const [search, setSearch] = useState(initial);
  const [selected, setSelected] = useState<number[]>([]);
  const visible = useMemo(() => collectionMatches(entry, search), [entry, search]);
  const all = visible.length > 0 && visible.every((i) => selected.includes(i));
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    function focus() {
      field.current?.focus();
      field.current?.select();
    }
    focus();
    window.addEventListener("quick-focus", focus);
    return () => window.removeEventListener("quick-focus", focus);
  }, []);
  return (
    <section
      aria-label="选择集合网页"
      className="mx-auto flex h-full max-w-3xl flex-col gap-3"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          event.preventDefault();
          close();
        }
      }}
    >
      <div className="flex items-center gap-3">
        <Button variant="outline" size="sm" onClick={close}>
          <ArrowLeft />
          返回结果
        </Button>
        <h2 className="min-w-0 truncate text-lg font-medium tracking-tight">{entry.name}</h2>
        <span className="ml-auto shrink-0 text-xs text-silver">共 {entry.pages.length} 页</span>
      </div>
      <Input
        ref={field}
        aria-label="筛选集合内网页"
        placeholder="搜索网页标题、网址或组名"
        autoComplete="off"
        spellCheck={false}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        maxLength={256}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          size="xs"
          disabled={!visible.length}
          onClick={() =>
            setSelected(
              all
                ? selected.filter((i) => !visible.includes(i))
                : [...new Set([...selected, ...visible])],
            )
          }
        >
          {all ? "取消选择匹配项" : "选择匹配项"}
        </Button>
        <Button
          variant="outline"
          size="xs"
          disabled={!selected.length}
          onClick={() => setSelected([])}
        >
          清空选择
        </Button>
        <span className="ml-auto text-xs text-silver">已选 {selected.length} 页</span>
        <Button
          variant="outline"
          size="sm"
          disabled={!selected.length || busy}
          onClick={() => restore(selected)}
        >
          <Layers />
          打开所选网页
        </Button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border [scrollbar-width:thin]">
        {!visible.length && <p className="p-5 text-sm text-silver">集合中没有匹配的网页</p>}
        {visible.map((i) => {
          const page = entry.pages[i];
          return (
            <label
              key={i}
              className="flex cursor-pointer items-center gap-3 border-b px-4 py-3 last:border-b-0 hover:text-iris"
            >
              <input
                type="checkbox"
                className="accent-iris"
                checked={selected.includes(i)}
                onChange={(e) =>
                  setSelected(e.target.checked ? [...selected, i] : selected.filter((n) => n !== i))
                }
              />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{page.title || page.url}</span>
                <span className="block truncate text-xs text-silver">{page.url}</span>
              </span>
              {page.group && (
                <span className="max-w-28 truncate text-xs text-iris">{page.group}</span>
              )}
            </label>
          );
        })}
      </div>
    </section>
  );
}
