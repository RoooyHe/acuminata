// 总览：统计 + 适配器健康度 + 歧义作品。

import { useHealth, useStats } from "../api";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import * as S from "../styles";
import { escapeHtml } from "../view-models";

export function OverviewPanel() {
  const { data: stats } = useStats();
  const { data: health } = useHealth();
  const adapters = health?.adapters || [];
  const ambiguous = health?.ambiguousWorks || [];

  return (
    <>
      <h2 className={S.panelTitle}>总览</h2>
      <div className={S.metricsGrid}>
        <Card className="p-5 gap-4">
          <div className={S.metricTitle}>总记录数</div>
          <div className={S.metricValue} id="statTotal">
            {stats ? stats.total : 0}
          </div>
        </Card>
        <Card className="p-5 gap-4">
          <div className={S.metricTitle}>今日捕获</div>
          <div className={S.metricValue} id="statToday">
            {stats ? stats.today : 0}
          </div>
        </Card>
        <Card className="p-5 gap-4">
          <div className={S.metricTitle}>监控站点</div>
          <div className={S.metricValue} id="statSites">
            {stats ? stats.sites : 0}
          </div>
        </Card>
        <Card className="p-5 gap-4">
          <div className={S.metricTitle}>最常访问</div>
          <div className={S.metricValue} id="statTopSite" style={{ fontSize: 16 }}>
            {stats?.topDomain || "-"}
          </div>
        </Card>
      </div>
      <Card className="p-5 gap-4">
        <div className={S.metricTitle}>
          适配器命中情况
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11 }} id="adapterHealthSummary">
            {adapters.length ? `${adapters.length} 项` : ""}
          </span>
        </div>
        <div id="adapterHealth" style={{ marginTop: 12 }}>
          {adapters.length === 0 ? (
            <div style={{ color: "var(--muted-fg)", fontSize: 12 }}>
              暂无数据；加载适配器或收到访问后这里会累计命中与丢弃。
            </div>
          ) : (
            adapters.map((adapter) => (
              <div
                key={adapter.key}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                  padding: "8px 0",
                  borderBottom: "1px solid var(--border)",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                  <span
                    style={{
                      fontFamily: "var(--font-mono)",
                      fontSize: 12,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {escapeHtml(adapter.label)}
                  </span>
                  {adapter.kind === "site" ? (
                    <span style={{ fontSize: 10, color: "var(--muted-fg)" }}>站点</span>
                  ) : null}
                  {adapter.suspect ? (
                    <Badge
                      variant="outline"
                      className={S.badge}
                      style={{ borderColor: "var(--warning)", color: "var(--warning)" }}
                    >
                      疑似失效
                    </Badge>
                  ) : null}
                  {adapter.warning ? (
                    <Badge
                      variant="outline"
                      className={S.badge}
                      style={{ borderColor: "var(--warning)", color: "var(--warning)" }}
                      title={escapeHtml(adapter.warning)}
                    >
                      播放规则告警
                    </Badge>
                  ) : null}
                </div>
                <span
                  style={{
                    fontFamily: "var(--font-mono)",
                    fontSize: 11,
                    color: "var(--muted-fg)",
                    whiteSpace: "nowrap",
                  }}
                >
                  命中 {adapter.matched} / 丢弃 {adapter.dropped}
                </span>
              </div>
            ))
          )}
        </div>
      </Card>
      <Card className="p-5 gap-4">
        <div className={S.metricTitle}>
          歧义作品
          <span style={{ fontFamily: "var(--font-mono)", fontSize: 11 }} id="ambiguousWorksSummary">
            {ambiguous.length ? `${ambiguous.length} 组` : ""}
          </span>
        </div>
        <div id="ambiguousWorks" style={{ marginTop: 12 }}>
          {ambiguous.length === 0 ? (
            <div style={{ color: "var(--muted-fg)", fontSize: 12 }}>
              没有身份键指向不同作品的访问。
            </div>
          ) : (
            ambiguous.map((pair, index) => (
              <div
                key={index}
                style={{ padding: "8px 0", borderBottom: "1px solid var(--border)" }}
              >
                <div style={{ fontSize: 13 }}>
                  {escapeHtml(pair.workA.title || pair.workA.id)} ⟷{" "}
                  {escapeHtml(pair.workB.title || pair.workB.id)}
                </div>
                <div
                  style={{ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--muted-fg)" }}
                >
                  {escapeHtml(pair.kind)}: {escapeHtml(pair.value)}
                </div>
              </div>
            ))
          )}
        </div>
      </Card>
    </>
  );
}
