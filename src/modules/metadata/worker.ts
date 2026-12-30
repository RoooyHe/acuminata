import { createHash } from "node:crypto";
import { inferMetadata } from "../agent/analysis-pipeline.ts";

// Local indexing never calls a model. Remote processing needs an explicit decision
// for this provider, endpoint and model; changing any of them pauses the queue.
export class MetadataWorker {
  store: any;
  providers: any;
  timer?: ReturnType<typeof setTimeout>;
  busy = false;
  closed = false;
  generation = 0;
  error = "";
  filled = 0;
  last = 0;
  failures = 0;
  constructor(store, providers) {
    this.store = store;
    this.providers = providers;
  }
  config() {
    const { endpoint, model, provider } = this.store.getAIConfig();
    const fingerprint = createHash("sha256")
      .update(JSON.stringify([endpoint, model, provider]))
      .digest("hex");
    let origin = "";
    try {
      origin = new URL(endpoint).origin;
    } catch {}
    return { fingerprint, origin, provider, model };
  }
  enabled() {
    return (
      this.store.readBrowserData("default", "metadataConsent", "") === this.config().fingerprint
    );
  }
  status() {
    return {
      ...this.store.metadataStats(),
      ...this.config(),
      enabled: this.enabled(),
      busy: this.busy,
      error: this.error,
      filled: this.filled,
      last: this.last,
    };
  }
  stop() {
    this.closed = true;
    this.generation++;
    clearTimeout(this.timer);
  }
  schedule(delay = 1000) {
    clearTimeout(this.timer);
    if (!this.closed)
      this.timer = setTimeout(
        () =>
          void this.tick().catch(() => {
            if (!this.closed) {
              this.error = "本地索引暂时失败";
              this.schedule(60000);
            }
          }),
        delay,
      );
  }
  async control(action: string, fingerprint?: string) {
    if (action === "pause") {
      this.generation++;
      this.store.writeBrowserData("default", "metadataConsent", "");
      this.error = "";
      this.failures = 0;
    }
    if (action === "start" || action === "once") {
      const config = this.config();
      if (!config.origin || !config.model || config.fingerprint !== fingerprint)
        throw new Error("请核对模型设置后重试");
      if (!this.store.metadataStats().active) throw new Error("请先启用 1wck 适配包");
      if (this.busy) throw new Error("正在处理上一批");
      this.error = "";
      this.failures = 0;
      if (action === "start") {
        this.store.writeBrowserData("default", "metadataConsent", fingerprint);
        this.schedule(50);
      } else {
        this.store.indexMetadata();
        this.last = 0;
        this.filled = 0;
        await this.run();
      }
    }
    return this.status();
  }
  async tick() {
    if (this.closed) return;
    const indexed = this.store.indexMetadata();
    if (this.enabled() && !this.busy) await this.run();
    if (this.closed) return;
    this.schedule(
      this.failures
        ? Math.min(600000, 30000 * 2 ** Math.min(5, this.failures - 1))
        : indexed >= 150
          ? 400
          : this.enabled()
            ? 10000
            : 60000,
    );
  }
  async run() {
    if (this.busy || this.closed) return;
    const batch = this.store.metadataBatch();
    if (!batch.length) {
      this.error = "";
      this.failures = 0;
      return;
    }
    const generation = this.generation;
    const fingerprint = this.config().fingerprint;
    this.busy = true;
    try {
      const items = await inferMetadata(this.providers, batch);
      if (
        this.closed ||
        generation !== this.generation ||
        this.config().fingerprint !== fingerprint
      )
        return;
      this.filled = this.store.commitMetadata(batch, items);
      this.last = batch.length;
      this.error = "";
      this.failures = 0;
    } catch {
      if (!this.closed && generation === this.generation) {
        this.failures++;
        this.error = "模型不可用或响应无效，未覆盖资料。请核对 AI 设置。";
        if (this.failures >= 3) {
          this.store.writeBrowserData("default", "metadataConsent", "");
          this.error += "连续三次失败，已暂停。";
        }
      }
    } finally {
      this.busy = false;
    }
  }
}
