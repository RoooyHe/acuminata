// AI 助理：命令栏 + 终端 + 画像 + 推荐流。

import { useState } from "react";
import { Badge } from "../components/ui/badge";
import { cn } from "cn";
import { Card } from "../components/ui/card";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import { Separator } from "../components/ui/separator";
import { Textarea } from "../components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { api, fire, invalidateQueries, useAgentPending, useRecommendations } from "../api";
import { useUi } from "../store";
import { agentView, escapeHtml } from "../view-models";

export function AgentPanel() {
  const [lines, setLines] = useState<string[]>([
    "[系统] 终端已就绪。您可以直接输入指令，或按回车执行默认分析...",
  ]);
  const [command, setCommand] = useState("");
  const [running, setRunning] = useState(false);
  const [profile, setProfile] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const { data: recommendations = [] } = useRecommendations();
  const { data: pending = [] } = useAgentPending();
  // 推荐流按裁决状态筛选：0 待裁决 / 1 已接受 / -1 已拒绝。
  const [recStatus, setRecStatus] = useState("all");
  const visibleRecs =
    recStatus === "all"
      ? recommendations
      : recommendations.filter((rec: any) => String(rec.status ?? 0) === recStatus);
  const notify = useUi((s) => s.notify);

  const run = async (custom: string) => {
    const text = custom.trim();
    setRunning(true);
    setLines((prev) => [
      ...prev,
      ...(text ? [`➜ ${text}`] : []),
      "[系统] 正在建立与大模型的链接...",
    ]);
    setProfile("");
    setTags([]);
    try {
      const analysis = (await api.triggerAgentAnalysis(text)) as any;
      // 写了指令：回话进终端（可能还拦下了待审批的动作）。
      if (analysis && analysis.command) {
        setLines((prev) => [
          ...prev,
          `[Agent] ${analysis.reply || "（没有回话）"}`,
          ...(analysis.pendingActions
            ? [`[系统] 有 ${analysis.pendingActions} 个动作在等您批准`]
            : []),
        ]);
        notify("Agent 已完成");
        return;
      }
      const view = agentView.buildAnalysisView(analysis);
      if (view.isError) setProfile(view.profileHtml);
      else setProfile(view.profileText);
      setTags(view.tagsHtml ? [view.tagsHtml] : []);
      setLines((prev) => [...prev, "[系统] 分析完成"]);
      invalidateQueries([["recommendations"]]);
      notify("Agent 报告已生成");
    } catch (e) {
      notify(String((e as Error)?.message || e), "error");
    } finally {
      setRunning(false);
      setCommand("");
    }
  };

  return (
    <>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: 24,
        }}
      >
        <h2 className={S.panelTitle} style={{ marginBottom: 0 }}>
          AI 智能助理
        </h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <Button
            variant="outline"
            id="btnAutoClean"
            disabled={running}
            onClick={async () => {
              setRunning(true);
              try {
                await api.agentAutoClean();
                notify("自动清理完成");
              } catch (e) {
                notify(String((e as Error)?.message || e), "error");
              } finally {
                setRunning(false);
              }
            }}
          >
            自动清理
          </Button>
          <Button variant="default" id="btnRunAgent" disabled={running} onClick={() => run("")}>
            {running ? "分析中…" : "✨ 重新推演"}
          </Button>
        </div>
      </div>
      <div className="bg-[#050505] border border-border rounded-lg flex flex-col mb-6 overflow-hidden">
        <div id="agent-console-box" className={S.consoleBox}>
          {lines.map((line, index) => (
            <div
              key={index}
              style={{
                color: line.startsWith("➜") ? "#fff" : "#a7a7a7",
                marginBottom: 4,
                fontFamily: "var(--font-mono)",
                fontSize: 12,
              }}
            >
              {line}
            </div>
          ))}
        </div>
        <div className={S.commandBar}>
          <span className={S.commandPrompt}>➜</span>
          <Textarea
            id="agentCommandInput"
            rows={1}
            className={cn(S.commandInput, "resize-none min-h-0 h-8 py-1")}
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            onKeyDown={(event) => {
              // Enter 发送，Shift+Enter 换行。
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                run(command);
              }
            }}
            placeholder="输入自然语言指令 (例如: 帮我清理昨天的水视频) 或直接按回车唤醒..."
            autoComplete="off"
          />
          <Button
            variant="outline"
            id="btnSubmitCommand"

            style={{ padding: "4px 10px", fontSize: 12, borderColor: "var(--border)" }}
            disabled={running}
            onClick={() => run(command)}
          >
            发送
          </Button>
        </div>
      </div>
      {pending.length > 0 ? (
        <Card className="p-5 gap-4" id="agentPending" style={{ marginBottom: 24 }}>
          <div className={S.sectionTitle}>待审批（{pending.length}）</div>
          <div className={S.sectionDesc}>
            Agent 想做下面这些写操作。批准后才会执行，执行仍然要过能力授权；拒绝的不执行。
          </div>
          <div className={S.dataList}>
            {pending.map((action) => (
              <div className={S.dataRow} key={action.id} data-pending-id={action.id}>
                <span className={S.dataMain}>{action.tool_name}</span>
                <span className={S.dataSub}>{action.args}</span>
                <Button
                  variant="outline"
                  data-action="approve-pending"
                  onClick={async () => {
                    const res = (await api.agentApproveActions([action.id])) as {
                      reply?: string | null;
                    };
                    notify(`已批准 ${action.tool_name}`);
                    // 批准后 Agent 接着跑，它的回话进终端。
                    if (res && res.reply) setLines((prev) => [...prev, `[Agent] ${res.reply}`]);
                  }}
                >
                  批准
                </Button>
                <Button
                  variant="destructive"
                  data-action="dismiss-pending"
                  onClick={async () => {
                    await api.agentDismissActions([action.id]);
                    notify(`已拒绝 ${action.tool_name}`);
                  }}
                >
                  拒绝
                </Button>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
      <Separator className="my-6" />
      <Card className="p-5 gap-4" style={{ marginBottom: 32 }}>
        <div className={S.sectionTitle}>您的专属数字画像</div>
        <p
          id="aiProfileText"
          style={{ color: "var(--muted-fg)", marginTop: 16, lineHeight: 1.6, fontSize: 13 }}
          dangerouslySetInnerHTML={{ __html: profile }}
        />
        <div
          id="aiTags"
          style={{ marginTop: 16, display: "flex", gap: 8, flexWrap: "wrap" }}
          dangerouslySetInnerHTML={{ __html: tags.join("") }}
        />
      </Card>
      <div
        style={{
          marginBottom: 12,
          display: "flex",
          alignItems: "center",
          gap: 8,
        }}
      >
        <h3 style={{ fontSize: 16, fontWeight: 600 }}>Agent 推荐流</h3>
        <Badge
          variant="outline"
          className={S.badge}
          style={{ background: "rgba(168, 85, 247, 0.1)", color: "#c084fc", border: "none" }}
        >
          基于大模型推演
        </Badge>
        <Button
          variant="outline"
          id="btnClearRecs"
          style={{ marginLeft: "auto", fontSize: 11, padding: "3px 10px" }}
          onClick={async () => {
            await api.clearRecommendations();
            invalidateQueries([["recommendations"]]);
            notify("推荐已清空");
          }}
        >
          清空
        </Button>
      </div>
      <div className={S.toolbar}>
        <span className={S.dataSub} style={{ flex: 1 }}>
          共 {recommendations.length} 条推荐
        </span>
        <Select value={recStatus} onValueChange={setRecStatus}>
          <SelectTrigger id="recommendationsStatusFilter" size="sm" className={S.filterSelect}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="0">待裁决</SelectItem>
            <SelectItem value="1">已接受</SelectItem>
            <SelectItem value="-1">已拒绝</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className={S.dataList} id="recommendationsContainer">
        {visibleRecs.length === 0 ? (
          <div style={{ padding: 40, textAlign: "center", color: "var(--muted-fg)" }}>
            暂无推荐内容
          </div>
        ) : (
          visibleRecs.map((rec: any) => (
            <div key={rec.id} className={S.dataItem} id={`rec-${rec.id}`}>
              <div className={S.itemBody}>
                <div className={S.itemTitle}>{escapeHtml(rec.title)}</div>
                <div className={S.itemMeta}>
                  <Badge
                    variant="outline"
                    className={S.badge}
                    style={{
                      background: "rgba(168,85,247,0.1)",
                      color: "#c084fc",
                      borderColor: "rgba(168,85,247,0.3)",
                    }}
                  >
                    ✨ {escapeHtml(rec.reason || "")}
                  </Badge>
                  <span className={S.itemUrl}>Source: {escapeHtml(rec.domain)}</span>
                </div>
              </div>
              <div className={S.itemActions}>
                <button
                  className={S.pinBtn}

                  style={{ color: "#10b981", borderColor: "#10b981", background: "transparent" }}
                  data-action="rec-accept"
                  data-id={rec.id}
                  onClick={async () => {
                    fire(api.acceptRecommendation(rec.id));
                    invalidateQueries([["recommendations"], ["works"], ["records"]]);
                    notify("已录入追踪库");
                  }}
                >
                  吸收
                </button>
                <button
                  className={S.pinBtn}

                  style={{
                    color: "var(--muted-fg)",
                    borderColor: "var(--border)",
                    background: "transparent",
                  }}
                  data-action="rec-reject"
                  data-id={rec.id}
                  onClick={async () => {
                    fire(api.rejectRecommendation(rec.id));
                    invalidateQueries([["recommendations"]]);
                    notify("已从推荐中移除");
                  }}
                >
                  排斥
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </>
  );
}
