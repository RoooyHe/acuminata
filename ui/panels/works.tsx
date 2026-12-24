// 作品面板：作品列表 → 作品详情（来源 + 访问）→ 未归类的访问。

import { ChevronRight, Library, FolderOpen } from "lucide-react";
import { useMemo, useState } from "react";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Badge } from "../components/ui/badge";
import * as S from "../styles";
import { cn } from "cn";
import { Button } from "../components/ui/button";
import {
  api,
  fire,
  useHealth,
  invalidateQueries,
  useStats,
  useUnattributed,
  useWatchlist,
  useWorkDetail,
  useWorksPage,
} from "../api";
import { useUi } from "../store";
import { escapeHtml, formatTime, worksView } from "../view-models";
import { LoadMore, RecordRows } from "../components/rows";
import type { HistoryRecord } from "../../shared/types";

export function WorksPanel({ active }: { active: boolean }) {
  const workId = useUi((s) => s.workId);
  const unattributed = useUi((s) => s.unattributed);
  // 列表一直挂着（详情/未归类时只是藏起来）：切回去时行还在，不用重取。
  return (
    <>
      <div id="worksListView" style={{ display: workId || unattributed ? "none" : "" }}>
        <WorksList active={active} />
      </div>
      {workId ? <WorkDetail workId={workId} /> : null}
      {unattributed ? <UnattributedPanel /> : null}
    </>
  );
}

