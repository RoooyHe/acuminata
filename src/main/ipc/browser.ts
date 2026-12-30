import type { Handle } from "./transport.ts";
export function registerBrowser(
  handle: Handle,
  store,
  {
    browser,
    revealPath,
    switchProfile,
    clash,
    openPrivateWindow,
    registry = store,
    profileId = "default",
    passwords,
    bookmarkFiles,
    collectionFiles,
    readingFile,
    readingArchiveFile,
  },
  browserRoute,
) {
  const profileRoute = (event, profile, call) =>
    browserRoute(event, () => {
      if (profile !== profileId || event.senderFrame !== event.sender.mainFrame)
        throw new Error("请重新选择用户");
      return call();
    });
  handle("reading:save", (event, profile, tabId, url) =>
    profileRoute(event, profile, async () => {
      const snapshot = await browser.readingSnapshot(profile, tabId, url);
      return store.saveReadingArticle(snapshot);
    }),
  );
  handle("browser:result:open", (event, profile, tabId, url, target) =>
    profileRoute(event, profile, () => browser.openResult(profile, tabId, url, target)),
  );
  handle("reading:list", (event, profile, query) =>
    profileRoute(event, profile, () => store.getReadingList(query)),
  );
  handle("reading:refresh", (event, profile, tabId, url, id) =>
    profileRoute(event, profile, async () => {
      const snapshot = await browser.readingSnapshot(profile, tabId, url);
      return store.refreshReadingArticle(id, snapshot);
    }),
  );
  handle("reading:batch", (event, profile, ids, action) =>
    profileRoute(event, profile, () => store.batchReadingArticles(ids, action)),
  );
  handle("reading:archive", (event, profile, action) =>
    profileRoute(event, profile, () => readingArchiveFile(action)),
  );
  handle("reading:get", (event, profile, id) =>
    profileRoute(event, profile, () => store.getReadingArticle(id)),
  );
  handle("reading:edit", (event, profile, id, edit) =>
    profileRoute(event, profile, () => store.editReadingArticle(id, edit)),
  );
  handle("reading:export", (event, profile, id) =>
    profileRoute(event, profile, () => readingFile(id)),
  );
  handle("logins:list", (event, profile) => profileRoute(event, profile, () => passwords.list()));
  handle("logins:save", (event, profile, address, username, password) =>
    profileRoute(event, profile, () => passwords.save(address, username, password)),
  );
  handle("logins:remove", (event, profile, id) =>
    profileRoute(event, profile, () => passwords.remove(id)),
  );
  handle("logins:fill", (event, profile, id, tabId) =>
    profileRoute(event, profile, () => passwords.fill(id, tabId)),
  );
  handle("browser:private:open", (event) => browserRoute(event, () => openPrivateWindow()));
  handle("browser:history", (event) => browserRoute(event, () => browser.history()));
  handle("browser:collections:list", (event, id) =>
    browserRoute(event, () => browser.collections(id)),
  );
  handle("browser:collections:file", (event, id, action) =>
    browserRoute(event, () => {
      if (profileId !== id) throw new Error("用户已切换，请重试");
      return collectionFiles(id, action);
    }),
  );
  handle("browser:tabs:organize", (event, id, action) =>
    browserRoute(event, () => browser.organizeTabs(id, action)),
  );
  handle("browser:memory", (event, id) => browserRoute(event, () => browser.tabMemory(id)));
  handle("browser:preferences:set", (event, id, prefs) =>
    browserRoute(event, () => browser.setPreferences(id, prefs)),
  );
  handle("browser:permissions", (event, profile) =>
    browserRoute(event, () => browser.permissions(profile)),
  );
  handle("browser:permission:reset", (event, profile, origin, permission) =>
    browserRoute(event, () => browser.resetPermission(profile, origin, permission)),
  );
  handle("browser:data:clear", (event, profile, kind, hours, origin) =>
    browserRoute(event, () => browser.clearBrowserData(profile, kind, hours, origin)),
  );
  handle("browser:continue-watching", (event) =>
    browserRoute(event, () => browser.continueWatching()),
  );
  registerTabRoutes(handle, browser, browserRoute);
  handle("browser:mode:set", (event, mode) =>
    browserRoute(event, () => {
      if (mode !== "browser" && mode !== "settings") throw new Error("无效的浏览器模式");
      return browser.setMode(mode);
    }),
  );
  // ── 书签 ──────────────────────────────────────────────────────────────────
  handle("bookmarks:list", (_, folder) => store.getBookmarks(folder));
  handle("bookmarks:file", (event, profile, action) =>
    browserRoute(event, () => {
      if (profile !== profileId) throw new Error("用户已切换");
      return bookmarkFiles(action);
    }),
  );
  handle("bookmarks:update", (_, id, title, folder) => store.updateBookmark(id, title, folder));
  handle("bookmarks:add", (_, url, title, folder) => store.addBookmark({ url, title, folder }));
  handle("bookmarks:remove", (_, id) => store.removeBookmark(id));
  handle("bookmarks:find", (_, url) => store.findBookmarkByUrl(url));

  // ── 下载 ──────────────────────────────────────────────────────────────────
  handle("downloads:list", (_, limit) =>
    store.getDownloads(limit, profileId).map((row) => browser.downloadInfo(row)),
  );
  handle("downloads:search", (event, profile, search, page) =>
    profileRoute(event, profile, () => {
      const { items, total } = store.searchDownloads(profile, search, page);
      return { total, items: items.map((row) => browser.downloadInfo(row)) };
    }),
  );
  handle("downloads:control", (event, id, job, action) =>
    browserRoute(event, () => {
      const row = store.getDownload(job, profileId);
      if (!row || id !== profileId) throw new Error("当前用户没有该下载任务");
      browser.controlDownload(row, action);
    }),
  );
  handle("downloads:remove", (_, id) => store.removeDownload(id, profileId));
  handle("downloads:clear", () => store.clearDownloads(profileId));
  handle("downloads:reveal", (_, id) => {
    const row = store.getDownload(id, profileId);
    if (!row || !row.savePath) return false;
    return revealPath ? revealPath(row.savePath) : false;
  });

  // ── Profile（session 隔离）────────────────────────────────────────────────
  handle("profiles:list", () => registry.getProfiles());
  handle("profiles:create", (_, name) => registry.createProfile(name));
  handle("profiles:remove", (_, id) => id !== profileId && registry.removeProfile(id));
  handle("profiles:switch", async (_, id) => {
    const profile = registry.getProfile(id);
    if (!profile) throw new Error("没有这个 Profile");
    if (switchProfile) await switchProfile(profile);
    return registry.getProfiles();
  });
  // ── Clash 内核（mihomo）────────────────────────────────────────────────────
  // 机场配置 → 起内核 → 测速 / 切节点。内核自己跑在主进程里，界面只问状态。
  const clashApi = () => {
    if (!clash) throw new Error("Clash 内核不可用");
    return clash;
  };
  handle("clash:status", () => clashApi().status());
  handle("clash:load", (_, source) => clashApi().load(source));
  handle("clash:start", () => clashApi().start());
  handle("clash:stop", () => clashApi().stop());
  handle("clash:test", () => clashApi().test());
  handle("clash:select", (_, name) => clashApi().select(name));
  handle("clash:core", (_, corePath) => clashApi().setCorePath(corePath));
}

export function registerTabRoutes(handle: Handle, browser, browserRoute) {
  handle("browser:tab:command", (event, id, command) =>
    browserRoute(event, () => browser.tabCommand(id, command)),
  );
  handle("browser:state:get", (event) => browserRoute(event, () => browser.getState()));
  handle("browser:tab:new", (event) => browserRoute(event, () => browser.newTab()));
  handle("browser:tab:activate", (event, tabId) =>
    browserRoute(event, () => {
      if (!Number.isInteger(tabId)) throw new Error("无效的标签页 ID");
      return browser.activateTab(tabId);
    }),
  );
  handle("browser:tab:close", (event, tabId) =>
    browserRoute(event, () => {
      if (!Number.isInteger(tabId)) throw new Error("无效的标签页 ID");
      return browser.closeTab(tabId);
    }),
  );
  handle("browser:navigate", (event, address) =>
    browserRoute(event, () => {
      if (typeof address !== "string" || !address.trim()) throw new Error("Enter a URL");
      return browser.navigate(address);
    }),
  );
  handle("browser:action", (event, action) =>
    browserRoute(event, () => {
      if (!["back", "forward", "reload"].includes(action)) {
        throw new Error("无效的浏览器操作");
      }
      return browser.action(action);
    }),
  );
}
