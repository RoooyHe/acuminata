import { parseHTML } from "linkedom/worker";

type Bookmark = { url: string; title: string; folder: string };
export function webUrl(raw: string) {
  if (!URL.canParse(raw) || raw.length > 8192) return "";
  const url = new URL(raw);
  return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href : "";
}

// linkedom 保留属性名的大小写，Chromium 和 Firefox 通常导出大写 HREF。
function attribute(element: Element, name: string) {
  return Array.from(element.attributes).find((attr) => attr.name.toLowerCase() === name)?.value;
}

// 解析 Netscape 书签文件，不创建网页或请求图标。书签栏对应空路径。
export function parseBookmarks(html: string) {
  const { document } = parseHTML(html);
  const entries: Bookmark[] = [];
  let skipped = 0;
  for (const link of document.querySelectorAll("a")) {
    const url = webUrl(attribute(link, "href") || "");
    if (!url) {
      skipped++;
      continue;
    }
    const parts: string[] = [];
    for (let list = link.closest("dl"); list; list = list.parentElement?.closest("dl") ?? null) {
      const header = list.previousElementSibling;
      if (
        header?.localName !== "h3" ||
        attribute(header, "personal_toolbar_folder")?.toLowerCase() === "true"
      )
        continue;
      const name = header.textContent?.trim();
      if (name) parts.unshift(name.replaceAll("/", "／"));
      if (parts.length > 32) throw new Error("书签文件夹层级过深");
    }
    const folder = parts.join("/");
    if (folder.length > 512) {
      skipped++;
      continue;
    }
    entries.push({ url, title: (link.textContent || "").trim().slice(0, 1024), folder });
    if (entries.length > 20000) throw new Error("单次导入最多支持 20,000 条书签");
  }
  return { entries, skipped };
}

function escape(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

export function exportBookmarks(rows: Bookmark[]) {
  const lines = [
    "<!DOCTYPE NETSCAPE-Bookmark-file-1>",
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    "<TITLE>Acuminata</TITLE>",
    "<H1>Acuminata</H1>",
    "<DL><p>",
    '<DT><H3 PERSONAL_TOOLBAR_FOLDER="true">书签栏</H3>',
    "<DL><p>",
  ];
  const folders = new Map<string, Bookmark[]>([["", []]]);
  for (const row of rows) {
    if (!webUrl(row.url)) continue;
    if (!folders.has(row.folder)) folders.set(row.folder, []);
    folders.get(row.folder)!.push(row);
  }
  let path: string[] = [];
  for (const folder of [...folders.keys()].sort()) {
    const parts = folder.split("/").filter(Boolean);
    let keep = 0;
    while (keep < path.length && path[keep] === parts[keep]) keep++;
    for (let i = keep; i < path.length; i++) lines.push("</DL><p>");
    for (const name of parts.slice(keep)) lines.push(`<DT><H3>${escape(name)}</H3>`, "<DL><p>");
    path = parts;
    for (const { url, title } of folders.get(folder)!)
      lines.push(`<DT><A HREF="${escape(url)}">${escape(title || url)}</A>`);
  }
  for (let i = 0; i < path.length + 2; i++) lines.push("</DL><p>");
  return lines.join("\n");
}
