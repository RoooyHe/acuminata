import { cn } from "cn";
import { api, fire, useRecommendations } from "../../api";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useUi } from "../../store";
import * as S from "../../styles";
import type { useCandidateActions } from "./useCandidateActions";

const statuses = { "0": "待处理", "1": "已接受", "-1": "已拒绝" };

export function RecommendationList({
  busy,
  run,
}: Pick<ReturnType<typeof useCandidateActions>, "busy" | "run">) {
  const { data: recommendations = [], isLoading, error } = useRecommendations();
  const status = useUi((s) => s.recommendationStatus);
  const setStatus = useUi((s) => s.setRecommendationStatus);
  const visible = recommendations.filter(
    (rec) => status === "all" || String(rec.status ?? 0) === status,
  );
  if (error) return <p role="alert">{error.message}</p>;
  return (
    <>
      <div className={S.toolbar}>
        <span className="mr-auto text-xs text-muted-foreground">
          {visible.length} 条推荐 · 重新排序只替换待处理的推荐
        </span>
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger
            id="recommendationsStatusFilter"
            aria-label="推荐状态"
            size="sm"
            className={S.filterSelect}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            {Object.entries(statuses).map(([value, label]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          variant="destructive"
          size="sm"
          id="btnClearRecs"
          disabled={busy || !recommendations.length}
          onClick={() => run("clearRecs")}
        >
          清空推荐
        </Button>
      </div>
      <div className={S.dataList} id="recommendationsContainer">
        {!visible.length && (
          <div className="p-10 text-center text-sm text-muted-foreground">
            {isLoading
              ? "正在加载推荐…"
              : recommendations.length
                ? "此状态下暂无推荐"
                : "暂无推荐。抓取候选后，点击「本地生成推荐」或「AI 重排」。"}
          </div>
        )}
        {visible.map((rec) => (
          <div
            key={rec.id}
            id={`rec-${rec.id}`}
            className={cn(S.dataItem, "cursor-default flex-wrap")}
          >
            <div className={cn(S.itemBody, "min-w-48")}>
              <div className={S.itemTitle} title={rec.title}>
                {rec.title || rec.url}
              </div>
              <div className={S.itemMeta}>
                <Badge variant="outline" className={cn(S.badge, "font-sans")}>
                  {statuses[rec.status ?? 0]}
                </Badge>
                <span className={S.itemUrl}>{rec.domain}</span>
              </div>
              {rec.reason && (
                <p className="mt-2 text-xs leading-snug text-silver wrap-anywhere">{rec.reason}</p>
              )}
            </div>
            <div className={S.itemActions}>
              <Button variant="outline" size="sm" onClick={() => fire(api.openUrl(rec.url))}>
                打开
              </Button>
              {(rec.status ?? 0) === 0 && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    data-action="rec-accept"
                    data-id={rec.id}
                    disabled={busy}
                    onClick={() => run("accept", rec.id)}
                  >
                    接受
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    data-action="rec-reject"
                    data-id={rec.id}
                    disabled={busy}
                    onClick={() => run("reject", rec.id)}
                  >
                    拒绝
                  </Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
