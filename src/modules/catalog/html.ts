import { listPathPattern, pageSize } from "./hsck.ts";
import { parseHTML } from "linkedom/worker";
import { collectListEntries } from "../adapters/parser.ts";

// Parse inert markup. No player, thumbnail, script or ad requests.
export function parseListHtml(html: string, list, url: string, nextUrl?: string) {
  const { document } = parseHTML(html);
  const current = new URL(url);
  const path = current.pathname.match(listPathPattern);
  const page = Number(path?.[2] || 1);
  let totalEntries = 0,
    last = 0,
    hasNext = false;
  for (const a of document.querySelectorAll("a[href]")) {
    const href = a.getAttribute("href");
    if (!href || !URL.canParse(href, url)) continue;
    const link = new URL(href, url);
    if (link.origin !== current.origin) continue;
    if (link.href === nextUrl) hasNext = true;
    const match = link.pathname.match(listPathPattern);
    if (!match || match[1] !== path?.[1]) continue;
    const count = a.querySelector(".count")?.textContent?.trim();
    if (count && /^\d{1,8}$/.test(count)) totalEntries = Number(count);
    last = Math.max(last, Number(match[2] || 1));
  }
  const totalPages = totalEntries ? Math.ceil(totalEntries / pageSize) : last > 1 ? last : 0;
  if (nextUrl && !hasNext && Math.max(last, totalPages) > page)
    throw new Error("分页不完整，未找到下一页");
  return { entries: collectListEntries(list, document, url), hasNext, totalEntries, totalPages };
}

export async function fetchStaticList(
  list,
  url: string,
  nextUrl: string,
  redirect: (host: string) => void,
) {
  return parseListHtml(await fetchMarkup(url, redirect), list, url, nextUrl);
}

async function fetchMarkup(url: string, redirect: (host: string) => void) {
  const response = await fetch(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
    headers: { Accept: "text/html" },
  }).catch((error) => {
    const code = error.cause?.code;
    const reason =
      error.name === "TimeoutError"
        ? "请求超时"
        : code === "ECONNRESET"
          ? "连接被重置"
          : code === "ENOTFOUND"
            ? "域名解析失败"
            : "网络连接失败";
    throw new Error(new URL(url).hostname + " · " + reason + (code ? " (" + code + ")" : ""));
  });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
    await response.body?.cancel();
    const dest = response.headers.get("location");
    if (response.status >= 300 && response.status < 400 && dest) {
      const target = new URL(dest, url);
      if (target.protocol === "https:" && !target.port && target.hostname !== new URL(url).hostname)
        redirect(target.hostname);
      throw new Error("列表页跳转至 " + target.origin + "，请检查站点地址");
    }
    throw new Error("无法读取列表页 HTTP " + response.status);
  }
  const reader = response.body?.getReader();
  if (!reader) throw new Error("列表页为空");
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4 * 1024 * 1024) {
      await reader.cancel();
      throw new Error("列表页超过 4 MB");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchTitle(url: string) {
  return parseHTML(await fetchMarkup(url, () => {})).document.title;
}
