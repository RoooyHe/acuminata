type Link = { title: string; url: string };
export type Suggestion = Link & { kind: "标签页" | "书签" | "历史"; tabId?: number };

// 输入内容只在本地匹配。相同地址优先切换到已打开的标签，其次是书签。
export function suggestions(
  term: string,
  tabsOnly: boolean,
  active: number,
  tabs: (Link & { id: number })[],
  bookmarks: Link[],
  history: Link[],
): Suggestion[] {
  const query = term.trim().toLowerCase();
  if (!query && !tabsOnly) return [];
  const result: Suggestion[] = [];
  const seen = new Set<string>();
  function add({ title, url }: Link, kind: Suggestion["kind"], tabId?: number) {
    if (!/^https?:\/\//i.test(url) || (!tabsOnly && seen.has(url))) return;
    if (query && !(title + " " + url).toLowerCase().includes(query)) return;
    if (!URL.canParse(url)) return;
    result.push({ title, url, kind, tabId });
    seen.add(url);
  }
  for (const tab of tabs) if (tab.id !== active) add(tab, "标签页", tab.id);
  if (tabsOnly) return result;
  for (const row of bookmarks) {
    if (result.length >= 10) break;
    add(row, "书签");
  }
  for (const row of history) {
    if (result.length >= 10) break;
    add(row, "历史");
  }
  return result.slice(0, 10);
}
