import type { Handle } from "./transport.ts";
export function registerRecords(
  handle: Handle,
  store,
  { getAdapterHealth, openSitePage, saveWorkLocalCopy, rateFromOverlay },
) {
  handle("records:page", (_, page, pageSize, filter, search) =>
    store.getRecordsPage(page, pageSize, filter, search),
  );

  handle("works:page", (_, page, pageSize, options) => store.getWorksPage(page, pageSize, options));

  handle("works:detail", (_, workId) => store.getWorkDetail(workId));

  handle("works:save-local-copy", (_, workId) => saveWorkLocalCopy(workId));

  handle("works:unattributed", (_, page, pageSize, search) =>
    store.getUnattributedPage(page, pageSize, search),
  );

  // 归属健康度：未归属访问数 + 每站点适配器命中情况 + 歧义作品列表。
  handle("works:health", () => ({
    unattributedCount: store.getUnattributedCount(),
    adapters: getAdapterHealth(),
    ambiguousWorks: store.getAmbiguousWorks(),
  }));

  // 长任务的生命周期：调用方带 taskId 进来，进度事件带同一个 taskId，
  // 想停就调 tasks:cancel——在两批之间生效，已归属的不回滚。
  const cancelledTasks = new Set();
  handle("tasks:cancel", (_, taskId) => {
    cancelledTasks.add(taskId);
    return true;
  });

  handle("works:backfill", (_, taskId) =>
    store.backfillWorks({
      taskId,
      shouldCancel: () => taskId && cancelledTasks.has(taskId),
    }),
  );

  // 适配器改一次，全历史重跑：清空派生结果后走同一条归属通道（issue #27）。
  handle("works:reparse", (_, taskId) =>
    store.reparseWorks({
      taskId,
      shouldCancel: () => taskId && cancelledTasks.has(taskId),
    }),
  );

  handle("records:list", () => store.getAllRecords());

  handle("records:stats", () => store.getStats());

  handle("records:clear", () => {
    store.clearRecords();
    return true;
  });

  handle("records:delete", (_, ids) => {
    if (!ids || ids.length === 0) return false;
    const result = store.deleteRecords(ids);
    return result.deletedCount > 0;
  });

  handle("records:export", () => {
    return {
      watchlist: store.getWatchlist(),
      records: store.getAllRecords(),
    };
  });

  handle("records:pin", (_, id, pinned, score) => {
    return store.toggleRecordPin(id, pinned, score);
  });

  // 用户给一条访问打的星（1–5）。评分存在访问记录上，不动作品分。
  handle("rating-overlay:rate", (_, tabId, recordId, rating) =>
    rateFromOverlay(tabId, recordId, rating),
  );

  handle("records:rating", (_, id, rating) => {
    return store.setRecordRating(id, rating);
  });

  // 来源解析只有一处：store 把域名换成该分组内最近访问过的镜像，这里只负责打开。
  // 打开在应用内的站点页（ADR-0011）——站点页自己采集并落库，
  // 外部浏览器那条路（扩展时期）随之删除。
  handle("records:open-url", (_, url) => openSitePage(store.resolveOpenUrl(url)));
}
