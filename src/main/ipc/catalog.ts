import type { Handle } from "./transport.ts";
export function registerCatalog(
  handle: Handle,
  store,
  { catalogControl, metadataControl, fetchCandidates, providers },
) {
  handle("catalog:metadata", (_, action, fingerprint) => metadataControl(action, fingerprint));
  handle("catalog:insights", () => store.catalogInsights());
  handle("catalog:control", (_, action, domain) => catalogControl(action, domain));
  handle("catalog:edit", (_, url, patch) => store.editCatalog(url, patch));
  handle("catalog:page", (_, filter) => store.getCatalogPage(filter));
  handle("candidates:list", () => store.getCandidates());
  handle("candidates:remove", (_, id) => {
    store.removeCandidate(id);
    return true;
  });
  handle("candidates:clear", () => {
    store.clearCandidates();
    return true;
  });
  // 抓取只在用户点击时触发（ADR-0005）；宿主（隐藏 BrowserWindow）在 src/main/index.ts。
  handle("candidates:fetch", (_, resume) =>
    fetchCandidates
      ? fetchCandidates(resume)
      : { fetched: 0, inserted: 0, updated: 0, failures: [] },
  );

  handle("recommendations:list", () => store.getRecommendations());
  // 排序：候选池 → 带理由的推荐（issue #31）。可重跑，重跑替换未裁决的那批。
  handle("recommendations:agent", () => store.rankWithAgent(providers));
  handle("recommendations:rank", (_, metadata) => store.rankInBackground(metadata));
  handle("recommendations:reject", (_, id) => {
    return Boolean(store.rejectRecommendation(id));
  });
  handle("recommendations:accept", (_, id) => {
    const record = store.acceptRecommendation(id);
    return record;
  });
  handle("recommendations:clear", () => {
    store.clearRecommendations();
    return true;
  });
}
