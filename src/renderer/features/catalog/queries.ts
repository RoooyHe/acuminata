import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { CatalogFilter } from "../../api/models";
export const useInsights = (enabled: boolean) =>
  useQuery({
    queryKey: ["catalog-insights"],
    queryFn: () => api.catalogInsights(),
    enabled,
    staleTime: 30000,
  });
export const useMetadata = (tags = false) =>
  useQuery({
    queryKey: ["metadata", tags],
    queryFn: () => api.metadataControl(tags ? "tagsStatus" : "status"),
    refetchInterval: 6000,
  });
export const useCatalogSync = () =>
  useQuery({
    queryKey: ["catalog-sync"],
    queryFn: () => api.catalogControl("status"),
    refetchInterval: 4000,
  });
export const useCatalog = (filter: CatalogFilter) =>
  useQuery({ queryKey: ["catalog", filter], queryFn: () => api.getCatalogPage(filter) });
