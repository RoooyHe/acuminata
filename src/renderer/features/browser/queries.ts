import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
export function useBookmarks(enabled = true) {
  return useQuery({ enabled, queryKey: ["bookmarks"], queryFn: () => api.getBookmarks(undefined) });
}

export function useDownloads(enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["downloads"],
    queryFn: () => api.getDownloads(100),
    // 下载进行中时轮询：完成事件不一定及时到。
    refetchInterval: (query) =>
      (query.state.data || []).some((d) => d.state === "in-progress") ? 1000 : false,
  });
}

export function useProfiles() {
  return useQuery({ queryKey: ["profiles"], queryFn: () => api.getProfiles() });
}
