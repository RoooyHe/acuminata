export function createToolRunner(gateway, executeTool) {
  // 工具执行统一入口：能力网关注册的工具（浏览器能力）必须过网关——权限与审计都在那里；
  // 其余是既有的数据工具，走原来的 orchestrator。
  const runTool = (name, args) => {
    if (gateway && gateway.listTools().some((t: any) => t.name === name)) {
      try {
        return gateway.invoke("agent", name, args);
      } catch (e: any) {
        return { error: e?.message || String(e) };
      }
    }
    return executeTool(name, args);
  };
  return runTool;
}
