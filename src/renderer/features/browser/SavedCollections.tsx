import { useState } from "react";
import { Columns2, Pin } from "lucide-react";
import {
  maxPages,
  splitSide,
  type OrganizeTabs,
  type CollectionFile,
  type TabCollection,
} from "../../../shared/tab-workspace";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import * as S from "../../styles";
import { Rename } from "./Rename";

type Actions = {
  selectedIds: number[];
  run: (action: OrganizeTabs | CollectionFile) => Promise<boolean>;
};
export function SavedCollections({ entries, ...actions }: Actions & { entries: TabCollection[] }) {
  const [search, setSearch] = useState("");
  const term = search.trim().toLocaleLowerCase();
  const visible = entries.filter(
    (entry) =>
      !term ||
      entry.name.toLocaleLowerCase().includes(term) ||
      entry.pages.some((p) =>
        [p.title, p.url, p.group].some((v) => v?.toLocaleLowerCase().includes(term)),
      ),
  );
  return (
    <>
      <Input
        aria-label="搜索网页集合"
        placeholder="搜索集合、标题、网址或组名"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      {!visible.length && <p className={S.sectionDesc}>未找到匹配的集合</p>}
      {visible.map((entry) => (
        <CollectionCard key={entry.id} entry={entry} {...actions} />
      ))}
    </>
  );
}

function CollectionCard({ entry, run, selectedIds }: Actions & { entry: TabCollection }) {
  const { id, name, pages, savedAt: revision, splits = [] } = entry;
  const [selection, select] = useState<{ revision: number; indices: number[] }>({
    revision,
    indices: [],
  });
  const indices = selection.revision === revision ? selection.indices : [];
  const canAdd = pages.length + selectedIds.length <= maxPages;
  return (
    <div className="rounded-lg border p-4 space-y-3">
      <details>
        <summary className="cursor-pointer break-all text-sm">
          {name} · {pages.length} 页
          {splits.length > 0 && (
            <span className="ml-2 text-xs text-iris">{splits.length} 组分屏</span>
          )}
        </summary>
        <div className="flex items-center gap-2 flex-wrap my-3">
          <Button
            variant="outline"
            size="xs"
            disabled={!indices.length}
            onClick={() => void run({ type: "restore", id, indices, revision })}
          >
            打开所选 ({indices.length})
          </Button>
          <Button
            variant="destructive"
            size="xs"
            disabled={!indices.length || indices.length === pages.length}
            title="至少保留一个网页"
            onClick={() => {
              if (
                confirm(
                  "从「" + name + "」移除 " + indices.length + " 个网页？打开的标签不会关闭。",
                )
              )
                void run({ type: "removePages", id, indices, revision });
            }}
          >
            从集合移除
          </Button>
        </div>
        <ul className="max-h-72 overflow-y-auto divide-y border-y [scrollbar-width:thin]">
          {pages.map((page, i) => {
            const pair = splits.findIndex((s) => splitSide(s, i));
            return (
              <li key={i}>
                <label className="flex gap-2 items-center cursor-pointer py-2 text-xs">
                  <input
                    className="shrink-0 size-3.5 accent-iris"
                    type="checkbox"
                    aria-label={"选择集合页 " + page.title}
                    checked={indices.includes(i)}
                    onChange={(e) =>
                      select({
                        revision,
                        indices: e.target.checked
                          ? [...indices, i]
                          : indices.filter((j) => j !== i),
                      })
                    }
                  />
                  <span className="min-w-0" title={page.url}>
                    <span className="flex gap-1 items-center">
                      {page.pinned && <Pin size={12} className="shrink-0" aria-label="已固定" />}
                      {pair >= 0 && (
                        <span className="inline-flex gap-1 items-center shrink-0 text-iris">
                          <Columns2 size={12} />
                          {pair + 1}
                          {i === splits[pair].left ? "左" : "右"}
                        </span>
                      )}
                      {i === entry.active && <span className="text-iris shrink-0">首开</span>}
                      <span className="truncate">
                        {page.group && "[" + page.group + "] "}
                        {page.title || page.url}
                      </span>
                    </span>
                    <span className="block truncate text-silver">{page.url}</span>
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </details>
      <time className="block font-mono text-xs text-silver">
        {new Date(entry.savedAt).toLocaleString()}
      </time>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="xs" onClick={() => void run({ type: "restore", id })}>
          恢复集合
        </Button>
        <Rename name={name} save={(name) => run({ type: "rename", id, name })} />
        <Button variant="outline" size="xs" onClick={() => void run({ type: "export", id })}>
          导出
        </Button>
        <Button
          variant="destructive"
          size="xs"
          onClick={() => {
            if (confirm("删除集合「" + name + "」？已打开的网页会保留。"))
              void run({ type: "delete", id });
          }}
        >
          删除
        </Button>
      </div>
      {selectedIds.length > 0 && (
        <Button
          variant="outline"
          size="xs"
          disabled={!canAdd}
          onClick={() => void run({ type: "append", id, ids: selectedIds, revision })}
        >
          {canAdd
            ? "追加所选标签 (" + selectedIds.length + ")"
            : "还可追加 " + (maxPages - pages.length) + " 页"}
        </Button>
      )}
    </div>
  );
}
