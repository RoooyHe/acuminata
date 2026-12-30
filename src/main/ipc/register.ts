import { createTransport } from "./transport.ts";
import { registerBrowser } from "./browser.ts";
import { registerRecords } from "./records.ts";
import { registerSettings } from "./settings.ts";
import { registerCatalog } from "./catalog.ts";
import { registerAgent } from "./agent.ts";
import { createConversations } from "../../modules/agent/conversations.ts";
import { createApprovals } from "../../modules/agent/approvals.ts";
import { createToolRunner } from "../../modules/agent/tools/runner.ts";

export function createIPCDispatcher(ipcMain, store, deps: any = {}) {
  const { handle, browserRoute } = createTransport(ipcMain, deps);
  const runTool = createToolRunner(deps.gateway, deps.executeTool);
  const context = {
    store,
    runTool,
    providers: deps.providers,
    broadcastAgentEvent: deps.broadcastAgentEvent,
    listTools: () => (deps.gateway ? deps.gateway.listTools() : []),
  };
  registerBrowser(handle, store, deps, browserRoute);
  registerRecords(handle, store, deps);
  registerSettings(handle, store, deps, browserRoute);
  registerCatalog(handle, store, deps);
  registerAgent(handle, store, deps, createConversations(context), createApprovals(context));
}
