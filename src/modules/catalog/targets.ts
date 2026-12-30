import { listFetchTargets } from "../adapters/parser.ts";
import { HSCK_LEGACY_FILE, isHsckFile } from "../../shared/hsck.ts";
import { selectLists } from "./hsck.ts";
export function catalogFile(file: string) {
  // Keep the original persistence key so renaming the package resumes the cursor.
  return isHsckFile(file) ? HSCK_LEGACY_FILE : file;
}
export function cursorKey(target) {
  return JSON.stringify(["catalog", catalogFile(target.adapterFile), target.url]);
}
export function targetsFor(store) {
  const all = listFetchTargets(store.getAdapters(), store.getWatchlist());
  return selectLists(all);
}
export function scanTargets(store) {
  return targetsFor(store)
    .filter((t) => isHsckFile(t.adapterFile) && t.list.entryPath)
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
