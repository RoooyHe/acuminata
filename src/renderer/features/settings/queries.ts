import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
export const useWatchlist = () =>
  useQuery({ queryKey: ["watchlist"], queryFn: () => api.getWatchlist() });

export const useAdapterPackages = () =>
  useQuery({
    queryKey: ["adapterPackages"],
    queryFn: () => api.getAdapterPackages(),
  });

export const useAiConfig = () =>
  useQuery({ queryKey: ["aiConfig"], queryFn: () => api.getAiConfig() });

/** Clash 内核：跑没跑、有哪些节点、当前走哪个。播放时主进程会广播让它重取。 */
export const useClashStatus = () =>
  useQuery({ queryKey: ["clash"], queryFn: () => api.getClashStatus() });
