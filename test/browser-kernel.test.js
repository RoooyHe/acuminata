const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCapture } = require("../src/main/browser/capture");
const { createPlayback } = require("../src/main/browser/playback");
const { installSitePermissions } = require("../src/main/browser/site-permissions.ts");
const { sitePackage } = require("../src/main/browser/capture");
const { launchLinks } = require("../src/main/browser/external-links.ts");

test("external launch only accepts complete web URLs", () => {
  assert.deepEqual(
    launchLinks([
      "--",
      "--file=https://a.test",
      "javascript:void(0)",
      "https://",
      "https://name@example.test",
      "file:///C:/thing",
      "https://example.test/a?q=b&d=0",
      "http://example.test",
    ]),
    ["https://example.test/a?q=b&d=0", "http://example.test/"],
  );
});

test("ordinary documents never grant capabilities from a signature or a similar domain", () => {
  const pkg = { sites: ["video.example"], format: "ata", capabilities: [{ id: "playerTakeover" }] };
  assert.equal(sitePackage("https://player.video.example", [pkg]), pkg);
  assert.equal(sitePackage("https://other-video.example", [pkg]), null);
  assert.equal(sitePackage("https://video.example", [{ ...pkg, format: "json" }]), null);
});

test("restoring a registered page reads its rating without collecting or writing a visit", async () => {
  const { tab } = makeTab();
  tab.contents.executeJavaScript = () => assert.fail("unexpected collection");
  const { capture } = createCapture({
    isLive: () => true,
    getWatchlist: () => [{ domain: "example.com" }],
    getAdapters: () => [],
    onVisit: () => assert.fail("unexpected visit"),
    findRestoredVisit: () => ({ id: "prior", workId: "work", rating: 4 }),
  });
  await capture(tab, true);
  assert.equal(tab.lastRecordId, "prior");
  assert.equal(tab.rating, 4);
  assert.equal(tab.workId, "work");
});

test("permission choices are scoped to HTTPS main documents, device and session", async () => {
  const origin = "https://example.org";
  const contents = { getURL: () => origin, isDestroyed: () => false, mainFrame: {} };
  const session = {
    setPermissionCheckHandler(fn) {
      this.check = fn;
    },
    setPermissionRequestHandler(fn) {
      this.request = fn;
    },
  };
  let changes = 0;
  let prompts = 0;
  const permissions = installSitePermissions(
    session,
    () => contents,
    async () => ++prompts === 1,
    () => changes++,
  );
  const request = (kind, params) =>
    new Promise((done) =>
      session.request(contents, "media", done, {
        isMainFrame: true,
        requestingUrl: origin,
        mediaTypes: [kind],
        ...params,
      }),
    );
  const check = (mediaType) =>
    session.check(contents, "media", origin, { isMainFrame: true, mediaType });
  assert.equal(await request("video", { isMainFrame: false }), false);
  assert.equal(await request("video", { requestingUrl: "https://other.example" }), false);
  assert.equal(await request("video"), true);
  assert.equal(check("video"), true);
  assert.equal(check("audio"), false);
  assert.equal(await request("audio"), false);
  assert.equal(await request("audio"), false);
  assert.equal(prompts, 2);
  assert.equal(permissions.list().length, 2);
  permissions.reset(origin, "video");
  assert.equal(check("video"), false);
  const stale = request("video");
  contents.mainFrame = {};
  assert.equal(await stale, false);
  assert.equal(changes, 3);
  assert.equal(permissions.list().length, 1);
});

function makeTab() {
  const pending = Promise.withResolvers();
  const tab = {
    id: 17,
    captureGeneration: 0,
    takeoverGeneration: 1,
    contents: {
      getURL: () => "https://example.com/work",
      getTitle: () => "Example",
      executeJavaScript: () => pending.promise,
    },
  };
  return { tab, pending };
}

test("a second capture on the same URL supersedes the first one", async () => {
  const { tab, pending } = makeTab();
  const visits = [];
  const { capture } = createCapture({
    isLive: () => true,
    getWatchlist: () => [{ domain: "example.com" }],
    getAdapters: () => [],
    onVisit: (entry) => {
      visits.push(entry);
      return { record: { id: "current", rating: 4 } };
    },
  });
  const old = capture(tab);
  const current = capture(tab);
  pending.resolve({});
  assert.equal(await old, null);
  assert.equal((await current).id, "current");
  assert.deepEqual(
    visits.map((entry) => entry.tabId),
    [17],
  );
  assert.equal(tab.lastRecordId, "current");
  assert.equal(tab.rating, 4);
});

test("a playback sample arriving after Profile switch cannot update either Profile", async () => {
  const { tab, pending } = makeTab();
  let profile = "first";
  const { trackPlayback } = createPlayback({
    getWatchlist: () => [],
    getAdapters: () => [],
    profileId: () => profile,
    isLive: () => profile === "first",
    read: () => [],
    write: () => assert.fail("stale playback write"),
    titleFor: () => "Example",
  });
  const tracking = trackPlayback(tab, tab.contents, 1, tab.contents.getURL(), () => {});
  profile = "second";
  pending.resolve({ position: 60, duration: 60, ended: true });
  await tracking;
});
