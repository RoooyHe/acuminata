import { loadAdapters } from "../modules/adapters/loader.ts";
import { describePackage } from "../modules/adapters/capabilities.ts";
import type { SettingsStore } from "./settings.ts";

export class AdapterSelection {
  private catalog: any[];
  private disabled = new Set<string>();
  readonly active: any[];
  private fixed: boolean;
  private dirs;
  constructor(options) {
    this.dirs = options.adapterDirs;
    this.fixed = !!options.adapters;
    this.catalog = options.adapters || loadAdapters(this.dirs);
    this.active = [...this.catalog];
  }
  restore(settings: SettingsStore) {
    this.disabled = new Set(settings.readBrowserData<string[]>("default", "disabledPackages", []));
    this.apply();
  }
  reload(onReload: () => void) {
    if (!this.fixed) {
      this.catalog = loadAdapters(this.dirs);
      this.apply();
      onReload();
    }
    return this.active;
  }
  private apply() {
    const enabled = this.catalog.filter(
      (pkg) => pkg.format !== "ata" || !this.disabled.has(pkg.file),
    );
    // Keep the array identity shared by capture, ranking and stores.
    this.active.splice(0, this.active.length, ...enabled);
  }

  setEnabled(file: string, enabled: boolean, settings: SettingsStore, onEnabled: () => void) {
    if (!this.catalog.some((pkg) => pkg.file === file && pkg.format === "ata")) {
      throw new Error("找不到 .ata 包");
    }
    const next = new Set(this.disabled);
    if (enabled) next.delete(file);
    else next.add(file);
    settings.writeBrowserData("default", "disabledPackages", [...next]);
    this.disabled = next;
    this.apply();
    if (enabled) onEnabled();
  }

  /** 给界面看的包摘要（名称、来源、调用了哪些能力）。 */
  getAdapterPackages() {
    return this.catalog.map((pkg) => ({
      ...describePackage(pkg),
      enabled: pkg.format !== "ata" || !this.disabled.has(pkg.file),
    }));
  }
}
