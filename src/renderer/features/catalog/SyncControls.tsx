import { useState } from "react";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Input } from "../../components/ui/input";
import { useCatalogSync, api, invalidateQueries } from "../../api";
import { useUi } from "../../store";

export function SyncScope({ disabled = false }: { disabled?: boolean }) {
  const { data, refetch } = useCatalogSync();
  const [saving, setSaving] = useState(false);
  const notify = useUi((s) => s.notify);
  if (!data?.choices?.length) return null;
  const missing = data.scope !== "all" && !data.lists.length;
  const choose = async (value: string) => {
    if (!value || value === data.scope) return;
    setSaving(true);
    try {
      await api.catalogControl("scope", value);
      await refetch();
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>同步范围</span>
      <Select value={data.scope} disabled={saving || disabled} onValueChange={choose}>
        <SelectTrigger aria-label="同步范围" size="sm" className="min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">全部分类</SelectItem>
          {missing && (
            <SelectItem value={data.scope} disabled>
              分类已失效
            </SelectItem>
          )}
          {data.choices.map((c) => (
            <SelectItem key={c.path} value={c.path}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-xs text-muted-foreground">
        {missing
          ? "请重新选择分类"
          : saving
            ? "正在保存…"
            : data.scope === "all"
              ? "轮流同步所有分类"
              : "仅同步所选分类，其他分类保留进度"}
      </span>
    </div>
  );
}

export function SyncControls({ showScope = true }: { showScope?: boolean } = {}) {
  const { data, refetch } = useCatalogSync();
  const [address, setAddress] = useState("");
  const [pending, setPending] = useState(false);
  const notify = useUi((s) => s.notify);
  if (!data?.lists.length) return showScope ? <SyncScope /> : null;
  const failed = data.lists.filter((l) => l.error);
  const domain = (address || data.redirect)
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, "")
    .replace(/\/$/, "");
  async function change(action: "start" | "pause" | "switch") {
    setPending(true);
    try {
      if (action === "switch") {
        if (
          !confirm(
            "将核对 " +
              domain +
              " 的作品列表。若首页无法匹配，会向该域名请求最多 6 个本地作品路径，仅读取网页标题。不会发送评分或观看状态。如果至少两部路径与标题匹配，将此域名加入 1wck 站点包，启用相同能力并切换同步入口。继续吗？",
          )
        )
          return;
        await api.catalogControl("switch", domain);
        invalidateQueries([["watchlist"], ["adapterPackages"], ["catalog"]]);
        setAddress("");
        notify("已验证并切换地址");
      } else await api.catalogControl(action);
      await refetch();
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="mb-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer">
        {data.domain || "1wck"} · {data.scope === "all" ? "全部分类" : data.lists[0].name} ·{" "}
        {data.enabled ? "自动同步已开" : "自动同步已关"} ·{" "}
        {data.current || "已同步 " + data.lists.reduce((n, l) => n + l.page, 0) + " 页"} ·{" "}
        {failed.length} 个分类异常 {data.redirect && " · 发现新地址 " + data.redirect}
      </summary>
      {showScope && (
        <div className="mt-3">
          <SyncScope disabled={pending} />
        </div>
      )}
      <div className="my-3 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => change(data.enabled ? "pause" : "start")}
        >
          {data.enabled ? "暂停自动同步" : "开启自动同步"}
        </Button>
        <span className="text-xs text-muted-foreground">
          应用运行时逐页同步，失败自动重试，每 30 分钟检查首页，每 6 小时增量更新，30 天后全量复查。
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        {data.lists.map((l) => (
          <div key={l.name}>
            {l.name} · {l.page} 页 · {l.error || (!l.next ? "已到末页" : "下一页 " + l.next)}
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Input
          aria-label="候选域名"
          className="max-w-64"
          value={address}
          placeholder={data.redirect || "输入新域名"}
          onChange={(e) => setAddress(e.target.value)}
        />
        <Button
          variant="outline"
          disabled={pending || data.busy || data.enabled || !domain || domain === data.domain}
          onClick={() => change("switch")}
        >
          验证并切换地址
        </Button>
      </div>
      {data.history.map((h) => (
        <p className="mt-2 text-xs" key={h.at}>
          {new Date(h.at).toLocaleString()} · {h.from} → {h.domain} · 核对 {h.matches} 部
        </p>
      ))}
    </details>
  );
}
