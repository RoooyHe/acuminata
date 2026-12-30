import { test, expect } from "vitest";
import { createAIProviders } from "./providers.ts";

for (const provider of ["ollama", "anthropic", "openai"]) {
  test(provider + " 翻译请求固定用户确认的接收方，不附带浏览器工具", async () => {
    let config = { provider, endpoint: "https://chosen.test", model: "first" };
    const sent: any[] = [];
    const controller = new AbortController();
    const client = createAIProviders(
      () => config,
      async (url, options) => {
        sent.push({ url, options });
        const text = "示例译文";
        const data =
          provider === "ollama"
            ? { message: { content: text } }
            : provider === "anthropic"
              ? { content: [{ type: "text", text }] }
              : { choices: [{ message: { content: text } }] };
        return { status: 200, data: JSON.stringify(data) };
      },
    );
    const translator = client.translator();
    config = { provider, endpoint: "https://other.test", model: "second" };
    expect(await translator.translate("Example", "简体中文", controller.signal)).toBe("示例译文");
    expect(sent).toHaveLength(1);
    expect(new URL(sent[0].url).origin).toBe("https://chosen.test");
    const body = JSON.parse(sent[0].options.body);
    expect(body.model).toBe("first");
    expect(body.tools).toBeUndefined();
    expect(body.tool_choice).toBeUndefined();
    expect(sent[0].options.signal).toBe(controller.signal);
  });
}
