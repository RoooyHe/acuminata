import { agentLoop } from "./executor.ts";
import { analysisFromReply } from "./analysis-pipeline.ts";
import { buildAnalysisMessages, buildAutoCleanMessages, buildCommandMessages } from "./prompts.ts";
export function createConversations({ store, providers, runTool, broadcastAgentEvent, listTools }) {
  async function start(kind, messages, gatewayTools) {
    const [sysMsg, userMsg] = messages;
    const convId = store.createConversation(kind, sysMsg.content);
    store.insertMessage(convId, 0, "user", userMsg.content, null, null);

    const { result, pendingActions } = await agentLoop(
      messages,
      providers,
      runTool,
      broadcastAgentEvent,
      convId,
      store.insertMessage.bind(store),
      gatewayTools,
    );
    store.completeConversation(convId, result || "");
    store.insertPendingActions(convId, pendingActions);
    return { result, pendingActions };
  }
  async function analyze(customCommand) {
    const gatewayTools = listTools();
    try {
      // 用户写了指令就走指令模式：没有指令才是「更新兴趣画像」。
      if (typeof customCommand === "string" && customCommand.trim()) {
        const { result, pendingActions } = await start(
          "command",
          buildCommandMessages(customCommand.trim()),
          gatewayTools,
        );
        return { command: true, reply: result || "", pendingActions: pendingActions.length };
      }
      const records = store.extractHighValueRecords();
      if (records.length === 0) {
        return { error: "No high-value records to analyze.", keywords: [], summary: "" };
      }

      const messages = buildAnalysisMessages(records, store.getWatchlist());
      const { result, pendingActions } = await start("analysis", messages, gatewayTools);
      const analysis = analysisFromReply(providers, result || "");

      return {
        summary: analysis.summary,
        keywords: analysis.keywords,
        recordsAnalyzed: records.length,
        pendingActions: pendingActions.length,
      };
    } catch (e) {
      return { error: e.message };
    }
  }
  async function autoClean() {
    const gatewayTools = listTools();
    try {
      const profile = store.buildAgentProfile();
      const stats = runTool("get_statistics", {});
      const watchlistData = runTool("get_watchlist", {});

      const messages = buildAutoCleanMessages(stats, watchlistData, profile);
      return await start("auto_clean", messages, gatewayTools);
    } catch (e) {
      return { error: e.message };
    }
  }
  return { analyze, autoClean };
}
