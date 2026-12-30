import { cn } from "cn";
import { useUi } from "../store";
import { RecommendationList } from "../features/candidates/RecommendationList";
import { Badge } from "../components/ui/badge";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { api, fire } from "../api";
import { CatalogPanel } from "../features/catalog/CatalogPanel";
import { useCandidateActions } from "../features/candidates/useCandidateActions";

const views = [
  ["recommendations", "推荐", "btnRecommendations"],
  ["pool", "候选池", "btnCandidatePool"],
  ["catalog", "作品目录", "btnCatalogToggle"],
] as const;

export function CandidatesPanel() {
  const view = useUi((s) => s.candidateView);
  const setView = useUi((s) => s.setCandidateView);
  const { candidates, busy, operation, group, setGroup, groups, visible, run } =
    useCandidateActions();
  return (
    <>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <h2 className={cn(S.panelTitle, "mb-0")}>候选与推荐</h2>
        <div className="flex flex-wrap gap-2">
          {view === "catalog" ? (
            <Button variant="outline" disabled={busy} onClick={() => run("next")}>
              {operation === "next" ? "同步中…" : "继续同步"}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                id="btnCandidatesRank"
                disabled={busy}
                onClick={() => run("rank")}
              >
                {operation === "rank" ? "生成中…" : "本地生成推荐"}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => run("agent")}>
                {operation === "agent" ? "AI 重排中…" : "AI 重排"}
              </Button>
            </>
          )}
          <Button
            variant="outline"
            id="btnCandidatesFetch"
            disabled={busy}
            onClick={() => run("fetch")}
          >
            {operation === "fetch" ? "抓取中…" : view === "catalog" ? "同步首页" : "抓取候选"}
          </Button>
        </div>
      </div>
      <div
        role="group"
        aria-label="候选与推荐视图"
        className="mb-5 flex gap-2 border-b border-border pb-4"
      >
        {views.map(([key, label, id]) => (
          <Button
            key={key}
            id={id}
            size="sm"
            variant="outline"
            aria-pressed={view === key}
            className="aria-pressed:border-foreground aria-pressed:text-foreground"
            onClick={() => setView(key)}
          >
            {label}
          </Button>
        ))}
      </div>
      {view === "recommendations" && <RecommendationList busy={busy} run={run} />}
      {view === "catalog" && <CatalogPanel />}
      <div hidden={view !== "pool"}>
        <div className={S.toolbar}>
          <span className="mr-auto text-xs text-muted-foreground" id="candidatesStatus">
            最近 {candidates.length} 条候选 · 分组筛选仅影响显示
          </span>
          <Button
            variant="destructive"
            size="sm"
            id="btnCandidatesClear"
            disabled={busy || !candidates.length}
            onClick={() => run("clear")}
          >
            清空候选
          </Button>
          <Select value={group} onValueChange={setGroup}>
            <SelectTrigger
              aria-label="候选分组"
              id="candidatesGroupFilter"
              size="sm"
              className={S.filterSelect}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">全部分组</SelectItem>
              {groups.map((g) => (
                <SelectItem key={g} value={g}>
                  {g}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className={S.dataList} id="candidatesContainer">
          {visible.length === 0 ? (
            <div className="p-10 text-center text-sm text-muted-foreground">
              暂无候选。点「抓取候选」从已登记站点的列表页抓一批。
            </div>
          ) : (
            visible.map((candidate) => {
              let cover = "";
              try {
                cover = (JSON.parse(candidate.fields) || {}).cover || "";
              } catch {
                cover = "";
              }
              return (
                <div key={candidate.id} className={S.dataItem} id={`cand-${candidate.id}`}>
                  {cover ? (
                    <img
                      src={cover}
                      loading="lazy"
                      alt=""
                      className="h-20 w-14 rounded object-cover"
                    />
                  ) : null}
                  <div className={S.itemBody}>
                    <div className={S.itemTitle}>{candidate.title || candidate.url}</div>
                    <div className={S.itemMeta}>
                      <Badge variant="outline" className={S.badge}>
                        {candidate.groupLabel || candidate.domain}
                      </Badge>
                      <span className={S.itemUrl}>
                        {`${candidate.listName ? candidate.listName + " · " : ""}${candidate.domain}`}
                      </span>
                    </div>
                  </div>
                  <div className={S.itemActions}>
                    <Button
                      variant="outline"
                      size="sm"
                      data-action="candidate-open"
                      data-url={candidate.url}
                      onClick={() => fire(api.openUrl(candidate.url))}
                    >
                      打开
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      data-action="candidate-remove"
                      data-id={candidate.id}
                      onClick={() => run("remove", candidate.id)}
                      disabled={busy}
                    >
                      移除
                    </Button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </>
  );
}
