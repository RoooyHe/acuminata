const http = require("http");
const { app, BrowserWindow } = require("electron");
const { createBrowser } = require("../src/main/browser/index");
const { registerMediaScheme } = require("../src/main/media/proxy.ts");

// 站点页里的广告：外链就是广告（规则由适配器给）。测试要看到两件事：
// 1. 外链被藏起来（页面上看不见）；
// 2. 广告图不再下载（实测每页约 5MB）。

registerMediaScheme();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const AD_IMAGE = Buffer.alloc(256 * 1024, 7);
const AD_IMAGE_PATH = "/ad-image.png";

async function main() {
  await app.whenReady();
  app.on("window-all-closed", () => {});

  let sentImage = false;
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push(req.url);
    if (req.url === AD_IMAGE_PATH) {
      // 慢一点地给：广告图要是在 DOM 就绪前就下完了，就测不出「不再下载」这件事。
      setTimeout(() => {
        if (res.destroyed) return;
        sentImage = true;
        res.writeHead(200, { "Content-Type": "image/png", "Content-Length": AD_IMAGE.length });
        res.end(AD_IMAGE);
      }, 2000);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html><head></head>
      <body>
        <script>var maccms = {};</script>
        <div id="ads">
          <a id="ad-link" href="http://ads.example.com/landing"><img id="ad-image" src="${AD_IMAGE_PATH}"></a>
          <a id="ad-text" href="http://ads.example.com/text">广告文字</a>
        </div>
        <div id="content">
          <a id="own-link" href="/other.html">站内链接</a>
          <a id="own-image-link" href="http://elsewhere.example.com/x"><img src="${AD_IMAGE_PATH}"></a>
        </div>
      </body></html>`);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;

  const hostWindow = new BrowserWindow({
    show: true,
    width: 1000,
    height: 700,
    webPreferences: { sandbox: true, contextIsolation: false, nodeIntegration: false },
  });
  const sitePage = createBrowser({
    hostWindow,
    getAdapters: () => [
      {
        file: "ads.ata",
        format: "ata",
        sites: ["127.0.0.1"],
        capabilities: [{ id: "adFilter", options: { hideExternalLinks: true } }],
      },
    ],
    getWatchlist: () => [],
    onVisit: () => null,
  });
  hostWindow.on("resize", () => {
    if (!sitePage.view) return;
    const { width, height } = hostWindow.getContentBounds();
    sitePage.view.setBounds({ x: 0, y: 0, width, height });
  });

  sitePage.open(`${origin}/page.html`);
  sitePage.view.setBounds({ x: 0, y: 0, width: 1000, height: 700 });
  await sleep(3500);
  await sitePage.webContents.executeJavaScript(`document.getElementById("ads").insertAdjacentHTML(
    "beforeend", '<a id="late-ad" href="https://ads.example.com/late"><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw=="></a>')`);
  await sleep(500);

  const state = await sitePage.webContents.executeJavaScript(`(() => {
    const visibility = (id) => {
      const element = document.getElementById(id);
      return element ? getComputedStyle(element).visibility + "/" + getComputedStyle(element).display : null;
    };
    const transferred = performance
      .getEntriesByType("resource")
      .filter((entry) => entry.name.includes("ad-image"))
      .reduce((sum, entry) => sum + (entry.transferSize || 0), 0);
    return {
      lateAd: visibility("late-ad"),
      adLink: visibility("ad-link"),
      adText: visibility("ad-text"),
      ownLink: visibility("own-link"),
      ownImageLink: visibility("own-image-link"),
      adImageGone: !document.getElementById("ad-image"),
      adImageBytes: transferred,
    };
  })()`);

  const failures = [];
  const expect = (condition, message) => {
    if (!condition) failures.push(message);
  };
  expect(state.adLink.endsWith("/none"), "外链横幅广告没有被藏起来: " + state.adLink);
  expect(!state.adText.endsWith("/none"), "纯文字的外链被误藏: " + state.adText);
  expect(!state.ownLink.endsWith("/none"), "站内链接被误藏: " + state.ownLink);
  expect(state.ownImageLink.endsWith("/none"), "带图的外链没有被藏起来: " + state.ownImageLink);
  expect(state.lateAd.endsWith("/none"), "动态广告未隐藏");
  expect(state.adImageGone, "广告图还在页面上，下载停不下来");
  expect(!sentImage, "广告图响应发出前未取消请求");
  expect(state.adImageBytes < AD_IMAGE.length / 8, `广告图还是下载了 ${state.adImageBytes} 字节`);

  server.close();
  if (failures.length) {
    console.error("SITE ADS TEST FAILED");
    for (const failure of failures) console.error("  ✗ " + failure);
    console.error("state: " + JSON.stringify(state));
    console.error("requests: " + JSON.stringify(requests));
    return 1;
  }
  console.log(
    "SITE ADS TEST PASSED: external ad links hidden, ad image not downloaded " +
      `(${state.adImageBytes} bytes)`,
  );
  return 0;
}

main()
  .then((code) => app.exit(code))
  .catch((error) => {
    console.error("SITE ADS TEST FAILED: " + (error && error.stack ? error.stack : error));
    app.exit(1);
  });
