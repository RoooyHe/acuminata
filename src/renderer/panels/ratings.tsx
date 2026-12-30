// Keep visit history and durable catalog ratings independently browsable.
import { useState } from "react";
import { Button } from "../components/ui/button";
import { CatalogPanel } from "../features/catalog/CatalogPanel";

import { useUi } from "../store";
import * as S from "../styles";
import { cn } from "cn";
import { useRecordsPage, useSetRating } from "../api";
import { LoadMore, RecordRows } from "../components/rows";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";

export function RatingsPanel({ active }: { active: boolean }) {
  const [library, setLibrary] = useState(false);
  const query = useUi((s) => s.ratingsQuery);
  const setQuery = useUi((s) => s.setRatingsQuery);
  const filter = useUi((s) => s.ratingsFilter);
  const setFilter = useUi((s) => s.setRatingsFilter);
  const rating = useSetRating();
  const { data, fetchNextPage, hasNextPage } = useRecordsPage(
    filter === "rated" ? "rated" : "all",
    query,
    active,
  );
  const records = data?.pages.flatMap((p) => p.records) ?? [];
  const total = data?.pages[0]?.total ?? 0;

  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <h2 className={S.panelTitle}>{library ? "作品评分" : "评分"}</h2>
        <Button variant="outline" onClick={() => setLibrary(!library)}>
          {library ? "访问评分" : "作品评分"}
        </Button>
      </div>
      {library ? (
        <CatalogPanel rated />
      ) : (
        <>
          <div className={S.toolbar}>
            <input
              type="text"
              className={S.searchInput}
              id="ratingsSearchInput"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="搜索要评分的访问..."
              autoComplete="off"
            />
            <Select value={filter} onValueChange={(value) => setFilter(value as "all" | "rated")}>
              <SelectTrigger id="ratingsFilterBar" size="sm" className={S.filterSelect}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部</SelectItem>
                <SelectItem value="rated">已评分</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className={S.dataList} id="ratingsContainer">
            {records.length === 0 ? (
              <div style={{ padding: 40, textAlign: "center", color: "var(--muted-fg)" }}>
                {query ? "没有找到匹配的访问" : "还没有可评分的访问"}
              </div>
            ) : (
              <RecordRows
                records={records}
                onRate={(id, value) => {
                  const current = records.find((r) => r.id === id);
                  rating.mutate({ id, rating: current?.rating === value ? 0 : value });
                }}
              />
            )}
          </div>
          <div id="ratingsLoadMoreContainer" style={{ padding: 20, textAlign: "center" }}>
            <LoadMore loaded={records.length} total={total} onMore={() => fetchNextPage()} />
          </div>
        </>
      )}
    </>
  );
}
