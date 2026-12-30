import { randomUUID } from "node:crypto";
import { dialog, safeStorage, type BrowserWindow, type WebContents } from "electron";
import type { RecordStore } from "../../database/record-store.ts";

type Entry = { id: string; origin: string; username: string; encrypted: string };

async function available() {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) return false;
  return (
    process.platform !== "linux" ||
    !["unknown", "basic_text"].includes(safeStorage.getSelectedStorageBackend())
  );
}

export function createPasswords(
  store: RecordStore,
  profile: string,
  host: BrowserWindow,
  current: () => WebContents | undefined,
  changed: () => void,
) {
  const read = () => store.readBrowserData<Entry[]>(profile, "logins", []);
  function write(entries: Entry[]) {
    store.writeBrowserData(profile, "logins", entries);
    changed();
  }
  return {
    async list() {
      return {
        available: await available(),
        entries: read().map(({ id, origin, username }) => ({ id, origin, username })),
      };
    },
    async save(address: string, username: string, password: string) {
      const url = new URL(address);
      if (url.protocol !== "https:" || url.username || url.password)
        throw new Error("仅支持 HTTPS 站点");
      if (!(await available())) throw new Error("系统安全存储不可用");
      const origin = url.origin;
      const id = randomUUID();
      const bytes = await safeStorage.encryptStringAsync(
        JSON.stringify({ id, profile, origin, username, password }),
      );
      const entries = read().filter((item) => item.origin !== origin || item.username !== username);
      write([{ id, origin, username, encrypted: bytes.toString("base64") }, ...entries]);
    },
    remove(id: string) {
      write(read().filter((item) => item.id !== id));
    },
    async fill(id: string, tabId: number) {
      const entry = read().find((item) => item.id === id);
      const tab = current();
      if (!entry || !tab || tab.isDestroyed() || tab.id !== tabId)
        throw new Error("请重新选择登录页面");
      const frame = tab.mainFrame;
      const url = tab.getURL();
      const matches = () =>
        current() === tab &&
        !tab.isDestroyed() &&
        frame === tab.mainFrame &&
        !tab.isLoadingMainFrame() &&
        tab.getURL() === url &&
        url.startsWith("https://") &&
        new URL(url).origin === entry.origin;
      if (!matches() || !(await available())) throw new Error("请打开对应的 HTTPS 登录页面");
      const choice = await dialog.showMessageBox(host, {
        type: "question",
        message: `将账号填入 ${entry.origin}？`,
        detail: `账号为 ${entry.username}。网页可以读取填入的内容，请核对网址。`,
        buttons: ["取消", "填入"],
        defaultId: 0,
        cancelId: 0,
      });
      if (choice.response !== 1) return false;
      const { result } = await safeStorage.decryptStringAsync(
        Buffer.from(entry.encrypted, "base64"),
      );
      const saved = JSON.parse(result);
      if (
        !matches() ||
        !read().some((item) => item.id === id) ||
        saved.profile !== profile ||
        saved.id !== id ||
        saved.origin !== entry.origin ||
        saved.username !== entry.username
      )
        throw new Error("页面或账号已变化，请重试");
      // 仅交给选定的顶层隔离预加载。桌面界面和 Agent 没有读取密码的接口。
      return new Promise<boolean>((resolve, reject) => {
        const reply = "site:filled:" + randomUUID();
        const ipc = tab.ipc;
        const timer = setTimeout(() => done(false), 3000);
        function done(ok: boolean) {
          clearTimeout(timer);
          ipc.removeAllListeners(reply);
          if (ok) resolve(true);
          else reject(new Error("未找到可安全填入的登录表单"));
        }
        ipc.once(reply, (event, ok) => done(event.senderFrame === frame && ok === true));
        frame.send("site:fill", {
          url,
          origin: entry.origin,
          username: saved.username,
          password: saved.password,
          reply,
        });
      });
    },
  };
}
