// AI 助理：对话、操作审批与兴趣画像。

import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Card } from "../components/ui/card";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import { Separator } from "../components/ui/separator";
import { Textarea } from "../components/ui/textarea";
import { api, useAgentPending } from "../api";
import { useUi } from "../store";
import { agentView } from "../view-models";

export function AgentPanel() {
  const [lines, setLines] = useState<string[]>([
    "[系统] 可以询问现有推荐，也可以输入「从候选池生成一批新推荐」。",
  ]);
  const consoleRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = consoleRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [lines]);
  const [command, setCommand] = useState("");
  const [running, setRunning] = useState(false);
  const [profile, setProfile] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const openRecommendations = useUi((s) => s.openRecommendations);
  const { data: pending = [] } = useAgentPending();
  const notify = useUi((s) => s.notify);

  const run = async (custom: string) => {
    const text = custom.trim();
    setRunning(true);
    setLines((prev) => [...prev, ...(text ? [`➜ ${text}`] : []), "[系统] 正在处理…"]);

    try {
      const analysis = (await api.triggerAgentAnalysis(text)) as any;
      if (analysis?.error) throw new Error(analysis.error);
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
      setProfile(view.profileText);
      setTags(view.tagsHtml ? [view.tagsHtml] : []);
      setLines((prev) => [...prev, "[系统] 分析完成"]);
      notify("兴趣画像已更新");
    } catch (e) {
      const message = String((e as Error)?.message || e);
      setLines((prev) => [...prev, `[系统] ${message}`]);
      notify(message, "error");
    } finally {
      setRunning(false);
      if (text) setCommand("");
    }
  };

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h2 className={cn(S.panelTitle, "mb-0")}>AI 智能助理</h2>
        <div className="flex flex-wrap items-center gap-2">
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
          <Button variant="outline" onClick={openRecommendations}>
            查看推荐
          </Button>
          <Button variant="outline" id="btnRunAgent" disabled={running} onClick={() => run("")}>
            更新兴趣画像
          </Button>
        </div>
      </div>
      <div className="bg-[#050505] border border-border rounded-lg flex flex-col mb-6 overflow-hidden">
        <div ref={consoleRef} id="agent-console-box" role="log" className={S.consoleBox}>
          {lines.map((line, index) => (
            <div
              key={index}
              className={cn(
                "mb-1 whitespace-pre-wrap wrap-anywhere font-sans text-xs leading-snug",
                line.startsWith("➜") ? "text-foreground" : "text-silver",
              )}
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
            disabled={running}
            className={cn(S.commandInput, "resize-none min-h-0 h-8 py-1")}
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            onKeyDown={(event) => {
              // Enter 发送，Shift+Enter 换行。
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (!running && command.trim()) run(command);
              }
            }}
            placeholder="输入指令，例如「有哪些待处理的推荐？」"
            autoComplete="off"
          />
          <Button
            variant="outline"
            id="btnSubmitCommand"
            size="sm"
            disabled={running || !command.trim()}
            onClick={() => run(command)}
          >
            发送
          </Button>
        </div>
      </div>
      {pending.length > 0 ? (
        <Card className="p-5 gap-4 mb-6" id="agentPending">
          <div className={S.sectionTitle}>待审批（{pending.length}）</div>
          <div className={S.sectionDesc}>以下操作会修改数据，批准后才会执行。</div>
          <div className={S.dataList}>
            {pending.map((action) => (
              <div className={S.dataRow} key={action.id} data-pending-id={action.id}>
                <span className={S.dataMain}>
                  {action.tool_name === "generate_recommendations"
                    ? "本地生成推荐"
                    : action.tool_name}
                </span>
                <span className={S.dataSub}>
                  {action.tool_name === "generate_recommendations"
                    ? "从候选池重新排序，替换待处理的推荐"
                    : action.args}
                </span>
                <Button
                  variant="outline"
                  data-action="approve-pending"
                  disabled={running}
                  onClick={async () => {
                    setRunning(true);
                    try {
                      const res = (await api.agentApproveActions([action.id])) as {
                        reply?: string | null;
                        results: { result: { error?: string; count?: number } }[];
                      };
                      const result = res.results[0]?.result;
                      if (result?.error) throw new Error(result.error);
                      if (action.tool_name === "generate_recommendations") {
                        const message = result?.count
                          ? `已生成 ${result.count} 条推荐，点击「查看推荐」打开列表。`
                          : "暂无可推荐的作品。";
                        setLines((prev) => [...prev, `[系统] ${message}`]);
                      } else notify(`已批准 ${action.tool_name}`);
                      if (res.reply) setLines((prev) => [...prev, `[Agent] ${res.reply}`]);
                    } catch (e) {
                      notify((e as Error).message, "error");
                    } finally {
                      setRunning(false);
                    }
                  }}
                >
                  批准
                </Button>
                <Button
                  variant="destructive"
                  data-action="dismiss-pending"
                  disabled={running}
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
      <Card className="p-5 gap-4 mb-8">
        <div className={S.sectionTitle}>兴趣画像</div>
        <p id="aiProfileText" className="text-sm text-muted-foreground leading-snug">
          {profile || "点击「更新兴趣画像」，根据访问记录归纳你的偏好。"}
        </p>
        <div
          id="aiTags"
          className="flex flex-wrap gap-2 empty:hidden"
          dangerouslySetInnerHTML={{ __html: tags.join("") }}
        />
      </Card>
    </>
  );
}
