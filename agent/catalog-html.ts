import { parseHTML } from "linkedom/worker";
import { collectListEntries } from "./adapter.ts";

// Parse inert markup. No player, thumbnail, script or ad requests.
export function parseListHtml(html: string, list, url: string, nextUrl?: string) {
  const { document } = parseHTML(html);
  const current = new URL(url);
  const path = current.pathname.match(/^\/vodtype\/(\d+)(?:-(\d+))?\.html$/);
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
    const match = link.pathname.match(/^\/vodtype\/(\d+)(?:-(\d+))?\.html$/);
    if (!match || match[1] !== path?.[1]) continue;
    const count = a.querySelector(".count")?.textContent?.trim();
    if (count && /^\d{1,8}$/.test(count)) totalEntries = Number(count);
    last = Math.max(last, Number(match[2] || 1));
  }
  const totalPages = totalEntries ? Math.ceil(totalEntries / 40) : last > 1 ? last : 0;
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

// A quiet homepage may have no overlap with a library built from visits.
// Read only the HTML title, never follow a redirect or execute the player.
export async function verifyMirror(
  store,
  original,
  next,
  load,
  detail = async (url: string) => parseHTML(await fetchMarkup(url, () => {})).document.title,
) {
  const origin = new URL(next.list[0].url).origin;
  const known = "https://" + original.sites[0];
  const matched = new Set<string>();
  const valid = (path: string) => /^\/v5\/\d+-\d+-\d+\.html$/.test(path);
  let validList = false;
  let failures = 0;
  // Check the actual synchronized categories before the aggregate homepages.
  const leaves = next.list.filter((l) => !/^\/vodtype\/[1-4]\.html$/.test(new URL(l.url).pathname));
  const lists = new Set([...leaves.slice(0, 4), ...next.list.slice(0, 4)]);
  for (const list of lists) {
    try {
      const { entries } = await load(list, list.url, null, true);
      for (const entry of entries) {
        if (!entry.url || !entry.title || !URL.canParse(entry.url)) continue;
        const link = new URL(entry.url);
        if (
          link.origin !== origin ||
          !valid(link.pathname) ||
          !new RegExp(list.entryPath).test(link.pathname)
        )
          continue;
        validList = true;
        if (store.matchesCatalogTitle(known + link.pathname, entry.title))
          matched.add(link.pathname);
      }
    } catch {
      failures++;
    }
    if (matched.size >= 2) return matched;
  }
  if (!validList) throw new Error("新地址未返回可识别的作品列表，已保留原地址。请检查网络和域名。");
  for (const path of store.mirrorSamples(original.sites)) {
    if (!valid(path) || matched.has(path)) continue;
    try {
      const title = (await detail(origin + path)).trim();
      if (title && store.matchesCatalogTitle(known + path, title)) matched.add(path);
      if (matched.size >= 2) return matched;
    } catch {
      failures++;
    }
  }
  throw new Error(
    "新站仅核对成功 " +
      matched.size +
      " 部作品，需至少 2 部。" +
      (failures ? "部分页面请求失败，请检查网络后重试。" : "请检查域名或本地作品数量。") +
      "已保留原地址。",
  );
}