/** 作品列表。 */
function WorksList({ active }: { active: boolean }) {
  const [site, setSite] = useState("all");
  const [sort, setSort] = useState("score");
  const openWork = useUi((s) => s.openWork);
  const showUnattributed = useUi((s) => s.showUnattributed);
  const notify = useUi((s) => s.notify);
  const { data, fetchNextPage, hasNextPage } = useWorksPage(site, sort);
  const { data: stats } = useStats();
  const { data: health } = useHealth();
  const { data: watchlist = [] } = useWatchlist();

  const [status, setStatus] = useState("");

  const works = data?.pages.flatMap((p) => p.works) ?? [];
  const total = data?.pages[0]?.total ?? 0;
  const view = worksView.buildWorksView({
    works,
    total,
    site,
    watchlist,
  });

  const [taskId, setTaskId] = useState<string | null>(null);

  const runJob = async (op: "backfill" | "reparse") => {
    const label = op === "reparse" ? "重新解析" : "回填";
    // 长任务带 taskId：进度事件与取消都靠它对上号。
    const id = `job-${Date.now()}`;
    setTaskId(id);
    setStatus(`${label}中…`);
    try {
      const result = (await (op === "reparse"
        ? api.reparseWorks(id)
        : api.backfillWorks(id))) as any;
      setStatus(
        result.cancelled
          ? `${label}已取消：已归入 ${result.assigned} 条访问，剩下的 ${result.remaining} 条还在原地`
          : `${label}完成：未归属 ${result.before} → ${result.remaining} 条，归入 ${result.assigned} 条访问，新建 ${result.created} 部作品`,
      );
      invalidateQueries([["works"], ["health"], ["stats"]]);
    } catch (e) {
      setStatus(`${label}失败：${(e as Error)?.message || e}`);
    } finally {
      setTaskId(null);
    }
  };

  return (
    <div>
      <div>
        <div className={S.panelHeader}>
          <h2 className={S.panelTitle}>作品库</h2>
          <div className="flex items-center gap-2">
            <Select value={site} onValueChange={setSite}>
              <SelectTrigger id="worksSiteBar" size="sm" className={S.filterSelect}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部站点</SelectItem>
                {Object.keys(stats?.domainCounts || {}).map((label) => (
                  <SelectItem key={label} value={label}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={sort} onValueChange={(value) => setSort(value as "score" | "recent")}>
              <SelectTrigger id="worksSortBar" size="sm" className={S.filterSelect}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="score">按分数</SelectItem>
                <SelectItem value="recent">按最近访问</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <div id="worksHealth" className="flex flex-wrap items-center gap-2 mb-4">
          <button
            type="button"
            className="inline-flex items-center gap-2 mr-auto rounded text-[13px] text-silver hover:text-iris cursor-pointer"
            data-action="show-unattributed"
            onClick={showUnattributed}
          >
            <FolderOpen size={16} />
            未归类
            <Badge variant="outline" className={S.badge}>
              {health ? `${health.unattributedCount} 条` : "…"}
            </Badge>
            <ChevronRight size={14} />
          </button>
          <Button
            variant="outline"
            size="sm"
            id="btnWorksReparse"
            disabled={!!taskId}
            onClick={() => runJob("reparse")}
          >
            重新解析历史
          </Button>
          <Button
            variant="outline"
            size="sm"
            id="btnWorksBackfill"
            disabled={!!taskId}
            onClick={() => runJob("backfill")}
          >
            回填历史
          </Button>
          {taskId && (
            <Button
              variant="outline"
              size="sm"
              id="btnWorksCancel"
              onClick={() => api.cancelTask(taskId)}
            >
              取消
            </Button>
          )}
        </div>
        <p id="worksBackfillStatus" role="status" className="text-xs text-silver mb-4 empty:hidden">
          {status}
        </p>
        <div className={S.dataList} id="worksContainer">
          {works.length === 0 ? (
            <div className={S.emptyState}>
              <Library size={26} className="text-iris" />
              {view.emptyText}
            </div>
          ) : (
            view.rows.map((row: any) => (
              <div
                key={row.id}
                className={S.dataItem}
                data-work-id={row.id}
                onClick={() => openWork(row.id)}
              >
                <div className={S.itemBody}>
                  <div className={S.itemTitle}>{escapeHtml(row.title)}</div>
                  <div className={S.itemMeta}>
                    <Badge variant="outline" className={S.badge}>
                      {row.score} 分
                    </Badge>
                    <span>{row.sourceCount} 个来源</span>
                    <span>{row.visitCount} 次访问</span>
                    {row.hasLocalCopy ? (
                      <Badge variant="outline" className={S.badge}>
                        已存本机
                      </Badge>
                    ) : null}
                    {row.sites.map((site: any) => (
                      <Badge
                        key={site.label}
                        variant="outline"
                        className={S.badge}
                        style={{ borderColor: site.color, color: site.color }}
                      >
                        {escapeHtml(site.label)}
                      </Badge>
                    ))}
                    <span>{row.lastVisitText}</span>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
        <div id="worksLoadMoreContainer" style={{ padding: 20, textAlign: "center" }}>
          {hasNextPage ? (
            <Button variant="outline" onClick={() => fetchNextPage()}>
              加载更多 ({works.length} / {total})
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 作品详情：来源 + 全部访问。 */
function WorkDetail({ workId }: { workId: string }) {
  const { data: detail } = useWorkDetail(workId);
  const [saving,setSaving]=useState(false);

  const back = useUi((s) => s.backToWorks);
  const notify = useUi((s) => s.notify);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const { data: watchlist = [] } = useWatchlist();

  // 来源行与访问行都由视图模型算好（站点的名字、颜色、日期分组都在那里）。
  const view = useMemo(
    () =>
      worksView.buildWorkDetailView({
        visits: detail?.visits || [],
        sources: detail?.sources || [],
        query,
        watchlist,
      }),
    [detail?.visits, detail?.sources, query, watchlist],
  );

  if (!detail) return null;

  return (
    <div>
      <div id="workDetailView">
        <Button variant="outline" id="btnBackToWorks" onClick={back} style={{ marginBottom: 16 }}>
          ← 返回作品
        </Button>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: 16,
            marginBottom: 24,
          }}
        >
          <div style={{ minWidth: 0 }}>
            <h2 className={S.panelTitle} id="workDetailTitle" style={{ marginBottom: 8 }}>
              {detail.work.title || "未命名作品"}
            </h2>
            <div className={S.itemMeta} id="workDetailMeta">
              <Badge variant="outline" className={S.badge}>
                {detail.work.score || 0} 分
              </Badge>
              <span>{detail.sources.length} 个来源</span>
              <span>{detail.visits.length} 次访问</span>
              {detail.localCopy ? (
                <Badge variant="outline" className={S.badge}>
                  已存本机
                </Badge>
              ) : null}
            </div>
          </div>
          <div className={S.itemActions}>
            <Button
              variant="outline"
              id="btnSaveLocalCopy"
              title={detail.localCopy ? "打开 MP4 位置，旧版分片副本将自动合并" : "按网页标题保存 MP4，可在下载面板查看"}
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  const saved=await api.saveLocalCopy(workId);
                  invalidateQueries([["work", workId], ["works"], ["downloads"]]);
                  if(saved.reused){
                    const row=(await api.getDownloads(100)).find(d=>d.savePath===saved.file);
                    if(row&&await api.revealDownload(row.id))return;
                  }
                  notify(saved.reused?"MP4 已保存到 "+saved.file:"MP4 已保存，可在下载面板打开位置");
                } catch (e) {
                  notify(String((e as Error)?.message || e), "error");
                }finally{setSaving(false)}
              }}
            >
              {saving?"正在保存 MP4…":detail.localCopy ? "已存本机" : "存到本机 · MP4"}
            </Button>
            <Button
              variant="default"
              id="btnOpenLatest"
              style={{ display: detail.visits.length ? "" : "none" }}
              onClick={() => fire(api.openUrl(detail.visits[0].url))}
            >
              打开最近访问
            </Button>
          </div>
        </div>
        <div className={S.sectionTitle} style={{ marginBottom: 12 }}>
          来源
        </div>
        <div className={S.dataList} id="workSources">
          {view.sources.map((source: any) => (
            <div
              key={`${source.label}-${source.edition}`}
              className={S.dataItem}
              data-open-url={encodeURIComponent(source.lastUrl)}
              onClick={() => fire(api.openUrl(source.lastUrl))}
            >
              <div className={S.itemBody}>
                <div className={S.itemTitle}>
                  <Badge
                    variant="outline"
                    className={S.badge}
                    style={{ borderColor: source.color, color: source.color }}
                  >
                    {escapeHtml(source.label)}
                  </Badge>{" "}
                  <Badge variant="outline" className={S.badge}>
                    {escapeHtml(source.edition || "未标注版本")}
                  </Badge>
                </div>
                <div className={S.itemMeta}>
                  <span>{source.visitCount} 次访问</span>
                  <span>{source.lastVisitText}</span>
                  <span className={S.itemUrl}>{escapeHtml(source.lastUrl)}</span>
                </div>
              </div>
              <div className={S.itemActions}>
                <button className={S.pinBtn}>打开</button>
              </div>
            </div>
          ))}
        </div>
        <div className={S.sectionTitle} style={{ margin: "24px 0 12px" }}>
          访问
        </div>
        <div className={S.toolbar}>
          <input
            type="text"
            className={S.searchInput}
            id="searchInput"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索这部作品的访问..."
          />
          <Button
            variant="destructive"
            id="btnBatchDelete"

            style={{ display: selected.length ? "block" : "none" }}
            onClick={async () => {
              if (!confirm(`确定删除选中的 ${selected.length} 条访问？`)) return;
              await api.deleteRecords(selected);
              setSelected([]);
              notify("已删除");
            }}
          >
            删除选中 ({selected.length})
          </Button>
        </div>
        <div className={S.dataList} id="recordsContainer">
          {view.visits.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--muted-fg)" }}>
              {view.visitsEmptyText}
            </div>
          ) : (
            view.visits.map((row: any) => (
              <div key={row.id} className={S.dataItem} data-url={encodeURIComponent(row.url)}>
                <input
                  type="checkbox"
                  className={S.recCheckbox}
                  data-action="rec-select"
                  data-id={row.id}
                  checked={selected.includes(row.id)}
                  onChange={(event) =>
                    setSelected((prev) =>
                      event.target.checked ? [...prev, row.id] : prev.filter((id) => id !== row.id),
                    )
                  }
                />
                <div className={S.itemBody}>
                  <div className={S.itemTitle}>{escapeHtml(row.title)}</div>
                  <div className={S.itemMeta}>
                    <Badge
                      variant="outline"
                      className={S.badge}
                      style={{ borderColor: row.color, color: row.color }}
                    >
                      {escapeHtml(row.label)}
                    </Badge>
                    <Badge variant="outline" className={S.badge}>
                      {escapeHtml(row.edition)}
                    </Badge>
                    <span>{row.timeText}</span>
                    <span>停留 {row.dwellText}</span>
                    <span className={S.itemUrl}>{escapeHtml(row.url)}</span>
                  </div>
                </div>
                <div className={S.itemActions}>
                  <button
                    className={cn(S.pinBtn, row.pinned && S.pinBtnOn)}
                    data-action="rec-pin"
                    data-id={row.id}
                    onClick={async (event) => {
                      event.stopPropagation();
                      const pinned = !row.pinned;
                      const score = pinned && !row.score ? 1 : row.score;
                      fire(api.toggleRecordPin(row.id, pinned, score));
                    }}
                  >
                    {row.pinned ? "Pinned" : "Pin"}
                  </button>
                  {row.pinned ? (
                    <div className={S.scoreGroup}>
                      <button
                        className="btn bg-transparent border-0 text-muted-foreground cursor-pointer py-0 px-1.5 text-sm"

                        data-action="rec-score-down"
                        data-id={row.id}
                        onClick={async (event) => {
                          event.stopPropagation();
                          fire(
                            api.toggleRecordPin(row.id, true, Math.max(0, (row.score || 0) - 1)),
                          );
                        }}
                      >
                        −
                      </button>
                      <span className={S.scoreVal}>{row.score}</span>
                      <button
                        className="btn bg-transparent border-0 text-muted-foreground cursor-pointer py-0 px-1.5 text-sm"

                        data-action="rec-score-up"
                        data-id={row.id}
                        onClick={async (event) => {
                          event.stopPropagation();
                          fire(api.toggleRecordPin(row.id, true, (row.score || 0) + 1));
                        }}
                      >
                        +
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/** 未归类的访问：认不出作品的那些。 */
function UnattributedPanel() {
  const back = useUi((s) => s.setPanel);
  const [query, setQuery] = useState("");
  const { data } = useUnattributed(query);
  const records = data?.pages.flatMap((p) => p.records) ?? [];
  return (
    <div>
      <div id="unattributedPanel">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 24,
          }}
        >
          <div>
            <h2 className={S.panelTitle} style={{ marginBottom: 4 }}>
              未归类访问
            </h2>
            <div style={{ color: "var(--muted-fg)", fontSize: 12 }}>
              认不出作品的访问。它们不会被丢弃，只是还没归到作品。
            </div>
          </div>
          <Button variant="outline" id="btnUnattributedBack" onClick={() => back("works")}>
            ← 返回作品
          </Button>
        </div>
        <div className={S.toolbar}>
          <input
            type="text"
            className={S.searchInput}
            id="unattributedSearchInput"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索未归类访问的标题、URL 或站点..."
          />
        </div>
        <div className={S.dataList} id="unattributedContainer">
          {records.length === 0 ? (
            <div style={{ padding: 40, textAlign: "center", color: "var(--muted-fg)" }}>
              没有未归类的访问
            </div>
          ) : (
            <RecordRows records={records} />
          )}
        </div>
      </div>
    </div>
  );
}
