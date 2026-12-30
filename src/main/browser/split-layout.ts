import { minSplit, maxSplit, type SplitView } from "../../shared/tab-workspace.ts";

// 休眠、窗口重启和集合恢复都会分配新的 WebContents.id。
// 映射后丢弃残缺或互相冲突的配对，绝不让两组共享一个页面。
export function remapSplits(
  splits: SplitView[] | undefined,
  map: (id: number) => number | undefined,
) {
  const used = new Set<number>();
  const result: SplitView[] = [];
  if (!Array.isArray(splits)) return result;
  for (const pair of splits) {
    if (!pair || !Number.isInteger(pair.left) || !Number.isInteger(pair.right)) continue;
    const left = map(pair.left),
      right = map(pair.right);
    if (
      left === undefined ||
      right === undefined ||
      left === right ||
      used.has(left) ||
      used.has(right)
    )
      continue;
    const ratio = pair.ratio;
    if (!Number.isInteger(ratio) || ratio < minSplit || ratio > maxSplit) continue;
    used.add(left);
    used.add(right);
    result.push({ left, right, ratio });
  }
  return result;
}

export function indexSplits(splits: SplitView[] | undefined, ids: (number | undefined)[]) {
  const positions = new Map(ids.map((id, index) => [id, index]));
  return remapSplits(splits, (id) => positions.get(id));
}

export function createSplitLayout() {
  let pairs: SplitView[] = [];
  function find(id: number) {
    return pairs.find((p) => p.left === id || p.right === id);
  }
  function remove(id: number) {
    const pair = find(id);
    if (!pair) return;
    pairs = pairs.filter((p) => p !== pair);
    return pair;
  }
  function pair(left: number, right: number, ratio = 50) {
    if (left === right) return;
    remove(left);
    remove(right);
    pairs.push({ left, right, ratio });
  }
  function restore(saved: SplitView[] | undefined, tabs: ({ id: number } | undefined)[]) {
    for (const entry of remapSplits(saved, (i) => tabs[i]?.id))
      pair(entry.left, entry.right, entry.ratio);
  }
  return {
    get all() {
      return pairs;
    },
    find,
    remove,
    pair,
    restore,
    clear() {
      pairs = [];
    },
  };
}
