// 几个反复用到的行：访问行（按日期分组）、星级控件、加载更多。

import { dateGroupLabel, escapeHtml, formatTime, getDomainColor } from "../view-models";
import { Badge } from "../components/ui/badge";
import * as S from "../styles";
import { cn } from "cn";
import { Button } from "../components/ui/button";
import type { HistoryRecord } from "../../shared/types";
import { api, fire, useWatchlist } from "../api";

/** 站点的显示名：监控条目上的 label 优先，认不出就用规则本身。 */
export function siteLabel(rule: string, watchlist: Array<{ domain: string; label?: string }>) {
  const entry = watchlist.find((w) => w.domain === rule);
  return entry ? entry.label || rule : rule;
}

interface RecordRowsProps {
  records: HistoryRecord[];
  /** 评分控件（评分面板有，历史与未归类没有）。 */
  onRate?: (id: string, value: number) => void;
  /** 已经在别的面板打过分的行，标出来。 */
  showRating?: boolean;
}

/** 访问行：按日期分组。 */
export function RecordRows({ records, onRate, showRating }: RecordRowsProps) {
  const { data: watchlist = [] } = useWatchlist();
  const groups: Array<{ label: string; items: HistoryRecord[] }> = [];
  for (const record of records) {
    const label = dateGroupLabel(record.timestamp);
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.items.push(record);
    else groups.push({ label, items: [record] });
  }
  return (
    <>
      {groups.map((group) => (
        <div key={group.label}>
          <div className={S.dateGroupHeader}>{group.label}</div>
          {group.items.map((record) => {
            const color = getDomainColor(record.matchedRule, watchlist);
            return (
              <div
                key={record.id}
                className={S.dataItem}
                data-url={encodeURIComponent(record.url)}
                onClick={() => fire(api.openUrl(decodeURIComponent(record.url)))}
              >
                <div className={S.itemBody}>
                  <div className={S.itemTitle}>{escapeHtml(record.title || record.url)}</div>
                  <div className={S.itemMeta}>
                    <Badge
                      variant="outline"
                      className={S.badge}
                      style={{ borderColor: color, color }}
                    >
                      {escapeHtml(siteLabel(record.matchedRule, watchlist))}
                    </Badge>
                    <span>{formatTime(record.timestamp)}</span>
                    {showRating && record.rating ? (
                      <Badge variant="outline" className={S.badge}>
                        ★ {record.rating}
                      </Badge>
                    ) : null}
                    <span className={S.itemUrl}>{escapeHtml(record.url)}</span>
                  </div>
                </div>
                {onRate ? (
                  <div className={S.itemActions}>
                    <StarGroup
                      rating={record.rating || 0}
                      onRate={(value) => onRate(record.id, value)}
                    />
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ))}
    </>
  );
}

/** 星级控件（面板里的）。 */
export function StarGroup({ rating, onRate }: { rating: number; onRate: (value: number) => void }) {
  return (
    <div className="flex items-center bg-muted rounded-md p-0.5 flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          className={cn(S.star, n <= rating && S.starOn)}
          data-action="rate"
          data-value={n}
          title={`${n} 星`}
          aria-label={`${n} 星`}
          onClick={(event) => {
            event.stopPropagation();
            onRate(n);
          }}
        >
          ★
        </button>
      ))}
    </div>
  );
}

/** 「加载更多」按钮。 */
export function LoadMore({
  loaded,
  total,
  onMore,
}: {
  loaded: number;
  total: number;
  onMore: () => void;
}) {
  if (loaded >= total) return null;
  return (
    <Button variant="outline" onClick={onMore}>
      加载更多 ({loaded} / {total})
    </Button>
  );
}
