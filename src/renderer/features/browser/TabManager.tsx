import { Fragment, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Columns2, Copy, Folder, Layers, Pin, VolumeX } from "lucide-react";
import { api, fire } from "../../api";
import { useBrowser, useUi } from "../../store";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import * as S from "../../styles";
import {
  canSavePage,
  duplicateTabs,
  maxCollections,
  maxPages,
  splitSide,
  type OrganizeTabs,
  type CollectionFile,
} from "../../../shared/tab-workspace";

import { Rename } from "./Rename";
import { SavedCollections } from "./SavedCollections";

export function TabManager({ active }: { active: boolean }) {
  const { tabs, activeTabId, profileId, splits, split } = useBrowser();
  const notify = useUi((s) => s.notify);
  const [term, search] = useState("");
  const [group, setGroup] = useState("");
  const [name, setName] = useState("");
  const [selection, select] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const collectionInput = useRef<HTMLInputElement>(null);
  const {
    data: collections = [],
    isError,
    isPending,
  } = useQuery({
    queryKey: ["tabCollections", profileId],
    queryFn: () => api.getTabCollections(profileId),
    enabled: active,
  });
  if (!active) return null;
  const current = tabs.find((t) => t.id === activeTabId);
  const matches = tabs.filter((t) =>
    [t.url, t.title, t.group].some((s) => s?.toLowerCase().includes(term.trim().toLowerCase())),
  );
  const checked = new Set(selection);
  const selected = matches.filter((t) => checked.has(t.id));
  const ids = selected.map((t) => t.id);
  const movable = selected.length > 0 && !selected.some((t) => t.pinned);
  const closable = selected.filter((t) => !t.pinned).map((t) => t.id);
  const candidates = selected.length ? selected : matches;
  const eligible = candidates.filter((t) => canSavePage(t.url));
  const duplicates = duplicateTabs(tabs, activeTabId, splits);
  const groups = new Map<string, number[]>();
  for (const t of tabs)
    if (t.group) {
      if (!groups.has(t.group)) groups.set(t.group, []);
      groups.get(t.group)!.push(t.id);
    }
  async function run(action: OrganizeTabs | CollectionFile) {
    if (busy) return false;
    setBusy(true);
    try {
      if (action.type === "import" || action.type === "export") {
        const count = await api.tabCollectionFile(profileId, action);
        if (count === null || useBrowser.getState().profileId !== profileId) return false;
        notify((action.type === "import" ? "已导入 " : "已导出 ") + count + " 个集合");
        return true;
      }
      const count = await api.organizeTabs(profileId, action);
      if (useBrowser.getState().profileId !== profileId) return false;
      if (action.type === "save") {
        notify("已保存 " + count + " 个网页");
        setName("");
      }
      if (action.type === "group") setGroup("");
      if (action.type === "append") notify("已追加 " + count + " 个网页");
      if (action.type === "removePages") notify("已从集合中移除 " + count + " 个网页");
      if (action.type === "close") {
        notify(
          "已关闭 " + count + " 个标签" + (count < action.ids.length ? "，其余标签已保留" : ""),
        );
        select([]);
      }
      return true;
    } catch (e) {
      if (useBrowser.getState().profileId === profileId)
        notify(e instanceof Error ? e.message : "操作失败", "error");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <div className={S.panelHeader}>
        <h2 className={S.panelTitle}>标签管理</h2>
        <Button
          className="xl:hidden"
          variant="outline"
          size="xs"
          onClick={() => {
            collectionInput.current?.scrollIntoView({ block: "center" });
            collectionInput.current?.focus();
          }}
        >
          <Layers />
          网页集合
        </Button>
        <span className={S.sectionDesc}>
          {tabs.length} 个标签 · {groups.size} 个分组 · 已选 {ids.length} 个
        </span>
      </div>
      <fieldset
        disabled={busy}
        className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_360px]"
      >
        <div className="min-w-0 space-y-3">
          <Input
            aria-label="搜索打开的标签"
            placeholder="搜索标题、网址或标签组"
            value={term}
            onChange={(e) => {
              search(e.target.value);
              select([]);
            }}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!matches.length}
              onClick={() => select(matches.map((t) => t.id))}
            >
              全选{term ? "结果" : ""}
            </Button>
            <Button variant="outline" size="sm" disabled={!ids.length} onClick={() => select([])}>
              清除选择
            </Button>
            <Button
              variant="outline"
              size="sm"
              title="在全部标签中查找地址完全相同的网页，保留固定、当前和分屏标签"
              disabled={!duplicates.length}
              onClick={() => {
                search("");
                select(duplicates);
              }}
            >
              <Copy />
              选中重复项 ({duplicates.length})
            </Button>
            <Button
              variant="destructive"
              size="sm"
              className="ml-auto"
              disabled={!closable.length}
              onClick={() => {
                if (confirm("关闭选中的 " + closable.length + " 个未固定标签？"))
                  void run({ type: "close", ids: closable });
              }}
            >
              关闭所选 ({closable.length})
            </Button>
          </div>
          <form
            className="flex flex-wrap gap-2 items-center"
            onSubmit={(e) => {
              e.preventDefault();
              if (movable && group.trim()) void run({ type: "group", ids, name: group.trim() });
            }}
          >
            <Input
              className="min-w-36 flex-1 h-8"
              list="tab-group-options"
              aria-label="标签组名称"
              maxLength={40}
              placeholder="输入新组名或选择已有组"
              value={group}
              onChange={(e) => setGroup(e.target.value)}
            />
            <datalist id="tab-group-options">
              {Array.from(groups.keys(), (g) => (
                <option key={g} value={g} />
              ))}
            </datalist>
            <Button variant="outline" size="sm" disabled={!movable || !group.trim()}>
              加入分组
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!selected.some((t) => t.group)}
              onClick={() =>
                void run({
                  type: "group",
                  ids: selected.filter((t) => t.group).map((t) => t.id),
                  name: "",
                })
              }
            >
              移出分组
            </Button>
          </form>
          {selected.some((t) => t.pinned) && (
            <p className={S.sectionDesc}>固定标签不会被批量关闭，取消固定后可加入分组。</p>
          )}
          <ul className={S.dataList}>
            {!matches.length && <li className={S.emptyState}>没有找到匹配的标签</li>}
            {matches.map((t, i) => {
              const g = t.group;
              const pairIndex = splits.findIndex((p) => splitSide(p, t.id));
              const side = splitSide(splits[pairIndex], t.id);
              return (
                <Fragment key={t.id}>
                  {g && matches[i - 1]?.group !== g && (
                    <li className="flex items-center flex-wrap gap-2 px-4 py-2 border-b text-xs">
                      <Button
                        variant="outline"
                        size="xs"
                        className="max-w-52 text-iris"
                        title="选择整个标签组"
                        onClick={() => {
                          search("");
                          select(groups.get(g)!);
                        }}
                      >
                        <Folder />
                        <span className="truncate">{g}</span>
                        {groups.get(g)?.length}
                      </Button>
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => void run({ type: "fold", group: g })}
                      >
                        {t.folded ? "展开" : "折叠"}
                      </Button>
                      <Rename
                        key={g}
                        name={g}
                        save={(name) => run({ type: "renameGroup", group: g, name })}
                      />
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => void run({ type: "renameGroup", group: g, name: "" })}
                      >
                        解散
                      </Button>
                    </li>
                  )}
                  <li className={S.dataRow}>
                    <input
                      type="checkbox"
                      aria-label={"选择 " + t.title}
                      className="size-4 shrink-0 cursor-pointer accent-iris"
                      checked={checked.has(t.id)}
                      onChange={(e) =>
                        select(e.target.checked ? [...ids, t.id] : ids.filter((id) => id !== t.id))
                      }
                    />
                    <button
                      type="button"
                      className={S.dataMain}
                      title={t.url}
                      onClick={() => fire(api.activateBrowserTab(t.id))}
                    >
                      <span className="flex items-center gap-1.5 text-sm">
                        {t.pinned && <Pin size={13} aria-label="已固定" />}
                        {t.muted && <VolumeX size={13} aria-label="静音" />}
                        {t === current && <span className="text-iris text-xs">当前</span>}
                        {side && (
                          <span className="text-iris text-xs">
                            {splits.length > 1 ? pairIndex + 1 + " · " : ""}
                            {side === "left" ? "左" : "右"}侧
                          </span>
                        )}
                        <span className="truncate">{t.url ? t.title : "新标签页"}</span>
                      </span>
                      <span className="block truncate text-xs text-silver">{t.url}</span>
                    </button>
                    {side && (
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => fire(api.browserTabCommand(t.id, { type: "exitSplit" }))}
                      >
                        解除分屏
                      </Button>
                    )}
                    {t !== current && !splitSide(split, t.id) && (
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={!t.url || !current?.url || !!current.reader}
                        onClick={() =>
                          api
                            .browserTabCommand(t.id, { type: "split" })
                            .catch((e) => notify(e.message, "error"))
                        }
                      >
                        <Columns2 />
                        分屏
                      </Button>
                    )}
                  </li>
                </Fragment>
              );
            })}
          </ul>
        </div>
        <aside className="min-w-0 space-y-3">
          <h3 className="flex items-center gap-2 text-sm font-medium">
            <Layers size={16} className="text-iris" />
            网页集合{" "}
            <span className="text-silver">
              {collections.length} / {maxCollections}
            </span>
          </h3>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="xs"
              disabled={collections.length >= maxCollections}
              onClick={() => void run({ type: "import" })}
            >
              导入 JSON
            </Button>
            <Button
              variant="outline"
              size="xs"
              disabled={!collections.length}
              onClick={() => void run({ type: "export" })}
            >
              导出全部
            </Button>
          </div>
          <p className={S.sectionDesc}>
            保存{ids.length ? "所选" : term ? "搜索结果中的" : "全部"}
            网页。恢复会保留现有标签，按需加载。
          </p>
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (eligible.length && eligible.length <= maxPages && name.trim())
                void run({ type: "save", ids: eligible.map((t) => t.id), name: name.trim() });
            }}
          >
            <Input
              ref={collectionInput}
              aria-label="集合名称"
              placeholder="集合名称"
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              variant="outline"
              disabled={
                !name.trim() ||
                !eligible.length ||
                eligible.length > maxPages ||
                collections.length >= maxCollections
              }
            >
              保存 ({eligible.length})
            </Button>
          </form>
          {eligible.length !== candidates.length && (
            <p className={S.sectionDesc}>
              已跳过 {candidates.length - eligible.length} 个空白、本地或含登录信息的地址。
            </p>
          )}
          {eligible.length > maxPages && (
            <p className={S.sectionDesc}>每个集合最多保存 {maxPages} 个网页，请缩小选择范围。</p>
          )}
          {isError ? (
            <p role="alert">无法加载网页集合</p>
          ) : isPending ? (
            <p role="status">正在加载集合…</p>
          ) : (
            !collections.length && <p className={S.emptyState}>尚未保存网页集合</p>
          )}
          {collections.length > 0 && (
            <SavedCollections
              entries={collections}
              selectedIds={ids.length ? eligible.map((t) => t.id) : []}
              run={run}
            />
          )}
        </aside>
      </fieldset>
    </section>
  );
}
