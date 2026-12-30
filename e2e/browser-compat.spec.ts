import { test, expect, _electron as electron } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("外部链接、密码填入、站点清理和弹窗回调", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acuminata-compat-"));
  const root = path.join(__dirname, "..");
  const app = await electron.launch({
    args: [
      path.join(root, "out/main/index.js"),
      "--use-fake-device-for-media-stream",
      "--user-data-dir=" + path.join(dir, "user"),
    ],
    env: {
      ...process.env,
      ACUMINATA_APP_ROOT: root,
      ACUMINATA_DB_PATH: path.join(dir, "test.db"),
      ACUMINATA_ADAPTER_DIR: path.join(dir, "adapters"),
      ACUMINATA_CLASH_DIR: path.join(dir, "clash"),
    },
  });
  try {
    const win = await app.firstWindow();
    await win.waitForSelector("body[data-app-ready='1']");
    await app.evaluate(({ app, session }) => {
      const s = session.fromPartition("persist:acuminata");
      s.protocol.handle("https", async (request) => {
        const url = new URL(request.url);
        const html = (value: string) =>
          new Response(value, { headers: { "Content-Type": "text/html" } });
        if (url.hostname === "identity.test" || url.hostname === "checkout.test") {
          const proof =
            url.hostname === "identity.test"
              ? "identity"
              : request.method + ":" + (await request.text());
          return html(
            `<script>window.opener?.postMessage(${JSON.stringify(proof)}, "https://store.test");</script>`,
          );
        }
        return html(`<title>Test login</title>
          <script>window.messages=[]; window.addEventListener("message",e=>window.messages.push(e.data));</script>
          <form method="post"><input autocomplete="username"><input type="password" autocomplete="current-password"></form>
          <form id="pay" action="https://checkout.test" method="POST" target="checkout"><input name="order" value="fixture"></form>`);
      });
      app.emit("second-instance", {}, ["app", "--", "https://store.test/login"], "", {});
    });
    const state = () => win.evaluate(() => window.electronAPI.getBrowserState());
    const loaded = async (url: string) => {
      await expect
        .poll(async () => {
          const s = await state();
          return s.tabs.find((tab) => tab.id === s.activeTabId && !tab.isLoading)?.url;
        })
        .toBe(url);
    };
    await loaded("https://store.test/login");
    const id = (await state()).activeTabId;
    const inspect = (script: string) =>
      app.evaluate(
        ({ webContents }, { id, script }) =>
          webContents.fromId(id)!.executeJavaScript(script, true),
        { id, script },
      );
    const sample = "fixture-only-" + Date.now();
    await win.locator("#browserSettings").click();
    await win
      .getByRole("navigation", { name: "设置分组" })
      .getByRole("button", { name: "浏览器", exact: true })
      .click();
    await expect(win.getByText("当前构建未启用签名更新")).toBeVisible();
    await win.getByRole("button", { name: "密码", exact: true }).click();
    await win.getByRole("button", { name: "使用当前站点" }).click();
    await win.getByLabel("登录账号").fill("fixture");
    await win.getByLabel("登录密码").fill(sample);
    win.once("dialog", (dialog) => dialog.accept());
    await win.getByRole("button", { name: "保存账号" }).click();
    const fill = win.getByRole("button", { name: "填入当前页" });
    await expect(fill).toBeEnabled();
    const vault = await win.evaluate(() => window.electronAPI.listLogins("default"));
    expect(vault.available).toBe(true);
    expect(JSON.stringify(vault)).not.toContain(sample);
    const login = vault.entries[0].id;
    await app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    });
    await fill.click();
    await expect(win.locator("#agentWorkspace")).toBeHidden();
    expect(await inspect('document.querySelector("input").value')).toBe("fixture");
    expect(await inspect('document.querySelector("input[type=password]").value.length')).toBe(
      sample.length,
    );
    expect(fs.readFileSync(path.join(dir, "test.db")).includes(Buffer.from(sample))).toBe(false);
    await inspect(
      `localStorage.setItem("sample", "1"); window.open("https://identity.test/", "login"); true`,
    );
    await loaded("https://identity.test/");
    await expect.poll(() => inspect("window.messages[0]")).toBe("identity");
    const popup = (await state()).activeTabId;
    await expect(
      win.evaluate(({ login, popup }) => window.electronAPI.fillLogin("default", login, popup), {
        login,
        popup,
      }),
    ).rejects.toThrow();
    await win.evaluate((popup) => window.electronAPI.closeBrowserTab(popup), popup);
    await inspect('document.querySelector("#pay").submit(); true');
    await loaded("https://checkout.test/");
    await expect.poll(() => inspect("window.messages[1]")).toBe("POST:order=fixture");
    await win.evaluate(async () => {
      const api = window.electronAPI;
      await api.closeBrowserTab((await api.getBrowserState()).activeTabId);
      await api.clearBrowserData("default", "siteData", 0, "https://other.test");
    });
    expect(await inspect('localStorage.getItem("sample")')).toBe("1");
    await win.evaluate(() =>
      window.electronAPI.clearBrowserData("default", "siteData", 0, "https://store.test"),
    );
    expect(await inspect('localStorage.getItem("sample")')).toBe(null);
    await win.evaluate((login) => window.electronAPI.removeLogin("default", login), login);
    expect((await win.evaluate(() => window.electronAPI.listLogins("default"))).entries).toEqual(
      [],
    );
    const video = await inspect(`(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({video: true, audio: true});
      const status = stream.getTracks().map(t => [t.kind, t.readyState]).sort();
      stream.getTracks().forEach(t => t.stop());
      return status;
    })()`);
    expect(video).toEqual([
      ["audio", "live"],
      ["video", "live"],
    ]);
    expect(await win.evaluate(() => window.electronAPI.getSitePermissions("default"))).toEqual(
      expect.arrayContaining([
        { origin: "https://store.test", permission: "video", allowed: true },
        { origin: "https://store.test", permission: "audio", allowed: true },
      ]),
    );
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
