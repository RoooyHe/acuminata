import { useState } from "react";
import { Badge } from "../../components/ui/badge";
import { SettingsCard } from "./SettingsCard";
import * as S from "../../styles";
import { Input } from "../../components/ui/input";
import { Button } from "../../components/ui/button";
import { api, useClashStatus, invalidateQueries } from "../../api";
import { useUi } from "../../store";

export function NetworkSettings({ hidden }: { hidden: boolean }) {
  const { data: clash } = useClashStatus();
  const [clashSource, setClashSource] = useState("");
  const [clashCorePath, setClashCorePath] = useState("");
  const notify = useUi((s) => s.notify);
  return (
    <>
      <SettingsCard topic="network" hidden={hidden}>
        <div className={S.sectionDesc}>
          加载 Clash 订阅后，站点和视频流量将通过代理。播放时自动测速并选择延迟最低的节点。
        </div>
        <div className="flex gap-2 items-end">
          <label className={S.settingsField + " flex-1"}>
            Clash 订阅
            <Input
              type="text"
              id="inputClashSource"

              value={clashSource}
              onChange={(event) => setClashSource(event.target.value)}
              placeholder="订阅网址或 YAML 配置"
            />
          </label>
          <Button
            variant="outline"
            className="w-32"
            id="btnClashLoad"
            onClick={async () => {
              if (!clashSource.trim()) return notify("请先填订阅地址或粘贴配置", "error");
              try {
                await api.loadClashConfig(clashSource);
                invalidateQueries([["clash"]]);
                notify("配置已加载，内核已启动");
              } catch (e: any) {
                notify(`加载失败：${e?.message || e}`, "error");
              }
            }}
          >
            加载并启动
          </Button>
        </div>
        <div className="flex gap-2 items-end">
          <label className={S.settingsField + " flex-1"}>
            内核路径
            <Input
              type="text"
              id="inputClashCore"

              value={clashCorePath}
              onChange={(event) => setClashCorePath(event.target.value)}
              placeholder="留空自动查找 mihomo 或 clash"
            />
          </label>
          <Button
            variant="outline"
            className="w-32"
            id="btnClashCore"
            onClick={async () => {
              try {
                await api.setClashCorePath(clashCorePath);
                invalidateQueries([["clash"]]);
                notify("内核路径已保存");
              } catch (e: any) {
                notify(`保存失败：${e?.message || e}`, "error");
              }
            }}
          >
            保存内核路径
          </Button>
        </div>
        <div className="text-xs text-silver break-all border-t pt-3">
          {clash?.running
            ? `运行中 · ${clash.proxyUrl} · 当前节点 ${clash.current || "未选择"}`
            : "内核未运行"}
          {clash?.corePath ? ` · 内核 ${clash.corePath}` : " · 没找到内核（mihomo / clash）"}
          {clash?.error ? ` · ${clash.error}` : ""}
        </div>
        <div className={S.formRow}>
          <Button
            variant="outline"
            id="btnClashTest"
            disabled={!clash?.running}
            onClick={async () => {
              try {
                await api.testClashDelays();
                invalidateQueries([["clash"]]);
              } catch (e: any) {
                notify(`测速失败：${e?.message || e}`, "error");
              }
            }}
          >
            测速
          </Button>
          <Button
            variant="outline"
            id="btnClashStart"
            disabled={clash?.running}
            onClick={async () => {
              try {
                await api.startClash();
                invalidateQueries([["clash"]]);
              } catch (e: any) {
                notify(`启动失败：${e?.message || e}`, "error");
              }
            }}
          >
            启动
          </Button>
          <Button
            variant="outline"
            id="btnClashStop"
            disabled={!clash?.running}
            onClick={async () => {
              await api.stopClash();
              invalidateQueries([["clash"]]);
            }}
          >
            停止
          </Button>
        </div>
        <div className="divide-y">
          {(clash?.nodes || []).length === 0 ? (
            <div className={S.dataRow}>
              <span className={S.dataSub}>没有节点</span>
            </div>
          ) : (
            (clash?.nodes || []).map((node) => (
              <button
                key={node.name}
                type="button"
                className={`${S.dataRow} w-full text-left`}
                onClick={async () => {
                  try {
                    await api.selectClashNode(node.name);
                    invalidateQueries([["clash"]]);
                  } catch (e: any) {
                    notify(`切换失败：${e?.message || e}`, "error");
                  }
                }}
              >
                <span className={S.dataMain}>{node.name}</span>
                <Badge variant="outline" className={S.badge}>
                  {node.type}
                </Badge>
                <span className={S.dataSub}>{node.delay === null ? "—" : `${node.delay} ms`}</span>
                {node.name === clash?.current ? <Badge variant="outline">当前</Badge> : null}
              </button>
            ))
          )}
        </div>
      </SettingsCard>
    </>
  );
}
