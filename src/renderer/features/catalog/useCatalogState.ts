import { useState } from "react";
import {
  type CatalogRow,
  type TagFacet,
  type CatalogPatch,
  useInsights,
  api,
  useCatalog,
  invalidateQueries,
} from "../../api";
import { useUi } from "../../store";

export function useCatalogState({
  rated,
  clean,
  center,
  initialCategory,
}: {
  rated: boolean;
  clean: boolean;
  center: boolean;
  initialCategory: string;
}) {
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState(initialCategory);
  const [facets, setFacets] = useState<TagFacet[]>([]);
  const [group, setGroup] = useState("场景");
  const [filterTerm, setFilterTerm] = useState("");
  function toggleFacet(t: TagFacet) {
    const next = facets.filter((v) => v.group !== t.group || v.label !== t.label);
    if (next.length === facets.length) {
      if (next.length >= 12) {
        notify("最多同时筛选 12 个标签", "error");
        return;
      }
      next.push({ group: t.group, label: t.label });
    }
    setFacets(next);
    setPage(1);
  }
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [rating, setRating] = useState(rated ? -1 : 0);
  const [author, setAuthor] = useState("");
  const [tag, setTag] = useState("");
  const [quality, setQuality] = useState("");
  const [report, setReport] = useState(false);
  const insights = useInsights(report);
  const [editing, setEditing] = useState("");
  const notify = useUi((s) => s.notify);
  async function save(row: CatalogRow, patch: CatalogPatch) {
    try {
      await api.editCatalog(row.url, patch);
      invalidateQueries([["catalog"], ["records"], ["catalog-insights"]]);
      setEditing("");
      if (data?.rows.length === 1 && page > 1) setPage(1);
    } catch (err) {
      notify(String(err), "error");
    }
  }
  const { data, error } = useCatalog({
    clean,
    facets,
    page,
    category,
    search,
    status,
    rating,
    author,
    tag,
    quality,
  });
  return {
    page,
    setPage,
    category,
    setCategory,
    facets,
    setFacets,
    group,
    setGroup,
    filterTerm,
    setFilterTerm,
    toggleFacet,
    search,
    setSearch,
    status,
    setStatus,
    rating,
    setRating,
    author,
    setAuthor,
    tag,
    setTag,
    quality,
    setQuality,
    report,
    setReport,
    insights,
    editing,
    setEditing,
    save,
    data,
    error,
    rated,
    clean,
    center,
  };
}
export type CatalogState = ReturnType<typeof useCatalogState>;
