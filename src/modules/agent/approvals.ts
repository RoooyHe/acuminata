import { agentLoop, executeApprovedActions } from "./executor.ts";
import { buildApprovalMessages } from "./prompts.ts";
export function createApprovals({ store, providers, runTool, broadcastAgentEvent, listTools }) {
  async function approve(actionIds) {
    const approved = store.getPendingActions().filter((a: any) => actionIds.includes(a.id));
    const results = await executeApprovedActions(
      actionIds,
      // 走 runTool：队列里可能有网关工具，批准后仍要过网关的授权与审计。
      runTool,
      store.getPendingActions.bind(store),
    );
    store.resolvePendingActions(actionIds, "approved");
    // 结果回到 Agent：否则模型不知道批准的动作有没有做成，多步任务走不下去。
    const conversationId = approved[0] && approved[0].conversation_id;
    let reply = null;
    if (conversationId && results.length > 0) {
      try {
        reply = await resumeConversation(conversationId, results, listTools());
      } catch (e: any) {
        // 动作已经执行完了，模型续不上只影响「它知不知道」，不该让批准本身失败。
        reply = null;
        console.error("[Agent] resume after approval failed:", e?.message || e);
      }
    }
    return { results, reply };
  }
  function dismiss(actionIds) {
    store.resolvePendingActions(actionIds, "dismissed");
    return { dismissed: actionIds.length };
  }
  /**
   * 批准之后接着跑：把这段对话的历史取出来，补一条「用户批准了这些动作，结果如下」，
   * 再让 Agent 往下走。新拦下的动作照旧进队列。
   *
   * 结果用一条普通 user 消息带回去，而不是伪造 tool 消息：协议要求每条 tool 消息
   * 对应一个 tool_call_id，而队列里的动作没有存它。
   */
  async function resumeConversation(conversationId, results, gatewayTools) {
    const history = store.getConversationMessages(conversationId);
    const messages = buildApprovalMessages(history, results);
    const lastRound = history.reduce((max: number, row: any) => Math.max(max, row.round || 0), 0);
    const save = (
      conv: string,
      round: number,
      role: string,
      content: string,
      calls: any,
      callId: string,
    ) => store.insertMessage(conv, lastRound + round, role, content, calls, callId);

    const { result, pendingActions } = await agentLoop(
      messages,
      providers,
      runTool,
      broadcastAgentEvent,
      conversationId,
      save,
      gatewayTools,
    );
    store.insertPendingActions(conversationId, pendingActions);
    return result;
  }
  return { approve, dismiss };
}
