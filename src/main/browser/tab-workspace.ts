import { randomUUID } from "node:crypto";
import type { BrowserTabState } from "../../shared/types";
import { indexSplits, remapSplits } from "./split-layout.ts";
import {
  canSavePage,
  maxCollections,
  maxPages,
  type OrganizeTabs,
  type TabCollection,
  type TabFlags,
  type SplitView,
} from "../../shared/tab-workspace.ts";

type Member = TabFlags & { id: number };

// 保持同组连续，固定区独立。沿用原 Map，内核各模块都持有它的引用。
export function arrangeTabs<T extends Member>(tabs: Map<number, T>) {
  const pinned: T[] = [];
  const segments: T[][] = [];
  const groups = new Map<string, T[]>();
  for (const tab of tabs.values()) {
    if (tab.pinned) {
      tab.group = undefined;
      tab.folded = false;
      pinned.push(tab);
    } else if (!tab.group) {
      tab.folded = false;
      segments.push([tab]);
    } else {
      let members = groups.get(tab.group);
      if (!members) {
        members = [];
        groups.set(tab.group, members);
        segments.push(members);
      } else tab.folded = members[0].folded;
      members.push(tab);
    }
  }
  tabs.clear();
  for (const tab of pinned) tabs.set(tab.id, tab);
  for (const segment of segments) for (const tab of segment) tabs.set(tab.id, tab);
}

export function collection(
  name: string,
  tabs: BrowserTabState[],
  activeId: number,
  splits?: SplitView[],
): TabCollection {
  const eligible = tabs.filter((t) => canSavePage(t.url));
  if (!eligible.length) throw new Error("请选择可保存的 HTTP 或 HTTPS 网页");
  if (eligible.length > maxPages) throw new Error("一个集合最多保存 " + maxPages + " 个网页");
  return {
    id: randomUUID(),
    name,
    savedAt: Date.now(),
    splits: indexSplits(
      splits,
      eligible.map((t) => t.id),
    ),
    active: Math.max(
      0,
      eligible.findIndex((t) => t.id === activeId),
    ),
    pages: eligible.map(({ url, title, pinned, muted, group, folded }) => ({
      url,
      title: title.slice(0, 512),
      pinned,
      muted,
      group,
      folded,
    })),
  };
}

// 按原有页序取子集，重算当前页和仍然完整的分屏配对。
export function subset(entry: TabCollection, indices: number[], remove = false): TabCollection {
  const selected = new Set(indices);
  if (
    !selected.size ||
    selected.size !== indices.length ||
    indices.some((i) => !Number.isInteger(i) || !entry.pages[i])
  )
    throw new Error("集合内容已变化，请重新选择");
  const keep = entry.pages.map((_, i) => i).filter((i) => selected.has(i) !== remove);
  if (!keep.length) throw new Error("请至少保留一个网页，或直接删除集合");
  return {
    ...entry,
    pages: keep.map((i) => entry.pages[i]),
    active: Math.max(0, keep.indexOf(entry.active)),
    splits: indexSplits(entry.splits, keep),
  };
}

function append(entry: TabCollection, extra: TabCollection) {
  const offset = entry.pages.length;
  if (offset + extra.pages.length > maxPages)
    throw new Error("一个集合最多保存 " + maxPages + " 个网页");
  const names = new Set(entry.pages.flatMap((page) => (page.group ? [page.group] : [])));
  return {
    ...entry,
    pages: [...entry.pages, ...restorePages(extra, names)],
    splits: [...(entry.splits ?? []), ...remapSplits(extra.splits, (i) => i + offset)],
  };
}

export function restorePages(saved: TabCollection, taken: Set<string>) {
  if (
    !saved.pages.length ||
    saved.pages.length > maxPages ||
    saved.pages.some((p) => !canSavePage(p.url))
  )
    throw new Error("该集合无法恢复");
  const names = new Map<string, string>();
  return saved.pages.map((page) => {
    if (!page.group) return page;
    if (!names.has(page.group)) {
      let next = page.group;
      for (let n = 2; taken.has(next); n++) next = page.group.slice(0, 32) + " · " + n;
      names.set(page.group, next);
      taken.add(next);
    }
    return { ...page, group: names.get(page.group) };
  });
}

