import type { Dialog, BrowserWindow, WebContents, Session } from "electron";
import { randomUUID } from "node:crypto";
import { open, writeFile } from "node:fs/promises";
import { basename } from "node:path";

const filters = [{ name: "PDF 文档", extensions: ["pdf"] }];
const documents = new WeakMap<Session, Map<string, Buffer>>();

// 只有从系统对话框选择的文件才会得到临时 URL。协议处理器不解析磁盘路径。
function attach(contents: WebContents, data: Buffer) {
  const session = contents.session;
  let files = documents.get(session);
  if (!files) {
    const registry = new Map<string, Buffer>();
    documents.set(session, registry);
    files = registry;
    session.protocol.handle("acuminata-pdf", (request) => {
      const bytes = registry.get(request.url);
      if (!bytes) return new Response(null, { status: 404 });
      return new Response(new Uint8Array(bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Cache-Control": "no-store",
          "Content-Disposition": "inline",
          "X-Content-Type-Options": "nosniff",
        },
      });
    });
  }
  const url = "acuminata-pdf://" + randomUUID() + "/document.pdf";
  files.set(url, data);
  contents.once("destroyed", () => files.delete(url));
  return url;
}

export async function openPdf(
  host: BrowserWindow,
  dialog: Dialog,
  current: () => boolean,
  createTab,
  activateTab,
) {
  const picker = await dialog.showOpenDialog(host, {
    title: "打开 PDF",
    properties: ["openFile"],
    filters,
  });
  if (picker.canceled || !picker.filePaths[0] || !current()) return false;
  const path = picker.filePaths[0];
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 128 * 1024 * 1024)
      throw new Error("请选择 128 MB 以内的 PDF");
    const bytes = await file.readFile();
    if (!bytes.subarray(0, 1024).includes("%PDF-")) throw new Error("所选文件不是 PDF");
    if (!current()) return false;
    const tab = createTab();
    const url = attach(tab.contents, bytes);
    tab.pdf = { name: basename(path), url };
    activateTab(tab.id);
    await tab.contents.loadURL(url);
    return url;
  } finally {
    await file.close();
  }
}

export async function printPage(
  host: BrowserWindow,
  dialog: Dialog,
  wc: WebContents,
  save: boolean,
  current: () => boolean,
) {
  if (!wc.getURL() || !current()) throw new Error("请先打开网页");
  if (!save) {
    await new Promise<void>((resolve, reject) =>
      wc.print({ silent: false, printBackground: true }, (ok, reason) => {
        if (ok || /cancel/i.test(reason)) resolve();
        else reject(new Error("打印失败，请检查打印机设置"));
      }),
    );
    return;
  }
  const name = (wc.getTitle() || "网页").replace(/[<>:"/\\|?*]/g, "_").slice(0, 90);
  const picker = await dialog.showSaveDialog(host, {
    title: "保存网页为 PDF",
    defaultPath: name + ".pdf",
    filters,
  });
  if (picker.canceled || !picker.filePath || !current()) return;
  const bytes = await wc.printToPDF({
    printBackground: true,
    pageSize: "A4",
    preferCSSPageSize: true,
  });
  if (!current()) return;
  const path = picker.filePath;
  if (!/\.pdf$/i.test(path)) throw new Error("请选择以 .pdf 结尾的文件名");
  await writeFile(path, bytes);
}
