import { useState } from "react";
import { Button } from "../../components/ui/button";
import { useMetadata, api, invalidateQueries } from "../../api";
import { useUi } from "../../store";

export function MetadataControls({ tags = false }: { tags?: boolean }) {
  const { data, refetch } = useMetadata(tags);
  const [waiting, setWaiting] = useState(false);
  const notify = useUi((s) => s.notify);
  if (!data?.active) return null;
  const size = tags ? 20 : 8;
  const target = [data.provider, data.model, data.origin].join(" · ");
  const change = async (action: "pause" | "once" | "start") => {
    if (
      action !== "pause" &&
      !confirm(
        `${action === "once" ? "试补最多 ${size} 部作品" : `开启持续自动补全，重启后仍有效。当前待处理 ${data.pending} 部，预计至少 ${Math.ceil(data.pending / size)} 次请求，后续新作品也会自动处理`}。将向 ${target} 发送${tags ? "全站待补标签作品的标题、分类及同类人工修正提炼的词表提示" : "缺少资料的作品标题和分类"}，可能产生模型费用。不会发送网址、评分或观看历史。继续吗？`,
      )
    )
      return;
    setWaiting(true);
    try {
      const result = tags
        ? await api.metadataControl(
            action === "pause" ? "tagsPause" : action === "once" ? "tagsOnce" : "tagsStart",
          )
        : action === "pause"
          ? await api.metadataControl("pause")
          : await api.metadataControl(action, data.fingerprint);
      if (action === "once")
        notify(
          result.error || `检查 ${result.last} 部，补充 ${result.last ? result.filled : 0} 部`,
          result.error ? "error" : undefined,
        );
      invalidateQueries([["catalog"], ["catalog-insights"]]);
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setWaiting(false);
      await refetch();
    }
  };
  return (
    <details className="mb-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer">
        {tags ? "可选 · MiniMax-M4 全站标签清洗" : "Agent 资料补全"} ·{" "}
        {data.busy ? "处理中" : data.enabled ? "自动补全已开" : "自动补全已关"} · 待检查{" "}
        {data.pending} 部 · 已检查 {data.completed} 部{tags && ` · 已补 ${data.accepted} 部`}
        {data.error ? " · 出错" : ""}
      </summary>
      <p className="mt-3 text-xs text-muted-foreground">{target}</p>
      <p className="my-2 text-xs text-muted-foreground">
        {tags
          ? "仅处理本地整理后仍缺标签的作品。每批最多 20 部，跨全部分类。跳过手动编辑，证据不足会留空。评分仅用于本地推荐。暂停会丢弃在途结果，已发请求可能计费。"
          : "本地规则自动运行。模型每批最多处理 8 部，仅填缺失项。账号与作者建议需确认，人工填写的值会保留。"}
        {tags && data.configIssue && ` ${data.configIssue}`}
      </p>
      {data.last > 0 && (
        <p className="mb-2 text-xs">
          上批检查 {data.last} 部，补充 {data.filled} 部
        </p>
      )}
      {data.error && (
        <p className="mb-2 text-xs" role="alert">
          {data.error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={waiting || data.busy || data.enabled || !data.pending}
          onClick={() => change("once")}
        >
          试补一批
        </Button>
        <Button
          variant="outline"
          disabled={waiting}
          onClick={() => change(data.enabled ? "pause" : "start")}
        >
          {data.enabled ? "暂停自动补全" : "开启自动补全"}
        </Button>
      </div>
    </details>
  );
}
