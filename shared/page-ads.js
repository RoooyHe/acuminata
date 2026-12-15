// 站点页里的广告藏起来。规则由适配器给（平台规则落在适配器里，见 docs/adapters/template.md）。
//
// 站点页是我们承载的，广告是别人的生意：这个平台上的横幅广告就是「带图的外链」。
// 把外链藏掉、顺手把里面的图片摘了，图片就不会再下载（实测每页约 5MB 的广告图）。

function hidePageAds(rules) {
  if (!rules || typeof rules !== "object") return { hidden: 0 };
  const host = location.hostname;
  let hidden = 0;

  const hide = (element) => {
    if (!element || element.dataset.acuminataAdHidden) return;
    element.dataset.acuminataAdHidden = "1";
    element.style.display = "none";
    hidden++;
  };

  if (rules.hideExternalLinks) {
    for (const anchor of document.querySelectorAll("a[href]")) {
      let url;
      try {
        url = new URL(anchor.getAttribute("href"), location.href);
      } catch (e) {
        continue;
      }
      if (url.protocol !== "http:" && url.protocol !== "https:") continue;
      if (url.hostname === host) continue;
      // 只认横幅广告（带图的）：纯文字的外链可能是正经链接，不能藏。
      const images = anchor.querySelectorAll("img");
      const background = /url\(/i.test(anchor.getAttribute("style") || "");
      if (!images.length && !background) continue;
      hide(anchor);
      // 图片已经不在页面上了，下载也一并停掉。
      for (const image of images) image.remove();
      if (background) anchor.style.backgroundImage = "none";
    }
  }

  return { hidden };
}

module.exports = { hidePageAds };
