// 访问历史：所有访问，按时间倒序。

import { useUi } from "../store";
import * as S from "../styles";
import { useRecordsPage } from "../api";
import { LoadMore, RecordRows } from "../components/rows";

export function HistoryPanel({ active }: { active: boolean }) {
  const query = useUi((s) => s.historyQuery);
  const setQuery = useUi((s) => s.setHistoryQuery);
  const { data, fetchNextPage, hasNextPage } = useRecordsPage("all", query, active);
  const records = data?.pages.flatMap((p) => p.records) ?? [];
  const total = data?.pages[0]?.total ?? 0;

  return (
    <>
      <h2 className={S.panelTitle}>访问历史</h2>
      <div className={S.toolbar}>
        <input
          type="text"
          className={S.searchInput}
          id="historySearchInput"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索访问的标题、URL 或站点..."
          autoComplete="off"
        />
      </div>
      <div className={S.dataList} id="historyContainer">
        {records.length === 0 ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--muted-fg)" }}>
            {query ? "没有找到匹配的访问" : "暂无访问历史"}
          </div>
        ) : (
          <RecordRows records={records} showRating />
        )}
      </div>
      <div id="historyLoadMoreContainer" style={{ padding: 20, textAlign: "center" }}>
        <LoadMore loaded={records.length} total={total} onMore={() => fetchNextPage()} />
      </div>
    </>
  );
}
