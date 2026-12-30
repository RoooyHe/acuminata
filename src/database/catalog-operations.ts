import { queue, saveTags } from "./tag-cleaning.ts";
import type { Db } from "./db.ts";
import type { VisitStore } from "./visits.ts";
import type { LibraryStore } from "./library.ts";
import type { SettingsStore } from "./settings.ts";
export function createCatalogOperations(
  db: Db,
  library: LibraryStore,
  visits: VisitStore,
  settings: SettingsStore,
  emit: (type: string, payload: unknown) => void,
) {
  const metadata = library.metadataStore;
  function writeBrowserData(profileId: string, key: string, value: unknown) {
    settings.writeBrowserData(profileId, key, value);
    if (key === "playback" && Array.isArray(value) && value.length)
      library.playback(value[0], profileId);
  }
  function getVisitStatusByPaths(siteKey, paths) {
    return library.statuses(siteKey, paths, visits.getVisitStatusByPaths(siteKey, paths));
  }
  function indexMetadata() {
    const count = metadata.backfill();
    if (count) emit("catalogUpdated", {});
    return count;
  }
  function tagCleaningStats() {
    const { rows, ...stats } = queue(metadata, true);
    return stats;
  }
  function tagCleaningBatch() {
    return queue(metadata).rows;
  }
  function commitCleanTags(rows, results) {
    const filled = saveTags(metadata, rows, results);
    if (filled) emit("catalogUpdated", {});
    return filled;
  }
  function metadataStats() {
    return metadata.stats();
  }
  function metadataBatch() {
    return metadata.batch();
  }
  function commitMetadata(batch, items) {
    const changed = metadata.commit(batch, items);
    if (changed) emit("catalogUpdated", {});
    return changed;
  }
  function matchesCatalogTitle(url, title) {
    const row = library.find(library.identity(url));
    return !!row?.title && row.title.trim() === String(title).trim();
  }

  function editCatalog(url, patch) {
    const changed = db.orm.transaction(() => {
      library.edit(url, patch);
      if (patch.rating === undefined) return [];
      return library
        .relatedRecords(url)
        .map((row) =>
          visits.updateRecord(
            row.id,
            { rating: patch.rating, updatedAt: Date.now() },
            { emit: false },
          ),
        );
    });
    for (const record of changed) emit("recordUpdated", { record });
    emit("catalogUpdated", { url });
    return true;
  }
  return {
    writeBrowserData,
    getVisitStatusByPaths,
    indexMetadata,
    tagCleaningStats,
    tagCleaningBatch,
    commitCleanTags,
    metadataStats,
    metadataBatch,
    commitMetadata,
    matchesCatalogTitle,
    editCatalog,
  };
}
