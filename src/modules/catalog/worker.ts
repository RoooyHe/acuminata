import { cursorKey, scanTargets } from "./targets.ts";
import { syncCatalog } from "./sync.ts";

// Round-robin, one list request at a time. Only runs while the desktop is open.
export class CatalogWorker {
  store: any;
  load: any;
  timer?: ReturnType<typeof setTimeout>;
  enabled = false;
  busy = false;
  stopped = false;
  current = "";
  generation = 0;
  index = 0;
  scope: string;
  constructor(store, load) {
    this.store = store;
    this.load = load;
    this.scope = store.readBrowserData("default", "catalogScope", "all");
    this.enabled = store.readBrowserData("default", "catalogAuto", false);
    if (this.enabled) this.schedule(5000);
  }
  schedule(delay: number) {
    clearTimeout(this.timer);
    if (!this.stopped && this.enabled)
      this.timer = setTimeout(
        () =>
          void this.tick().catch((error) => {
            console.warn("目录同步失败", error.message);
            this.schedule(60000);
          }),
        delay,
      );
  }
  stop() {
    this.stopped = true;
    this.generation++;
    clearTimeout(this.timer);
  }
  set(enabled: boolean) {
    this.enabled = enabled;
    this.generation++;
    this.store.writeBrowserData("default", "catalogAuto", enabled);
    this.schedule(100);
  }
  // A path survives a mirror change. Never widen a missing selection to all categories.
  private selected(targets = scanTargets(this.store)) {
    return this.scope === "all" ? targets : targets.filter((t) => t.path === this.scope);
  }
  setScope(scope: string) {
    if (scope !== "all" && !scanTargets(this.store).some((t) => t.path === scope))
      throw new Error("该分类已不可用，请重新选择");
    if (scope === this.scope) return;
    this.store.writeBrowserData("default", "catalogScope", scope);
    this.scope = scope;
    this.generation++;
    this.index = 0;
    this.schedule(4000);
  }
  request(action: "check" | "retry") {
    if (this.busy) throw new Error("请等待当前页完成");
    const lists = this.selected();
    const firstFailure = lists.findIndex((item) => item.error);
    if (action === "retry" && firstFailure >= 0) this.index = firstFailure;
    for (const { target, error, page } of lists) {
      const key = cursorKey(target);
      const state = this.store.readBrowserData("default", key, null);
      if (!state) continue;
      if (action === "retry" && error) state.updated = 0;
      else if (action === "check" && page) state.checked = 0;
      else continue;
      this.store.writeBrowserData("default", key, state);
    }
    this.set(true);
  }
  status() {
    const targets = scanTargets(this.store);
    const domain = targets.length ? new URL(targets[0].target.url).hostname : "";
    const lists = this.selected(targets).map(({ target, ...rest }) => rest);
    return {
      lists,
      scope: this.scope,
      choices: targets.map(({ path, name }) => ({ path, name })),
      domain,
      size: this.store.catalogSize(),
      enabled: this.enabled,
      current: this.current,
      busy: this.busy,
      redirect: this.store.readBrowserData("default", "catalogRedirect", ""),
      history: this.store.readBrowserData("default", "catalogDomains", []),
    };
  }
  async withPausedSync(change: () => Promise<void>) {
    if (this.busy || this.enabled) throw new Error("请先暂停同步，等待当前页面完成");
    this.busy = true;
    try {
      await change();
    } finally {
      this.busy = false;
    }
  }
  async manual(resume: boolean) {
    if (this.busy) throw new Error("正在同步，请等当前页面完成");
    this.busy = true;
    try {
      const generation = this.generation;
      const target = this.scope === "all" ? undefined : this.selected()[0]?.target;
      if (this.scope !== "all" && !target) throw new Error("所选分类已不可用，请重新选择同步范围");
      return await syncCatalog(this.store, this.load, resume, {
        target,
        stopped: () => this.stopped || generation !== this.generation,
      });
    } finally {
      this.busy = false;
    }
  }
  async tick() {
    if (!this.enabled || this.stopped) return;
    if (this.busy) {
      this.schedule(3000);
      return;
    }
    const generation = this.generation;
    const lists = this.selected();
    let delay = 60000;
    for (let i = 0; i < lists.length; i++) {
      const item = lists[(this.index + i) % lists.length];
      if (
        item.error &&
        Date.now() - item.updated < Math.min(3600000, 30000 * 2 ** Math.min(7, item.tries - 1))
      )
        continue;
      const now = Date.now(),
        day = 86400000;
      let mode = "full",
        page = item.next || 1;
      if (item.error && item.attempt) ({ mode, page } = item.attempt);
      else if (
        item.page &&
        now - item.refresh >= 1800000 &&
        !item.delta &&
        now - item.checked < day / 4
      ) {
        mode = "head";
        page = 1;
      } else if (item.page && (item.delta || now - item.checked >= day / 4)) {
        mode = "delta";
        page = item.delta || 1;
      } else if (item.page && now - item.sampled >= day) {
        mode = "sample";
        page = 1 + Math.floor(Math.random() * item.page);
      } else if (!item.next && now - item.completed < 30 * day) continue;
      this.index = (this.index + i + 1) % lists.length;
      this.current =
        item.name +
        " · " +
        { full: "建库", head: "首页", delta: "增量", sample: "抽查" }[mode] +
        " · 第 " +
        page +
        " 页";
      this.busy = true;
      try {
        await syncCatalog(this.store, this.load, false, {
          target: item.target,
          mode,
          page,
          stopped: () => generation !== this.generation,
        });
      } finally {
        this.busy = false;
        this.current = "";
      }
      delay = 4000;
      break;
    }
    this.schedule(delay);
  }
}