export function createTabWorkspace<T extends Member>({
  tabs,
  checkProfile,
  read,
  write,
  getState,
  notify,
  restore,
  requestClose,
}: {
  tabs: Map<number, T>;
  checkProfile: (id: string) => void;
  read: () => TabCollection[];
  write: (entries: TabCollection[]) => void;
  getState: () => { tabs: BrowserTabState[]; activeTabId: number; splits?: SplitView[] };
  notify: () => void;
  restore: (pages: TabCollection["pages"], active: number, splits?: SplitView[]) => void;
  requestClose: (tab: T) => Promise<boolean>;
}) {
  function list(id: string) {
    checkProfile(id);
    return read();
  }
  function importCollections(id: string, incoming: Omit<TabCollection, "id">[]) {
    const entries = list(id);
    if (entries.length + incoming.length > maxCollections)
      throw new Error("集合数量超出上限，还可导入 " + (maxCollections - entries.length) + " 个");
    const taken = new Set(entries.map((entry) => entry.name));
    const imported = incoming.map((entry) => {
      let name = entry.name;
      for (let n = 2; taken.has(name); n++) name = entry.name.slice(0, 32) + " · " + n;
      taken.add(name);
      return { ...entry, id: randomUUID(), name };
    });
    write([...imported, ...entries]);
    return imported.length;
  }
  function update(
    entries: TabCollection[],
    entry: TabCollection,
    revision: number,
    next: TabCollection,
  ) {
    if (entry.savedAt !== revision) throw new Error("集合已更新，请重新选择");
    write(
      entries.map((e) =>
        e === entry ? { ...next, savedAt: Math.max(Date.now(), revision + 1) } : e,
      ),
    );
  }
  async function organize(id: string, action: OrganizeTabs) {
    checkProfile(id);
    const all = [...tabs.values()];
    const groupNames = new Set(all.flatMap((t) => (t.group ? [t.group] : [])));
    if (action.type === "fold" || action.type === "renameGroup") {
      const members = all.filter((t) => t.group === action.group);
      if (!members.length) throw new Error("标签组已不存在");
      if (action.type === "fold") {
        const folded = !members[0].folded;
        for (const tab of members) tab.folded = folded;
      } else {
        if (action.name !== action.group && groupNames.has(action.name))
          throw new Error("已有同名标签组");
        for (const tab of members) {
          tab.group = action.name || undefined;
          tab.folded = false;
        }
      }
      notify();
      return members.length;
    }
    if ("ids" in action) {
      const wanted = new Set(action.ids);
      const selected = all.filter((t) => wanted.has(t.id));
      if (!selected.length || wanted.size !== selected.length)
        throw new Error("标签已变化，请重新选择");
      if (action.type === "group") {
        if (selected.some((t) => t.pinned)) throw new Error("请先取消固定，再加入标签组");
        for (const tab of selected) {
          tab.group = action.name || undefined;
          tab.folded = false;
        }
        if (action.name) for (const tab of all) if (tab.group === action.name) tab.folded = false;
        arrangeTabs(tabs);
        notify();
        return selected.length;
      }
      if (action.type === "close") {
        let count = 0;
        for (const tab of selected.reverse()) {
          checkProfile(id);
          if (tab.pinned || !tabs.has(tab.id)) continue;
          if (!(await requestClose(tab))) break;
          count++;
        }
        return count;
      }
      const entries = read();
      const state = getState();
      const chosen = state.tabs.filter((t) => wanted.has(t.id));
      if (action.type === "append") {
        const entry = entries.find((e) => e.id === action.id);
        if (!entry) throw new Error("集合已不存在");
        const extra = collection(entry.name, chosen, state.activeTabId, state.splits);
        update(entries, entry, action.revision, append(entry, extra));
        return extra.pages.length;
      }
      if (entries.length >= maxCollections)
        throw new Error("最多保存 " + maxCollections + " 个网页集合");
      if (entries.some((e) => e.name === action.name)) throw new Error("已有同名集合");
      const saved = collection(action.name, chosen, state.activeTabId, state.splits);
      write([saved, ...entries]);
      return saved.pages.length;
    }
    const entries = read();
    const entry = entries.find((e) => e.id === action.id);
    if (!entry) throw new Error("集合已不存在");
    if (action.type === "delete") write(entries.filter((e) => e !== entry));
    if (action.type === "rename") {
      if (entries.some((e) => e !== entry && e.name === action.name))
        throw new Error("已有同名集合");
      write(entries.map((e) => (e === entry ? { ...e, name: action.name } : e)));
    }
    if (action.type === "removePages") {
      update(entries, entry, action.revision, subset(entry, action.indices, true));
      return action.indices.length;
    }
    if (action.type === "restore") {
      if (action.indices && entry.savedAt !== action.revision)
        throw new Error("集合已更新，请重新选择");
      const saved = action.indices ? subset(entry, action.indices) : entry;
      restore(restorePages(saved, groupNames), saved.active, saved.splits);
      return saved.pages.length;
    }
    return entry.pages.length;
  }
  return { list, organize, importCollections };
}
