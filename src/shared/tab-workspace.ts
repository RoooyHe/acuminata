import type { BrowserTabState } from "./types";

export const maxCollections = 50;
export const maxPages = 100;

export interface TabFlags {
  pinned?: boolean;
  muted?: boolean;
  group?: string;
  folded?: boolean;
}

export const minSplit = 30;
export const maxSplit = 70;
export type SplitView = { left: number; right: number; ratio: number };
export type SavedTab = TabFlags & { url: string; title: string };
export interface TabCollection {
  id: string;
  name: string;
  savedAt: number;
  pages: SavedTab[];
  active: number;
  /** 持久化时存页序号，不存 WebContents.id。 */
  splits?: SplitView[];
}

export type CollectionFile = { type: "import" } | { type: "export"; id?: string };
export type OrganizeTabs =
  | { type: "group"; ids: number[]; name: string }
  | { type: "fold"; group: string }
  | { type: "renameGroup"; group: string; name: string }
  | { type: "close"; ids: number[] }
  | { type: "save"; ids: number[]; name: string }
  | { type: "rename"; id: string; name: string }
  | { type: "restore"; id: string; indices?: number[]; revision?: number }
  | { type: "removePages"; id: string; indices: number[]; revision: number }
  | { type: "append"; id: string; ids: number[]; revision: number }
  | { type: "delete"; id: string };

export function canSavePage(url: string) {
  if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) return false;
  const parsed = new URL(url);
  return !parsed.username && !parsed.password;
}

// 按完整地址比较，不合并不同查询参数和锚点。优先保留固定标签和当前标签。
export function duplicateTabs(
  tabs: Pick<BrowserTabState, "id" | "url" | "pinned">[],
  active: number,
  split?: SplitView | SplitView[],
) {
  const paired = new Set(
    (Array.isArray(split) ? split : split ? [split] : []).flatMap((pair) => [
      pair.left,
      pair.right,
    ]),
  );
  const protectedTab = (t: (typeof tabs)[number]) =>
    t.pinned || t.id === active || paired.has(t.id);
  const seen = new Set(tabs.filter(protectedTab).map((t) => t.url));
  const ids: number[] = [];
  for (const t of tabs) {
    if (protectedTab(t) || !canSavePage(t.url)) continue;
    if (seen.has(t.url)) ids.push(t.id);
    else seen.add(t.url);
  }
  return ids;
}

export function splitSide(split: SplitView | undefined, id: number) {
  if (!split) return;
  if (split.left === id) return "left";
  if (split.right === id) return "right";
}
