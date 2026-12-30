import { queryClient } from "../query-client";
import type { ElectronAPI } from "./contracts";
export const api: ElectronAPI = window.electronAPI;

export const PAGE_SIZE = 50;

/**
 * 发出去就不管的调用：失败也不该变成「未处理的 Promise 拒绝」（那会在渲染层
 * 留下一条控制台错误）。要处理失败的地方用 await + try。
 */
export function fire(promise: Promise<unknown>) {
  promise.catch(() => {});
}

/**
 * 任何写操作之后，把受影响的查询标成过期（下次读时重新取）。
 * 模块层也能用：主进程的第一条广播可能早于组件挂载。
 */
export function invalidateQueries(keys: string[][]) {
  for (const key of keys) queryClient.invalidateQueries({ queryKey: key });
}
