// 敏感网关工具要审批；网关工具的参数 schema 要真的到模型手里。
import assert from "assert";
import { test } from "vitest";
import { agentLoop } from "./executor.ts";
import { getAnthropicTools, getOpenAITools } from "./tools/registry.ts";

const gatewayTools = [
  { name: "rate_visit", description: "评分", sensitive: true, schema: { type: "object" } },
  {
    name: "read_page_content",
    description: "读正文",
    schema: { type: "object", properties: { maxChars: { type: "number" } } },
  },
];

test("敏感网关工具进审批队列，普通网关工具直接执行", async () => {
  const executed: string[] = [];
  const executeTool: any = (name: string) => {
    executed.push(name);
    return { ok: true };
  };
  executeTool.getAllHandlerNames = () => ["rate_visit", "read_page_content"];

  let round = 0;
  const providers = {
    callWithTools: async () => {
      round++;
      if (round > 1) return { tool_calls: [], content: "done" };
      return {
        tool_calls: [
          { id: "1", name: "rate_visit", arguments: "{}" },
          { id: "2", name: "read_page_content", arguments: "{}" },
        ],
        content: "",
      };
    },
  };

  const { result, pendingActions } = await agentLoop(
    [],
    providers,
    executeTool,
    null,
    null,
    null,
    gatewayTools,
  );

  assert.deepStrictEqual(executed, ["read_page_content"], "只有非敏感网关工具直接执行");
  assert.deepStrictEqual(
    pendingActions.map((a: any) => a.tool),
    ["rate_visit"],
    "敏感网关工具进队列等审批",
  );
  assert.strictEqual(result, "done");
});

test("网关工具的参数 schema 到模型手里", () => {
  const openai = getOpenAITools(gatewayTools).find(
    (t: any) => t.function.name === "read_page_content",
  );
  assert.ok(openai);
  assert.strictEqual(openai.function.parameters.properties.maxChars.type, "number");
  const anthropic = getAnthropicTools(gatewayTools).find(
    (t: any) => t.name === "read_page_content",
  );
  assert.ok(anthropic);
  assert.strictEqual(anthropic.input_schema.properties.maxChars.type, "number");
});
