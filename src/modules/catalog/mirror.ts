import { fetchTitle } from "./html.ts";
import { aggregatePath, workPathPattern } from "./hsck.ts";
import { cursorKey } from "./targets.ts";
import { HSCK_LEGACY_FILE } from "../../shared/hsck.ts";
// A quiet homepage may have no overlap with a library built from visits.
// Read only the HTML title, never follow a redirect or execute the player.
export async function verifyMirror(store, original, next, load, detail = fetchTitle) {
  const origin = new URL(next.list[0].url).origin;
  const known = "https://" + original.sites[0];
  const matched = new Set<string>();
  const valid = (path: string) => workPathPattern.test(path);
  let validList = false;
  let failures = 0;
  // Check the actual synchronized categories before the aggregate homepages.
  const leaves = next.list.filter((l) => !aggregatePath.test(new URL(l.url).pathname));
  const lists = new Set([...leaves.slice(0, 4), ...next.list.slice(0, 4)]);
  for (const list of lists) {
    try {
      const { entries } = await load(list, list.url, null, true);
      for (const entry of entries) {
        if (!entry.url || !entry.title || !URL.canParse(entry.url)) continue;
        const link = new URL(entry.url);
        if (
          link.origin !== origin ||
          !valid(link.pathname) ||
          !new RegExp(list.entryPath).test(link.pathname)
        )
          continue;
        validList = true;
        if (store.matchesCatalogTitle(known + link.pathname, entry.title))
          matched.add(link.pathname);
      }
    } catch {
      failures++;
    }
    if (matched.size >= 2) return matched;
  }
  if (!validList) throw new Error("新地址未返回可识别的作品列表，已保留原地址。请检查网络和域名。");
  for (const path of store.mirrorSamples(original.sites)) {
    if (!valid(path) || matched.has(path)) continue;
    try {
      const title = (await detail(origin + path)).trim();
      if (title && store.matchesCatalogTitle(known + path, title)) matched.add(path);
      if (matched.size >= 2) return matched;
    } catch {
      failures++;
    }
  }
  throw new Error(
    "新站仅核对成功 " +
      matched.size +
      " 部作品，需至少 2 部。" +
      (failures ? "部分页面请求失败，请检查网络后重试。" : "请检查域名或本地作品数量。") +
      "已保留原地址。",
  );
}

export function saveMirrorProgress(store, pkg, next, domain: string, matches: number) {
  for (const [i, list] of next.list.entries()) {
    const cursor = (url) => cursorKey({ adapterFile: pkg.file ?? HSCK_LEGACY_FILE, url });
    const saved = store.readBrowserData("default", cursor(pkg.list[i].url), null);
    if (saved)
      store.writeBrowserData("default", cursor(list.url), {
        ...saved,
        error: "",
        tries: 0,
        attempt: null,
        refresh: 0,
      });
  }
  const history = store.readBrowserData("default", "catalogDomains", []);
  store.writeBrowserData(
    "default",
    "catalogDomains",
    [
      {
        from: new URL(pkg.list[0].url).hostname,
        domain,
        at: Date.now(),
        matches,
      },
      ...history,
    ].slice(0, 50),
  );
  store.writeBrowserData("default", "catalogRedirect", "");
}
