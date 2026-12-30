import { useState } from "react";
import { Badge } from "../../components/ui/badge";
import { SettingsCard } from "./SettingsCard";
import * as S from "../../styles";
import { Button } from "../../components/ui/button";
import { Label } from "../../components/ui/label";
import { Switch } from "../../components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { api, invalidateQueries, useStats, useWatchlist } from "../../api";
import { useUi } from "../../store";
import { Input } from "../../components/ui/input";

export function SiteSettings({ hidden }: { hidden: boolean }) {
  const { data: watchlist = [] } = useWatchlist();
  const { data: stats } = useStats();
  const [enabledDraft, setEnabled] = useState<boolean>();
  const enabled = enabledDraft ?? stats?.enabled ?? true;
  const [domain, setDomain] = useState("");
  const [label, setLabel] = useState("");
  const [color, setColor] = useState("#5b8dee");
  const [regexFilter, setRegexFilter] = useState("");
  const [regexTarget, setRegexTarget] = useState("url");
  const counts = stats?.domainCounts || {};
  const notify = useUi((s) => s.notify);
  return (
    <>
      <SettingsCard
        topic="tracking"
        hidden={hidden}
        action={
          <div className="flex items-center gap-3">
            <Label id="toggleLabel" htmlFor="enabledToggle" className="text-xs text-silver">
              {enabled ? "已开启" : "已暂停"}
            </Label>
            <Switch
              id="enabledToggle"
              aria-label="访问追踪"
              checked={enabled}
              onCheckedChange={async (next) => {
                setEnabled(next);
                try {
                  await api.setEnabled(next);
                  invalidateQueries([["stats"]]);
                } catch {
                  setEnabled(undefined);
                  notify("未能更改追踪设置", "error");
                }
              }}
            />
          </div>
        }
      >
        <p className={S.sectionDesc}>只在已登记的站点记录作品访问。暂停追踪后，已有记录会保留。</p>
      </SettingsCard>
      <SettingsCard topic="addSite" hidden={hidden}>
        <div className="flex items-end gap-3">
          <label className={S.settingsField + " flex-1"}>
            域名
            <Input
              id="inputDomain"
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="example.com"
            />
          </label>
          <label className={S.settingsField + " flex-1"}>
            备注分组（可选）
            <Input
              id="inputLabel"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="同组镜像使用相同名称"
            />
          </label>
          <label className={S.settingsField}>
            颜色
            <Input
              type="color"
              id="inputColor"
              value={color}
              onChange={(e) => setColor(e.target.value)}
              className="w-12 cursor-pointer p-1"
            />
          </label>
        </div>
        <div className="flex gap-3 items-end">
          <label className={S.settingsField}>
            匹配对象
            <Select value={regexTarget} onValueChange={setRegexTarget}>
              <SelectTrigger id="inputRegexTarget" aria-label="匹配对象" className="w-28">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="url">匹配 URL</SelectItem>
                <SelectItem value="title">匹配标题</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className={S.settingsField + " flex-1"}>
            正则过滤规则（可选）
            <Input
              id="inputRegexFilter"
              value={regexFilter}
              onChange={(e) => setRegexFilter(e.target.value)}
              placeholder="留空则不限制"
            />
          </label>
          <Button
            variant="outline"
            id="btnAdd"
            onClick={async () => {
              const clean = domain
                .trim()
                .toLowerCase()
                .replace(/^https?:\/\//, "")
                .replace(/\/.*$/, "");
              if (!clean) return notify("请输入域名", "error");
              const ok = await api.addToWatchlist({
                domain: clean,
                label,
                color,
                regexFilter,
                regexTarget,
              });
              if (!ok) return notify("这个域名已经在监控列表里了", "error");
              setDomain("");
              setLabel("");
              setRegexFilter("");
              invalidateQueries([["watchlist"], ["stats"]]);
              notify("监控已添加");
            }}
          >
            添加站点
          </Button>
        </div>
      </SettingsCard>
      <SettingsCard
        topic="sites"
        hidden={hidden}
        action={<span className="text-xs text-silver">{watchlist.length} 个站点</span>}
      >
        <div id="watchlist" className="divide-y">
          {watchlist.length === 0 ? (
            <p className="text-xs text-muted-foreground">暂无监控站点</p>
          ) : (
            watchlist.map((entry) => (
              <div key={entry.domain} className="flex gap-3 items-center py-2">
                <span
                  className="size-2 rounded-[2px] shrink-0"
                  style={{ backgroundColor: entry.color }}
                />
                <div className="min-w-0 flex flex-1 flex-wrap items-center gap-2">
                  <span className="break-all text-[13px]">{entry.domain}</span>
                  {entry.label && (
                    <Badge variant="outline" className={S.badge + " max-w-full"}>
                      <span className="truncate">{entry.label}</span>
                    </Badge>
                  )}
                  {entry.regexFilter && (
                    <span className="text-xs text-silver" title={entry.regexFilter}>
                      已过滤
                    </span>
                  )}
                  {entry.managedBy && (
                    <Badge
                      variant="outline"
                      className={S.badge + " max-w-full"}
                      title="由适配器包管理"
                    >
                      <span className="truncate">包 · {entry.managedBy}</span>
                    </Badge>
                  )}
                </div>
                <span className="text-xs text-muted-foreground">
                  {counts[entry.label || entry.domain] || 0} 次访问
                </span>
                {!entry.managedBy && (
                  <Button
                    variant="outline"
                    data-action="remove-entry"
                    data-domain={entry.domain}
                    size="xs"
                    aria-label={"移除 " + entry.domain}
                    onClick={async () => {
                      if (!confirm(`停止监控 ${entry.domain}？`)) return;
                      await api.removeFromWatchlist(entry.domain);
                      invalidateQueries([["watchlist"], ["stats"]]);
                    }}
                  >
                    移除
                  </Button>
                )}
              </div>
            ))
          )}
        </div>
      </SettingsCard>
    </>
  );
}
