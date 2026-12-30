const { collectPage } = require("../../injected/collect");
const { matchBySites } = require("../../modules/adapters/parser.ts");
const { capabilityOptions, mergePackages } = require("../../modules/adapters/capabilities.ts");
const { extractDomain, matchSite } = require("../../shared/site-match");
function sitePackage(url, adapters) {
  const pkg = matchBySites(url, adapters);
  return pkg?.format === "ata" ? pkg : null;
}

function createCapture({ isLive, getWatchlist, getAdapters, onVisit, findRestoredVisit }) {
  async function capture(tab, restoring = false) {
    const generation = ++tab.captureGeneration;
    if (tab.pendingMedia || !isLive(tab)) return null;
    const url = tab.contents.getURL();
    const site = matchSite(url, getWatchlist());
    if (!site) return null;
    const domain = extractDomain(url) || site.domain;
    if (restoring) {
      const record = findRestoredVisit?.(url, site.domain, domain);
      return attachRecord(tab, record);
    }

    const title = tab.contents.getTitle();
    let page;
    try {
      const expr = `(${collectPage.toString()})(${JSON.stringify(getAdapters() || [])})`;
      page = await tab.contents.executeJavaScript(expr, true);
    } catch (e) {
      page = null;
    }
    if (!isLive(tab) || generation !== tab.captureGeneration || tab.contents.getURL() !== url)
      return null;

    const result = onVisit({
      url,
      title,
      domain,
      matchedRule: site.domain,
      tabId: tab.id,
      timestamp: Date.now(),
      favIconUrl: "",
      description: (page && page.description) || "",
      ogImage: (page && page.ogImage) || "",
      pageSignature: (page && page.pageSignature) || [],
      pageFields: (page && page.pageFields) || {},
    });
    return attachRecord(tab, result?.record || result?.existingRecord || null);
  }

  function attachRecord(tab, record) {
    tab.workId = record?.workId || null;
    if (record) {
      // 记下这条访问：评分浮层靠它找到要写的那条记录。
      // 60 秒内的重报沿用现有记录，刷新页面后评分仍指向同一次访问。
      tab.lastRecordId = record.id;
      tab.rating = record.rating || 0;
    }
    // 这一页认下的包调用了哪些能力（评分等）：应用据此决定是否显示评分浮层。
    matchedPackages(tab);
    return record;
  }

  /**
   * **能力只由 `.ata` 包授予。** 平台适配器（`.json`）按签名认平台，签名哪个站点都可能有，
   * 所以它只管解析（detect / collect / parse / list），不调用能力；
   * 哪个站点能调哪条能力，由绑到域名上的 `.ata` 包写明。
   */
  function matchedPackages(tab) {
    if (!isLive(tab)) return { merged: mergePackages() };
    const byDomain = sitePackage(tab.contents.getURL(), getAdapters());
    const merged = mergePackages(byDomain);
    tab.packageName = byDomain?.name || "";
    // 评分能力的选项（打完分做什么）：评分浮层照它行事。
    tab.ratingOptions = capabilityOptions(merged, "rating");
    tab.capabilityIds = merged.capabilities.map((c) => c.id);
    return { byDomain, merged };
  }

  return { capture, matchedPackages };
}
module.exports = { createCapture, sitePackage };
