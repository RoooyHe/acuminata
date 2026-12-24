// Each click reads at most one page per registered list. Never follow arbitrary page links.
import { markCreditHints } from "./metadata.ts";
import { createHash } from "node:crypto";
import { listFetchTargets } from "./adapter.ts";

export function catalogFile(file: string) {
  // Keep the original persistence key so renaming the package resumes the cursor.
  return file === "hsck.ata" ? "1wck.ata" : file;
}
export function cursorKey(target) {
  return JSON.stringify(["catalog", catalogFile(target.adapterFile), target.url]);
}
function targetsFor(store) {
  const all = listFetchTargets(store.getAdapters(), store.getWatchlist());
  const paths = new Set(
    all.filter((t) => catalogFile(t.adapterFile) === "1wck.ata").map((t) => t.url),
  );
  return all.filter(
    (t) =>
      catalogFile(t.adapterFile) !== "1wck.ata" ||
      ![1, 2, 3, 4].some((id) => new URL(t.url).pathname === "/vodtype/" + id + ".html") ||
      ![7, 8, 9, 10, 15, 21, 22, 26].every((id) =>
        paths.has(new URL("/vodtype/" + id + ".html", t.url).href),
      ),
  );
}
export function scanTargets(store) {
  return targetsFor(store)
    .filter((t) => catalogFile(t.adapterFile) === "1wck.ata" && t.list.entryPath)
    .map((target) => {
      const saved = store.readBrowserData("default", cursorKey(target), null);
      return {
        target,
        name: target.listName,
        path: new URL(target.url).pathname,
        page: saved?.page || 0,
        next: saved ? saved.next : 1,
        updated: saved?.updated || 0,
        error: saved?.error || "",
        tries: saved?.tries || 0,
        refresh: saved?.refresh || 0,
        completed: saved?.completed || 0,
        count: saved?.count || 0,
        pages: saved?.pages || 0,
        total: saved?.total || 0,
        added: saved?.added || 0,
        changed: saved?.changed || 0,
        unchanged: saved?.unchanged || 0,
        delta: saved?.delta || 0,
        checked: saved?.checked || 0,
        sampled: saved?.sampled || 0,
        attempt: saved?.attempt,
        elapsed: saved?.elapsed || 0,
      };
    });
}
export async function syncCatalog(store, load, resume = false, options: any = {}) {
  const targets = options.target ? [options.target] : targetsFor(store);
  const failures: { url: string; error: string }[] = [];
  let fetched = 0,
    inserted = 0,
    updated = 0,
    unchanged = 0,
    remaining = 0;
  for (const target of targets) {
    if (options.stopped?.()) break;
    const { list } = target;
    const cursor = cursorKey(target);
    const saved = store.readBrowserData("default", cursor, null);
    if (resume && (!saved || !saved.next)) continue;
    const mode = options.mode || (!resume && saved?.page ? "head" : "full");
    const page = options.page || (resume ? saved.next : 1);
    const started = Date.now();
    let url = target.url;
    try {
      if (page !== 1) url = list.pageUrl.replace("{page}", String(page));
      if (
        !listFetchTargets(store.getAdapters(), store.getWatchlist()).some(
          (t) => t.url === target.url && t.adapterFile === target.adapterFile,
        )
      )
        break;
      const nextUrl = list.pageUrl?.replace("{page}", String(page + 1));
      if (new URL(url).origin !== new URL(target.url).origin)
        throw new Error("分页地址不属于当前站点");
      const { entries, hasNext, totalPages, totalEntries } = await load(list, url, nextUrl);
      if (options.stopped?.()) break;
      if (
        !listFetchTargets(store.getAdapters(), store.getWatchlist()).some(
          (t) => t.url === target.url && t.adapterFile === target.adapterFile,
        )
      )
        continue;
      const pathRule = list.entryPath && new RegExp(list.entryPath);
      const unique = new Map<string, any>();
      for (const entry of entries) {
        if (!entry.url) continue;
        if (!URL.canParse(entry.url, url)) continue;
        const link = new URL(entry.url, url);
        if (link.username || link.password || !["http:", "https:"].includes(link.protocol))
          continue;
        if (pathRule) {
          if (link.origin !== new URL(url).origin || !pathRule.test(link.pathname) || !entry.title)
            continue;
          link.search = link.hash = "";
        }
        unique.set(link.href, { ...entry, url: link.href });
      }
      if (!unique.size) throw new Error("未识别到作品，请检查页面或适配器");
      const signature = createHash("sha256")
        .update(JSON.stringify([...unique.keys()].sort()))
        .digest("hex");
      const history = mode === "delta" ? saved?.deltaHistory : saved?.history;
      if (
        page > 1 &&
        mode !== "sample" &&
        (history?.includes(signature) || (mode === "full" && signature === saved?.signature))
      )
        throw new Error("分页内容重复，已停止该分类");
      const batch = [...unique.values()];
      if (list.repeatedCreditSuffix) markCreditHints(batch);
      const result = store.mergeCatalogPage({ ...target, entries: batch }, (counts) => {
        const time = Date.now();
        const next = nextUrl && hasNext ? page + 1 : null;
        const recent = page === 1 ? [signature] : [...(history || []).slice(-7), signature];
        const state = {
          next: 1,
          ...saved,
          updated: time,
          error: "",
          tries: 0,
          attempt: null,
          refresh: page === 1 ? time : saved?.refresh || 0,
          pages: totalPages || saved?.pages || 0,
          total: totalEntries || saved?.total || 0,
          added: (saved?.added || 0) + counts.inserted,
          changed: (saved?.changed || 0) + counts.updated,
          unchanged: (saved?.unchanged || 0) + counts.unchanged,
          elapsed: Math.round((saved?.elapsed || time - started) * 0.8 + (time - started) * 0.2),
        };
        if (mode === "full") {
          Object.assign(state, {
            next,
            page,
            signature,
            count: unique.size,
            history: recent,
            completed: next ? 0 : time,
            checked: saved?.checked || time,
            sampled: saved?.sampled || time,
          });
          if (!next) state.pages = page;
        } else if (mode === "delta") {
          state.streak =
            counts.inserted || counts.updated ? 0 : (page === 1 ? 0 : saved?.streak || 0) + 1;
          // The full scan already owns unseen pages.
          state.delta = state.streak >= 3 || (saved?.next && page >= saved.page) ? 0 : next || 0;
          state.deltaHistory = recent;
          if (!state.delta) state.checked = time;
        } else if (mode === "sample") state.sampled = time;
        if (state.next) remaining++;
        store.writeBrowserData("default", cursor, state);
      });
      inserted += result.inserted;
      updated += result.updated;
      unchanged += result.unchanged;
      fetched++;
    } catch (e) {
      failures.push({ url, error: e.message });
      if (options.stopped?.()) break;
      store.writeBrowserData("default", cursor, {
        next: 1,
        signature: "",
        ...saved,
        attempt: { mode, page },
        error: String(e.message).slice(0, 240),
        updated: Date.now(),
        tries: (saved?.tries || 0) + 1,
      });
    }
  }
  return { fetched, inserted, updated, unchanged, remaining, failures };
}
