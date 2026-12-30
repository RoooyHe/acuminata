import { useCatalogState } from "./useCatalogState";
import { SyncControls } from "./SyncControls";
import { MetadataControls } from "./MetadataControls";
import { TagFilters } from "./TagFilters";
import { CatalogInsights } from "./CatalogInsights";
import { CatalogFilters } from "./CatalogFilters";
import { CatalogRows } from "./CatalogRows";

export function CatalogPanel({
  rated = false,
  center = false,
  clean = false,
  initialCategory = "",
}: { rated?: boolean; center?: boolean; clean?: boolean; initialCategory?: string } = {}) {
  const state = useCatalogState({ rated, clean, center, initialCategory });
  const { error } = state;
  if (error) return <p role="alert">{error.message}</p>;
  return (
    <>
      {clean && <TagFilters state={state} />}
      {!rated && !clean && <SyncControls />}
      {!rated && <MetadataControls key={String(clean)} tags={clean} />}
      <CatalogInsights state={state} />
      <CatalogFilters state={state} />
      <CatalogRows state={state} />
    </>
  );
}
