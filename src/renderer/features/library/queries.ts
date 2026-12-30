import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  type UseMutationResult,
} from "@tanstack/react-query";
import type { HistoryRecord } from "../../../shared/types";
import { api, PAGE_SIZE, invalidateQueries } from "../../api/client";
/** 访问列表（历史 / 评分 / 未归类）：分页累加，「加载更多」直接接下一页。 */
export function useRecordsPage(filter: string, search: string, enabled = true) {
  return useInfiniteQuery({
    queryKey: ["records", filter, search],
    enabled,
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.getRecordsPage(pageParam as number, PAGE_SIZE, filter, search),
    getNextPageParam: (last, pages) =>
      pages.length * PAGE_SIZE < last.total ? pages.length + 1 : undefined,
  });
}

export function useUnattributed(search: string) {
  return useInfiniteQuery({
    queryKey: ["unattributed", search],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.getUnattributedPage(pageParam as number, PAGE_SIZE, search),
    getNextPageParam: (last, pages) =>
      pages.length * PAGE_SIZE < last.total ? pages.length + 1 : undefined,
  });
}

export function useWorksPage(site: string, sort: string) {
  return useInfiniteQuery({
    queryKey: ["works", site, sort],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.getWorksPage(pageParam as number, PAGE_SIZE, { site, sort }),
    getNextPageParam: (last, pages) =>
      pages.length * PAGE_SIZE < last.total ? pages.length + 1 : undefined,
  });
}

export function useWorkDetail(workId: string | null) {
  return useQuery({
    queryKey: ["work", workId],
    enabled: !!workId,
    queryFn: () => api.getWorkDetail(workId as string),
  });
}

export const useStats = () => useQuery({ queryKey: ["stats"], queryFn: () => api.getStatistics() });

export const useHealth = () =>
  useQuery({ queryKey: ["health"], queryFn: () => api.getWorkHealth() });

/** 评分：写完把「访问列表」与「作品」的缓存标过期。 */
export function useSetRating(): UseMutationResult<
  HistoryRecord | null,
  Error,
  { id: string; rating: number }
> {
  return useMutation({
    mutationFn: ({ id, rating }) => api.setRecordRating(id, rating),
    onSuccess: () => invalidateQueries([["records"], ["works"], ["stats"]]),
  });
}
