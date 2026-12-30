// Seam B: the dispatcher's real handlers, invoked directly with a fake ipcMain
// and an in-memory RecordStore. Asserts the payload shapes the renderer reads
// for 未归属访问 and 适配器健康度 — outside Electron, no window involved.

const assert = require("assert");
const { createIPCDispatcher } = require("../src/main/ipc/dispatcher.ts");
const { RecordStore } = require("../src/database/record-store.ts");
const { createExecuteTool } = require("../src/modules/agent/tools/orchestrator.ts");
const { getTool } = require("../src/modules/agent/tools/registry.ts");
const { createAIProviders } = require("../src/modules/agent/providers.ts");

function fakeIpcMain() {
  const handlers = new Map();
  return {
    handle(channel, fn) {
      handlers.set(channel, fn);
    },
    invoke(channel, ...args) {
      const fn = handlers.get(channel);
      if (!fn) throw new Error("no handler registered for " + channel);
      return fn({ sender: {} }, ...args);
    },
    async invokeFrom(sender, channel, ...args) {
      const fn = handlers.get(channel);
      if (!fn) throw new Error("no handler registered for " + channel);
      return fn({ sender }, ...args);
    },
  };
}

async function runTests() {
  console.log("Running IPC dispatcher tests...\n");

  const store = new RecordStore(":memory:", () => {});
  await store.init();

  const t = Date.now();
  const work = store.recordWorkVisit({
    keys: [{ kind: "code", value: "DISP-1", confidence: "high" }],
    title: "分派器作品",
    timestamp: t,
  });
  // 两路身份键指向不同作品：健康度要能把这对歧义报出来。
  store.recordWorkVisit({
    keys: [{ kind: "cover_hash", value: "c".repeat(32), confidence: "high" }],
    title: "分派器作品乙",
    timestamp: t,
  });
  store.recordWorkVisit({
    keys: [
      { kind: "code", value: "DISP-1", confidence: "high" },
      { kind: "cover_hash", value: "c".repeat(32), confidence: "high" },
    ],
    title: "分派器歧义",
    timestamp: t,
  });
  store.insertRecord({
    id: "d-att-1",
    url: "https://bilibili.com/v/a",
    title: "分派器作品",
    domain: "bilibili.com",
    matchedRule: "bilibili.com",
    tabId: 1,
    timestamp: t,
    workId: work.work.id,
  });
  store.insertRecord({
    id: "d-un-1",
    url: "https://bilibili.com/v/b",
    title: "未归类访问",
    domain: "bilibili.com",
    matchedRule: "bilibili.com",
    tabId: 2,
    timestamp: t + 1,
    workId: null,
  });

  const adapters = [
    { domain: "bilibili.com", matched: 3, dropped: 0, suspect: false },
    { domain: "dead.example", matched: 0, dropped: 25, suspect: true },
  ];
  const ipc = fakeIpcMain();
  createIPCDispatcher(ipc, store, { getAdapterHealth: () => adapters });

  const historyPage = await ipc.invoke("records:page", 1, 10, "all", "未归类");
  assert.deepStrictEqual(Object.keys(historyPage).sort(), ["page", "pageSize", "records", "total"]);
  assert(
    historyPage.total === 1 && historyPage.records[0].id === "d-un-1",
    "records:page 转发全局搜索",
  );
  assert(
    (await ipc.invoke("records:page", 1, 10, "all")).total === 2,
    "原有三参数 records:page 不搜索",
  );
  console.log("  ✓ records:page 保留分页形状并转发搜索");

  // ── works:unattributed ──
  const page = await ipc.invoke("works:unattributed", 1, 10, "");
  assert.deepStrictEqual(Object.keys(page).sort(), ["page", "pageSize", "records", "total"]);
  assert(page.total === 1, "未归属分页 total 为 1");
  assert(page.records[0].id === "d-un-1", "未归属分页返回那条访问");
  assert(page.records[0].workId === null, "返回的记录确实没有 workId");
  console.log("  ✓ works:unattributed 载荷形状正确");

  const searched = await ipc.invoke("works:unattributed", 1, 10, "未归类");
  assert(searched.total === 1, "works:unattributed 支持搜索");
  const noHit = await ipc.invoke("works:unattributed", 1, 10, "没有这条");
  assert(noHit.total === 0 && noHit.records.length === 0, "搜不到返回空页");
  console.log("  ✓ works:unattributed 搜索可用");

  // ── works:health ──
  const health = await ipc.invoke("works:health");
  assert(health.unattributedCount === 1, "健康度携带未归属计数");
  assert(
    Array.isArray(health.adapters) && health.adapters.length === 2,
    "健康度携带站点适配器列表",
  );
  assert(health.adapters[1].suspect === true, "失效站点在载荷里被标出");
  assert(
    Array.isArray(health.ambiguousWorks) && health.ambiguousWorks.length === 1,
    "健康度携带歧义作品列表",
  );
  assert(
    [health.ambiguousWorks[0].workA.title, health.ambiguousWorks[0].workB.title].sort().join() ===
      ["分派器作品", "分派器作品乙"].sort().join(),
    "歧义列表指出是哪两部作品",
  );
  console.log("  ✓ works:health 携带未归属计数、适配器命中与歧义作品列表");

  // 未归属页面与健康度看到的是同一个数字
  assert(page.total === health.unattributedCount, "列表总数与健康度计数一致");
  console.log("  ✓ 未归属列表与健康度计数一致");

  const shell = {};
  const browserCalls = [];
  const browserState = {
    mode: "browser",
    activeTabId: 7,
    tabs: [
      {
        id: 7,
        title: "Example",
        url: "https://example.com/",
        isLoading: false,
        canGoBack: false,
        canGoForward: false,
        error: "",
      },
    ],
  };
  const browser = {
    getState: () => browserState,
    navigate: (address) => {
      browserCalls.push(["navigate", address]);
      return browserState;
    },
    action: (action) => {
      browserCalls.push(["action", action]);
      return browserState;
    },
    setMode: (mode) => {
      browserCalls.push(["mode", mode]);
      return browserState;
    },
    newTab: () => {
      browserCalls.push(["new"]);
      return browserState;
    },
    activateTab: (tabId) => {
      browserCalls.push(["activate", tabId]);
      return browserState;
    },
    closeTab: (tabId) => {
      browserCalls.push(["close", tabId]);
      return browserState;
    },
  };
  const opened = [];
  const browserIpc = fakeIpcMain();
  createIPCDispatcher(browserIpc, store, {
    browser,
    getShellWebContents: () => shell,
    openSitePage: (url) => opened.push(url),
  });

  const browserChannels = [
    "browser:state:get",
    "browser:navigate",
    "browser:action",
    "browser:mode:set",
    "browser:tab:new",
    "browser:tab:activate",
    "browser:tab:close",
  ];
  for (const channel of browserChannels) {
    await assert.rejects(browserIpc.invokeFrom({}, channel), /sender/);
  }
  await assert.rejects(browserIpc.invokeFrom(shell, "browser:navigate", ""));
  // The sender check must precede schema validation, even for malformed inputs.
  await assert.rejects(
    browserIpc.invokeFrom({}, "browser:navigate", 42),
    (error) => JSON.parse(error.message).code === "FORBIDDEN",
  );
  await assert.rejects(
    browserIpc.invokeFrom(shell, "browser:navigate", 42),
    (error) => JSON.parse(error.message).code === "INVALID_ARG",
  );
  await assert.rejects(browserIpc.invokeFrom(shell, "browser:action", "home"));
  await assert.rejects(browserIpc.invokeFrom(shell, "browser:mode:set", "agent"));
  for (const channel of ["browser:tab:activate", "browser:tab:close"]) {
    for (const tabId of ["7", 7.5, null]) {
      await assert.rejects(browserIpc.invokeFrom(shell, channel, tabId));
    }
  }
  for (const channel of browserChannels) {
    const args =
      channel === "browser:navigate"
        ? ["example.com"]
        : channel === "browser:action"
          ? ["reload"]
          : channel === "browser:mode:set"
            ? ["settings"]
            : ["browser:tab:activate", "browser:tab:close"].includes(channel)
              ? [7]
              : [];
    assert.strictEqual(await browserIpc.invokeFrom(shell, channel, ...args), browserState);
  }
  assert.deepStrictEqual(browserCalls, [
    ["navigate", "example.com"],
    ["action", "reload"],
    ["mode", "settings"],
    ["new"],
    ["activate", 7],
    ["close", 7],
  ]);
  // 所有通道都只认外壳窗口这个发送方（不只是 browser:*）。
  await browserIpc.invokeFrom(shell, "records:open-url", "https://example.com/v/1");
  assert.deepStrictEqual(opened, ["https://example.com/v/1"]);
  console.log("  ✓ browser IPC validates every sender, address, action, mode, and integer tab ID");
  console.log("  ✓ every browser route returns the current tab-shaped BrowserState");
  console.log("  ✓ records:open-url keeps mirror resolution and uses the site opener");

  // ── agent:analyze：写了指令就走指令模式，回话原样返回 ──
  const commandSeen = [];
  const commandIpc = fakeIpcMain();
  createIPCDispatcher(commandIpc, store, {
    executeTool: () => ({ ok: true }),
    providers: {
      callWithTools: async (messages) => {
        commandSeen.push(messages[messages.length - 1]);
        return { tool_calls: [], content: "已打开下一集" };
      },
    },
  });
  const commandReply = await commandIpc.invoke("agent:analyze", "帮我打开下一集");
  assert.deepStrictEqual(commandReply, { command: true, reply: "已打开下一集", pendingActions: 0 });
  assert.strictEqual(commandSeen[0].content, "帮我打开下一集", "指令原样交给模型");
  // 没写指令仍是分析流程：返回 summary / keywords，而不是 reply。
  const analysisShape = await commandIpc.invoke("agent:analyze", "");
  assert.ok(!analysisShape.command, "空指令仍走分析流程");
  console.log("  ✓ agent:analyze runs command mode when the user typed an instruction");

  // 真实工具、审批和排序路径，只替换模型的网络传输。
  store.importCandidates({
    adapterFile: "sample.json", domain: "example.org", matchedRule: "example.org",
    groupLabel: "样本站", listName: "最新",
    entries: [{ title: "山间小路", url: "https://example.org/work/1" }],
  });
  const requests = [];
  const answers = [
    { tool_calls: [{ id: "generate", function: { name: "generate_recommendations", arguments: "{}" } }] },
    { content: "等待批准" },
    { tool_calls: [{ id: "read", function: { name: "get_recommendations", arguments: '{"limit":1}' } }] },
    { content: "推荐已更新" },
  ];
  const recIpc = fakeIpcMain();
  createIPCDispatcher(recIpc, store, {
    executeTool: createExecuteTool({
      getTool, writeStore: store.getAgentWriteStore(), readStore: store.getAgentReadStore(),
      watchlist: store.getWatchlist(), triggerReflectionOnDelete: () => {},
    }),
    providers: createAIProviders(() => ({ provider: "openai" }), async (_, options) => {
      requests.push(JSON.parse(options.body));
      return { data: JSON.stringify({ choices: [{ message: answers.shift() }] }) };
    }),
  });
  const request = await recIpc.invoke("agent:analyze", "帮我生成新推荐");
  assert.strictEqual(request.pendingActions, 1);
  assert.ok(requests[0].tools.some((t) => t.function.name === "generate_recommendations"));
  assert.strictEqual(requests[1].messages.at(-2).tool_calls[0].function.name, "generate_recommendations");
  assert.deepStrictEqual(await recIpc.invoke("recommendations:list"), []);
  const [generation] = await recIpc.invoke("agent:pending");
  const generated = await recIpc.invoke("agent:approve", [generation.id]);
  assert.strictEqual(generated.results[0].result.count, 1);
  assert.strictEqual(generated.reply, "推荐已更新");
  const shared = await recIpc.invoke("recommendations:list");
  assert.strictEqual(shared[0].title, "山间小路");
  assert.deepStrictEqual(JSON.parse(requests[3].messages.at(-1).content), shared);
  console.log("  ✓ agent generates only after approval and reads the same recommendations as the panel");

  // ── agent:approve：队列里的网关工具批准后仍走网关（授权与审计不被绕过）──
  const gatewayCalls = [];
  const toolCalls = [];
  const seenByModel = [];
  const approveIpc = fakeIpcMain();
  createIPCDispatcher(approveIpc, store, {
    gateway: {
      listTools: () => [{ name: "rate_visit", capability: "records.rating.write" }],
      invoke: (subject, name, args) => {
        gatewayCalls.push([subject, name, args]);
        return { id: "r", rating: 4 };
      },
    },
    executeTool: (name, args) => {
      toolCalls.push([name, args]);
      return { ok: true };
    },
    providers: {
      callWithTools: async (messages) => {
        seenByModel.push(...messages);
        return { tool_calls: [], content: "已评分 4 星" };
      },
    },
  });
  const convId = store.createConversation("analysis", "sys");
  store.insertMessage(convId, 0, "user", "给当前页打分", null, null);
  store.insertPendingActions(convId, [{ tool: "rate_visit", args: { rating: 4 } }]);
  const [queued] = store.getPendingActions();
  const approved = await approveIpc.invoke("agent:approve", [queued.id]);
  assert.deepStrictEqual(gatewayCalls, [["agent", "rate_visit", { rating: 4 }]]);
  assert.deepStrictEqual(toolCalls, [], "网关工具没有绕过网关直接执行");
  assert.strictEqual(store.getPendingActions().length, 0, "批准后队列清空");
  assert.strictEqual(approved.reply, "已评分 4 星", "批准的结果回到 Agent 并带回它的回话");
  const fedBack = seenByModel[seenByModel.length - 1];
  assert.strictEqual(fedBack.role, "user");
  assert.ok(fedBack.content.includes('rate_visit {"rating":4} -> {"id":"r","rating":4}'));
  assert.ok(
    seenByModel.some((m) => m.content === "给当前页打分"),
    "对话历史一并带上",
  );
  const stored = store.getConversationMessages(convId);
  assert.ok(
    stored.some((m) => m.role === "assistant" && m.content === "已评分 4 星"),
    "续跑的回合也落库",
  );
  console.log("  ✓ agent:approve sends gateway tools back through the gateway");
  console.log("  ✓ agent:approve feeds results back and resumes the conversation");

  const offline = fakeIpcMain();
  let executions = 0;
  let resumes = 0;
  createIPCDispatcher(offline, store, {
    executeTool: () => {
      executions++;
      return { ok: true };
    },
    providers: {
      callWithTools: async () => {
        resumes++;
        throw new Error("simulated offline provider");
      },
    },
  });
  store.insertPendingActions(convId, [{ tool: "delete_records", args: { ids: ["example"] } }]);
  const ids = store.getPendingActions().map((action) => action.id);
  const first = await offline.invoke("agent:approve", ids);
  assert.strictEqual(first.reply, null);
  assert.deepStrictEqual(first.results[0].result, { ok: true });
  assert.deepStrictEqual(store.getPendingActions(), []);
  assert.deepStrictEqual(await offline.invoke("agent:approve", ids), { results: [], reply: null });
  assert.strictEqual(executions, 1);
  assert.strictEqual(resumes, 1);
  console.log("  ✓ a failed conversation resume leaves the executed action approved");

  console.log("\n✅ All IPC dispatcher tests passed!");
}

runTests().catch((err) => {
  console.error("\n❌ Test failed:", err);
  process.exit(1);
});
