const { collectLinkPaths, paintLinkStatus } = require("../../injected/link-status");
const { hidePageAds } = require("../../injected/ads");
const { extractDomain, matchSite } = require("../../shared/site-match");
const { resolveGroup } = require("../../modules/works/cluster.ts");
const { capabilityOptions } = require("../../modules/adapters/capabilities.ts");
function createPageEnhancements({
  isLive,
  tabs,
  matchedPackages,
  getWatchlist,
  getAdapters,
  getVisitStatus,
  read,
  playbackKey,
}) {
  /** 按包调用的「广告过滤」能力把站点页里的广告藏起来（页面 DOM 一就绪就做，别让广告先亮出来）。 */
  async function hideAds(tab) {
    if (!isLive(tab)) return;
    const { merged } = matchedPackages(tab);
    const rules = capabilityOptions(merged, "adFilter");
    if (!rules) return;
    const expr = `(${hidePageAds.toString()})(${JSON.stringify(rules)})`;
    try {
      // WebContents 在主文档加载中会等到 did-stop-loading，届时图片可能已经下载。
      // dom-ready 的主帧可以立即执行，且不会把本次规则排队带到下一次导航。
      const frame = tab.contents.mainFrame;
      if (frame.url !== tab.contents.getURL()) return;
      const result = await frame.executeJavaScript(expr);
      if (result && result.hidden) {
        console.log(`[Browser] hid ${result.hidden} ad links`);
      }
    } catch (e) {
      // 页面正在导航就等下一次。
    }
  }

  /**
   * 「链接状态」能力：在页面里的链接上标出已看/未看与评分。
   *
   * 「看没看过」由桌面端按**同组同路径**回答（写入路径那把钥匙：镜像算同一个来源），
   * 页面里没有我们的数据——它只负责列链接与画徽标。
   */
  function repaintLinkStatuses() {
    for (const tab of tabs.values()) {
      if (tab.capabilityIds.includes("linkStatus")) {
        void paintLinkStatuses(tab).catch((error) =>
          console.error("[Browser] link status failed:", error),
        );
      }
    }
  }

  async function paintLinkStatuses(tab) {
    if (!isLive(tab)) return;
    const { merged } = matchedPackages(tab);
    const options = capabilityOptions(merged, "linkStatus");
    if (!options) return;
    const url = tab.contents.getURL();
    const watchlist = getWatchlist();
    // 只标登记过的站点：没登记的站我们根本没有访问记录（CONTEXT.md「站点」）。
    const site = matchSite(url, watchlist);
    if (!site) return;
    const { key: siteKey, domains: mirrors } = resolveGroup(
      site.domain,
      extractDomain(url),
      watchlist,
      getAdapters(),
    );
    let links;
    try {
      const expr = `(${collectLinkPaths.toString()})(${JSON.stringify(options.selector || "")},${JSON.stringify(mirrors)})`;
      links = (await tab.contents.executeJavaScript(expr, true)) || [];
    } catch (e) {
      return;
    }
    // 比对的钥匙：**站点组**（镜像算同一个来源）——与写入路径的 site 列同一把。
    const status = getVisitStatus(
      siteKey,
      links.map((link) => link.path),
    );
    try {
      const progress = new Map();
      for (const entry of read("playback", [])) {
        const key = playbackKey(entry.url);
        const current = progress.get(key);
        if (!current || (entry.ended && !current.ended)) progress.set(key, entry);
      }
      for (const link of links) {
        const playback = progress.get(playbackKey(link.href));
        const visit = status[link.path];
        status[link.path] = {
          label:
            visit?.label ||
            (playback?.ended ? "已看完" : playback ? "观看中" : visit?.watched ? "已打开" : "未看"),
          rating: visit?.rating || 0,
        };
      }
      if (!isLive(tab) || tab.contents.getURL() !== url) return;
      const expr = `(${paintLinkStatus.toString()})(${JSON.stringify(status)}, ${JSON.stringify({ ...options, mirrors })})`;
      await tab.contents.executeJavaScript(expr, true);
    } catch (e) {
      // 页面正在导航就等下一次。
    }
  }

  return { hideAds, repaintLinkStatuses, paintLinkStatuses };
}
module.exports = { createPageEnhancements };
