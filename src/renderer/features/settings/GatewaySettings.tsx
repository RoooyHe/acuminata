import { SettingsCard } from "./SettingsCard";
import * as S from "../../styles";
import { Button } from "../../components/ui/button";
import {
  type AdapterPackage,
  api,
  useGatewayAudit,
  useGatewayGrants,
  useGatewayTools,
  invalidateQueries,
} from "../../api";
import { useUi } from "../../store";

export function GatewaySettings({
  hidden,
  scriptPackages,
}: {
  hidden: boolean;
  scriptPackages: AdapterPackage[];
}) {
  const { data: gatewayTools = [] } = useGatewayTools();
  const { data: grants = [] } = useGatewayGrants();
  const { data: audit = [] } = useGatewayAudit();
  const notify = useUi((s) => s.notify);
  return (
    <>
      <SettingsCard hidden={hidden} topic="grants">
        <div className={S.sectionDesc}>
          下方按钮为 Agent 授权 30 分钟。撤销后立即失效，所有调用都会记录在「最近调用」中。
        </div>
        <div className={S.dataList} id="gatewayGrants">
          {grants.length === 0 ? (
            <div className="p-3 text-xs text-muted-foreground">还没有任何授权</div>
          ) : (
            grants.map((g) => (
              <div className={S.dataRow} key={g.id} data-grant-id={g.id}>
                <span className={S.dataMain}>{g.subject}</span>
                <span className={S.dataSub}>{g.capability}</span>
                <span className={S.dataSub}>{g.scope || "全部范围"}</span>
                <span className={S.dataSub}>
                  {g.expiresAt ? `到 ${new Date(g.expiresAt).toLocaleTimeString()}` : "长期"}
                </span>
                <Button
                  variant="outline"
                  data-action="revoke-grant"
                  onClick={async () => {
                    await api.revokeCapability(g.id);
                    invalidateQueries([["gateway", "grants"]]);
                    notify("授权已撤销");
                  }}
                >
                  撤销
                </Button>
              </div>
            ))
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {gatewayTools.map((t) => (
            <Button
              variant="outline"
              key={t.name}
              size="sm"
              className="max-w-full whitespace-normal break-all h-auto py-2"
              data-action="grant-capability"
              data-capability={t.capability}
              onClick={async () => {
                await api.grantCapability("agent", t.capability, undefined, 30 * 60 * 1000);
                invalidateQueries([["gateway", "grants"]]);
                notify(`已授权 ${t.capability}（30 分钟）`);
              }}
            >
              授权 {t.capability}
            </Button>
          ))}
        </div>
        {scriptPackages.length > 0 ? (
          <>
            <div className={S.sectionDesc}>
              为脚本包授权 30 分钟。脚本在沙箱中运行，所有调用都会记录。
            </div>
            <div className="flex flex-wrap gap-2">
              {scriptPackages.flatMap((pkg) =>
                pkg.permissions.map((capability) => (
                  <Button
                    variant="outline"
                    key={`${pkg.id}:${capability}`}
                    size="sm"
                    className="max-w-full whitespace-normal break-all h-auto py-2"
                    data-action="grant-plugin-capability"
                    data-subject={`plugin:${pkg.id}`}
                    data-capability={capability}
                    onClick={async () => {
                      await api.grantCapability(
                        `plugin:${pkg.id}`,
                        capability,
                        undefined,
                        30 * 60 * 1000,
                      );
                      invalidateQueries([["gateway", "grants"]]);
                      notify(`已授权 plugin:${pkg.id} 用 ${capability}（30 分钟）`);
                    }}
                  >
                    授权 plugin:{pkg.id} → {capability}
                  </Button>
                )),
              )}
            </div>
          </>
        ) : null}
      </SettingsCard>
      <SettingsCard hidden={hidden} topic="audit">
        <div className={S.dataList} id="gatewayAudit">
          {audit.length === 0 ? (
            <div className="p-3 text-xs text-muted-foreground">还没有调用记录</div>
          ) : (
            audit.map((a) => (
              <div className={S.dataRow} key={a.id}>
                <span className={S.dataSub}>{new Date(a.timestamp).toLocaleTimeString()}</span>
                <span className={S.dataMain}>{a.tool}</span>
                <span className={S.dataSub}>{a.capability}</span>
                <span className={S.dataSub}>{a.outcome}</span>
                {a.resultHash ? (
                  <span className={S.dataSub}>
                    {a.resultHash.slice(0, 8)} · {a.resultBytes}B
                  </span>
                ) : null}
              </div>
            ))
          )}
        </div>
      </SettingsCard>
    </>
  );
}
