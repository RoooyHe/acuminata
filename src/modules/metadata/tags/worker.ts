import { endpoint, model, inferTags } from "./minimax.ts";
import { ModelError } from "./validation.ts";
const preference = "m4TagCleaningV1";
export class TagCleaner {
  store: any;
  request: typeof fetch;
  timer?: ReturnType<typeof setTimeout>;
  busy = false;
  generation = 0;
  failures = 0;
  empty = 0;
  error = "";
  last = 0;
  filled = 0;
  constructor(store, request = fetch) {
    this.store = store;
    this.request = request;
  }
  key() {
    const { endpoint: base, apiKey } = this.store.getAIConfig();
    try {
      if (["https://api.minimax.cn", "https://api.minimaxi.com"].includes(new URL(base).origin))
        return apiKey?.trim();
    } catch {}
    return "";
  }
  configIssue() {
    if (!this.store.getAIConfig().apiKey?.trim()) return "请先在 AI 设置中配置 MiniMax 密钥";
    return this.key()
      ? ""
      : "已保存密钥，但接口地址未识别。请在 AI 设置选择 OpenAI 并填写 https://api.minimax.cn/v1";
  }
  enabled() {
    return this.store.readBrowserData("default", preference, false) === true;
  }
  status() {
    return {
      ...this.store.tagCleaningStats(),
      enabled: this.enabled(),
      busy: this.busy,
      error: this.error,
      last: this.last,
      filled: this.filled,
      configIssue: this.configIssue(),
      provider: "MiniMax",
      model,
      origin: new URL(endpoint).origin,
      fingerprint: "",
    };
  }
  stop() {
    clearTimeout(this.timer);
    this.generation++;
  }
  pause() {
    this.stop();
    this.store.writeBrowserData("default", preference, false);
  }
  schedule(delay = 2000) {
    clearTimeout(this.timer);
    if (this.enabled())
      this.timer = setTimeout(
        () =>
          void this.run().catch(() => {
            this.error = "清洗任务暂停，请检查本地数据库";
          }),
        delay,
      );
  }
  async control(action: string) {
    if (action === "tagsPause") this.pause();
    if (action === "tagsStart" || action === "tagsOnce") {
      if (this.busy || this.enabled()) throw Error("清洗已启动");
      const issue = this.configIssue();
      if (issue) throw Error(issue);
      this.error = "";
      this.last = this.filled = 0;
      this.failures = this.empty = 0;
      if (action === "tagsOnce") await this.run();
      else {
        this.store.writeBrowserData("default", preference, true);
        this.schedule(50);
      }
    }
    return this.status();
  }
  async run() {
    if (this.busy) return;
    this.busy = true;
    const generation = this.generation;
    let delay = 2000;
    try {
      const key = this.key();
      if (!key) throw new ModelError(this.configIssue());
      const rows = this.store.tagCleaningBatch();
      if (!rows.length) {
        delay = 60000;
        return;
      }
      const result = await inferTags(key, rows, this.request);
      if (this.generation !== generation) return;
      if (key !== this.key()) throw new ModelError("模型设置已变更");
      this.filled = this.store.commitCleanTags(rows, result);
      this.last = result.filter(Boolean).length;
      if (this.last < rows.length) {
        throw new ModelError(
          `通过校验 ${this.last} 部，补充 ${this.filled} 部。另有 ${rows.length - this.last} 部缺少结果或证据无效，保留待处理`,
        );
      }
      this.failures = 0;
      this.error = "";
      this.empty = this.filled ? 0 : this.empty + 1;
      if (this.empty >= 3) throw new ModelError("连续三批没有可用标签，请检查结果");
    } catch (e) {
      if (this.generation !== generation) return;
      delay = 30000 * 2 ** this.failures++;
      this.error =
        e instanceof ModelError
          ? e.message
          : e instanceof SyntaxError
            ? "模型返回的 JSON 无法解析，本批未写入"
            : e instanceof Error && /^HTTP \d{3}$/.test(e.message)
              ? "模型接口返回 " + e.message
              : e instanceof Error && e.name === "TimeoutError"
                ? "模型请求超时，本批未写入"
                : "清洗失败，请检查网络连接和本地数据库";
      if (e instanceof ModelError || this.failures >= 3) {
        this.pause();
        this.error += "，已暂停";
      }
    } finally {
      this.busy = false;
      if (this.generation === generation) this.schedule(delay);
    }
  }
}
