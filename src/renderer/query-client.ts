// TanStack Query 的客户端。单独一个模块：主进程的第一条广播可能早于组件挂载，
// 模块层也要能作废查询（见 main.tsx）。

import { QueryClient } from "@tanstack/react-query";

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // 桌面端没有「聚焦窗口」这回事；别在每次 IPC 之后偷偷重取。
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 1000,
    },
  },
});
