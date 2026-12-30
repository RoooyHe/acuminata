import type { Handle } from "./transport.ts";
export function registerSettings(
  handle: Handle,
  store,
  {
    backupDir,
    loadAdapterPackage,
    readAdapterPackage,
    saveAdapterPackage,
    setAdapterPackageEnabled,
    removeAdapterPackage,
    reloadAdapters,
    desktop,
  },
  browserRoute,
) {
  handle("desktop:status", (event) => browserRoute(event, () => desktop.status()));
  handle("desktop:action", (event, action) =>
    browserRoute(event, () => (action === "defaults" ? desktop.defaults() : desktop.check())),
  );
  // 备份：整份库写到用户数据目录，只留最近几份。
  handle("db:backup", () => store.backup(backupDir));
  // ── 适配器包（.ata）───────────────────────────────────────────────────────
  // 包是数据：加载 = 写进用户目录 + 重读适配器；删掉 = 删文件 + 重读。
  handle("adapters:list", () => store.getAdapterPackages());

  handle("adapters:load", (_, text, fileName) => {
    if (!loadAdapterPackage) throw new Error("加载适配器包不可用");
    return loadAdapterPackage(text, fileName);
  });

  handle("adapters:read", (_, file) => {
    if (!readAdapterPackage) throw new Error("读取适配器包不可用");
    return readAdapterPackage(file);
  });

  handle("adapters:save", (_, file, text) => {
    if (!saveAdapterPackage) throw new Error("保存适配器包不可用");
    return saveAdapterPackage(file, text);
  });

  handle("adapters:set-enabled", (event, file, enabled) =>
    browserRoute(event, () => setAdapterPackageEnabled(file, enabled)),
  );

  handle("adapters:remove", (_, file) => {
    if (!removeAdapterPackage) throw new Error("删除适配器包不可用");
    return removeAdapterPackage(file);
  });

  // 重新读一遍适配器目录：仓库里的包改了、用户自己放了文件，不必重启应用。
  handle("adapters:reload", () => {
    if (!reloadAdapters) throw new Error("重新加载适配器不可用");
    return reloadAdapters();
  });

  handle("watchlist:get", () => store.getWatchlist());

  handle("watchlist:add", (_, entry) => {
    return store.addWatchlist(entry);
  });

  handle("watchlist:remove", (_, domain) => {
    return store.removeWatchlist(domain);
  });

  handle("settings:enabled", () => store.getEnabled());
  handle("settings:set-enabled", (_, val) => {
    store.setEnabled(val);
    return true;
  });

  handle("settings:bounds", () => store.getWindowBounds());
  handle("settings:save-bounds", (_, bounds) => {
    store.saveWindowBounds(bounds);
    return true;
  });

  handle("locale:get", () => store.getLocale());
  handle("locale:set", (_, code) => {
    store.setLocale(code);
    return true;
  });

  handle("ai:config:get", () => store.getAIConfig());
  handle("ai:config:set", (_, config) => {
    store.setAIConfig(config);
    return true;
  });
}
