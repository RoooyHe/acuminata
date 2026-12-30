"use strict";

/**
 * 媒体代理：站点页里的媒体资源经这里改写（docs/adr/0012）。
 *
 * 站点页自己带着一套花哨播放器，它拉的媒体资源里有插播广告。
 * 代理把媒体请求接过来，改写完再交回去：
 *
 * 1. 清单整份取回。Chromium 拉清单时会带 `Range`（实测 `bytes=0-`），
 *    转发上游时把 `Range` 剥掉，拿到的是整份清单——半份清单改写不了。
 * 2. 清单改写：去掉流内广告，地址改成绝对地址（src/main/media/manifest.ts）。
 * 3. 分片透传：`Range` 原样转发，上游的 `206` 与 `Content-Range` 原样回去。
 *
 * 拦截方式是 `webRequest.onBeforeRequest` 把媒体请求重定向到应用自己的 scheme
 * （`acuminata://`）：站点页的其余流量（页面、脚本、图片、XHR）根本不经过我们，
 * 重定向、Cookie、POST 这些行为一点不变——站点页是站点页，代理只管媒体。
 *
 * 上游取回走 Node 的 https，不走 Chromium 的网络栈：`net.fetch` 会再次进入
 * `webRequest`，于是「掐死站点播放器」的规则会连自己的代理一起掐掉
 * （docs/adr/0013，实测 ERR_BLOCKED_BY_CLIENT）。走 Node 的网络栈就没有这个问题，
 * 但要自己带上站点页的 Referer 与该站点的 Cookie。
 */

import http from "http";
import https from "https";
import dns from "dns/promises";
import net from "net";
import { createRequire } from "module";
import { HttpProxyAgent } from "http-proxy-agent";
import { HttpsProxyAgent } from "https-proxy-agent";

// electron 只在登记 scheme 时用：模块本身在 node 里也能引（纯函数那一半不依赖它）。
const require = createRequire(import.meta.url);
import { rewriteManifest } from "./manifest.ts";

/** 应用自己的 scheme：媒体请求被重定向到这里，与站点页的请求在 URL 空间上分得开。 */
const SCHEME = "acuminata";

/**
 * 代理地址里的作用域（host）：
 * - `site`：站点页自己的播放器发起的（经 webRequest 重定向进来）
 * - `app`：Acuminata 自己的播放器发起的
 *
 * 两者在 URL 空间上分得开，于是「掐死站点播放器」的规则只碰 site 一侧，
 * 不误伤我们自己的播放（ADR-0012）。
 */
const SCOPE_SITE = "site";
const SCOPE_APP = "app";

/** 清单的 MIME（RFC 8216）。 */
const MANIFEST_TYPES = [
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
  "audio/mpegurl",
  "audio/x-mpegurl",
];

/** 媒体地址的形状：清单按后缀，分片也按后缀。 */
const MANIFEST_PATH = /\.(m3u8|m3u)$/i;
const SEGMENT_PATH = /\.(ts|m4s|m4v|mp4|m4a|aac|key|webm)$/i;

let schemeRegistered = false;

/**
 * 登记代理的 scheme。必须在 app ready 之前调用（Chromium 只认提前登记的 scheme）。
 * 登记两次没意义，第二次直接跳过。
 *
 * 标志放在 globalThis 上，不放模块作用域里：打包后**同一个进程里会有两份**
 * （构建产物里的那份 + 测试直接 require 的那份），模块标志看不见对方。
 */
function registerMediaScheme() {
  if (schemeRegistered) return;
  // electron 只在这里用：模块本身在 node 里也能引（纯函数那一半不依赖它）。
  const { app, protocol } = require("electron");
  if (globalThis.__acuminataMediaSchemeRegistered) {
    schemeRegistered = true;
    return;
  }
  if (app.isReady()) {
    throw new Error("媒体代理的 scheme 登记晚了：registerMediaScheme() 必须在 app ready 之前调用");
  }
  schemeRegistered = true;
  globalThis.__acuminataMediaSchemeRegistered = true;
  protocol.registerSchemesAsPrivileged([
    { scheme: "acuminata-pdf", privileges: { standard: true, secure: true } },
    {
      scheme: SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        bypassCSP: true,
      },
    },
  ]);
}

/**
 * 这个地址是媒体资源吗。
 * @param {string} pathname
 * @returns {"playlist"|"segment"|null}
 */
function mediaKind(pathname) {
  if (MANIFEST_PATH.test(pathname)) return "playlist";
  if (SEGMENT_PATH.test(pathname)) return "segment";
  return null;
}

/**
 * 代理地址：把上游地址装进路径里，代理收到请求就知道该回哪儿。
 * @param {string} upstream 上游的绝对地址
 * @param {"playlist"|"segment"|"file"} kind
 * @param {"site"|"app"} [scope] 谁发起的
 * @param {string} mediaKey 所属标签页的不透明媒体键
 * @returns {string}
 */
function proxyUrl(upstream, kind, scope = SCOPE_APP, mediaKey) {
  const encoded = Buffer.from(upstream, "utf8").toString("base64url");
  return `${SCHEME}://${scope}/media/${kind}/${mediaKey}/${encoded}`;
}

/**
 * 从代理地址里取回上游地址、作用域与标签页媒体键。
 *
 * 代理地址是 `acuminata://<scope>/media/<kind>/<mediaKey>/<上游地址的 base64url>`：
 * scope 是 host（scheme 是 standard 的，host 有意义），其余字段在路径里。
 *
 * @param {URL} url
 * @returns {{scope: string, kind: string, mediaKey: string, upstream: string}|null}
 */
function parseProxyUrl(url) {
  const m = url.pathname.match(/^\/media\/(playlist|segment|file)\/([^/]+)\/([^/]+)$/);
  if (!m) return null;
  return {
    scope: url.hostname || SCOPE_APP,
    kind: m[1],
    mediaKey: m[2],
    upstream: Buffer.from(m[3], "base64url").toString("utf8"),
  };
}

/** Node 的 BlockList 会让 IPv4 规则同时覆盖 IPv4-mapped IPv6。 */
const BLOCKED_ADDRESSES = new net.BlockList();
for (const [network, prefix, family] of [
  // [网段, 前缀长度, 族]
  ["0.0.0.0", 8, "ipv4"],
  ["10.0.0.0", 8, "ipv4"],
  ["100.64.0.0", 10, "ipv4"],
  ["127.0.0.0", 8, "ipv4"],
  ["169.254.0.0", 16, "ipv4"],
  ["172.16.0.0", 12, "ipv4"],
  ["192.0.0.0", 24, "ipv4"],
  ["192.0.2.0", 24, "ipv4"],
  ["192.168.0.0", 16, "ipv4"],
  ["198.18.0.0", 15, "ipv4"],
  ["198.51.100.0", 24, "ipv4"],
  ["203.0.113.0", 24, "ipv4"],
  ["224.0.0.0", 4, "ipv4"],
  ["240.0.0.0", 4, "ipv4"],
  ["64:ff9b::", 96, "ipv6"],
  ["64:ff9b:1::", 48, "ipv6"],
  ["::", 128, "ipv6"],
  ["::1", 128, "ipv6"],
  ["fc00::", 7, "ipv6"],
  ["fe80::", 10, "ipv6"],
  ["ff00::", 8, "ipv6"],
] as [string, number, "ipv4" | "ipv6"][]) {
  BLOCKED_ADDRESSES.addSubnet(network, prefix, family);
}

function isBlockedAddress(address, family) {
  return BLOCKED_ADDRESSES.check(address, family === 6 ? "ipv6" : "ipv4");
}

async function resolveUpstream(url) {
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`Unsupported media proxy protocol: ${url.protocol}`);
  }
  const hostname = url.hostname.startsWith("[") ? url.hostname.slice(1, -1) : url.hostname;
  const addresses = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!addresses.length) throw new Error(`No address for media proxy host: ${hostname}`);
  return addresses;
}

async function isPrivateReferer(urlStr) {
  try {
    const addresses = await resolveUpstream(new URL(urlStr));
    return addresses.every(({ address, family }) => isBlockedAddress(address, family));
  } catch (e) {
    return false;
  }
}

function stripRedirectCredentials(headers) {
  for (const key of Object.keys(headers)) {
    if (["cookie", "referer", "origin"].includes(key.toLowerCase())) delete headers[key];
  }
}

/**
 * 一次上游取回最多试几回（每回换一个已校验过的地址）。
 *
 * CDN 的 TLS 握手与长连接偶尔会被掐（实测 `ECONNRESET: Client network socket
 * disconnected before secure TLS connection was established`），而 Chromium 自己
 * 的网络栈有重试、Node 这边一次失败就直接抛——原生播放器因此起不来，接管回滚。
 */
const UPSTREAM_ATTEMPTS = 4;
/** 两次尝试之间的间隔（毫秒），逐次拉长。 */
const UPSTREAM_RETRY_DELAY_MS = 250;
/** 上游多久没有任何数据就当它死了（毫秒）；这是空闲超时，不是整份下载的时限。 */
const UPSTREAM_IDLE_TIMEOUT_MS = 30000;
/** 长连接代理的缓存上限：按「协议 + 主机 + 钉住的地址」缓存，超出就拆掉最老的。 */
const KEEP_ALIVE_AGENTS_MAX = 16;

/** 值得重试的网络错误：连接层面的、还没有交付过任何字节的。 */
const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "EPIPE",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "ERR_SOCKET_CLOSED",
  "ERR_STREAM_PREMATURE_CLOSE",
]);

function isTransientUpstreamError(error: any) {
  if (!error) return false;
  if (TRANSIENT_CODES.has(error.code)) return true;
  const message = String(error.message || "");
  return /socket hang up|socket disconnected|premature close|ECONNRESET|EPIPE|ETIMEDOUT/i.test(
    message,
  );
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 长连接代理，按「协议 + 主机 + 钉住的地址」缓存。
 *
 * 一个播放要取成百上千个分片，每个分片都重新握手太贵，CDN 也更容易掐。
 * 地址是钉住的：缓存键里带着地址，连接只会复用给同一个已校验过的地址。
 */
const keepAliveAgents = new Map<string, any>();

function keepAliveAgent(url: URL, selected: { address: string; family: number }) {
  const key = `${url.protocol}//${url.host}@${selected.address}`;
  const cached = keepAliveAgents.get(key);
  if (cached) return cached;
  const options = {
    keepAlive: true,
    keepAliveMsecs: 10000,
    maxSockets: 8,
    maxFreeSockets: 4,
    lookup: (_hostname: string, opts: any, cb: any) => {
      if (opts && opts.all) cb(null, [selected]);
      else cb(null, selected.address, selected.family);
    },
  };
  const agent = url.protocol === "https:" ? new https.Agent(options) : new http.Agent(options);
  keepAliveAgents.set(key, agent);
  if (keepAliveAgents.size > KEEP_ALIVE_AGENTS_MAX) {
    const oldestKey = keepAliveAgents.keys().next().value as string;
    const oldest = keepAliveAgents.get(oldestKey);
    keepAliveAgents.delete(oldestKey);
    if (oldest && typeof oldest.destroy === "function") oldest.destroy();
  }
  return agent;
}

/** 拆掉所有长连接代理（进程要退时用）。 */
function destroyKeepAliveAgents() {
  for (const agent of keepAliveAgents.values()) {
    if (agent && typeof agent.destroy === "function") agent.destroy();
  }
  keepAliveAgents.clear();
}

/**
 * 发一次上游请求并把响应体整份收齐。
 *
 * 整份收齐才交出去：中途断掉时还没有任何字节交付给渲染进程，重试是安全的。
 * 响应体提前关闭（没到 `end`）按断连处理，不把半份数据当成功交出去。
 */
function requestUpstream(
  url: URL,
  method: string,
  requestHeaders: Record<string, any>,
  agent: any,
  selected: { address: string; family: number } | null,
) {
  const mod = url.protocol === "https:" ? https : http;
  const requestOptions: Record<string, any> = { method, headers: requestHeaders };
  if (agent) requestOptions.agent = agent;
  else if (selected) requestOptions.agent = keepAliveAgent(url, selected);
  return new Promise<{ status: number; headers: any; body: Buffer }>((resolve, reject) => {
    const req = mod.request(url, requestOptions, (res: any) => {
      const chunks: any[] = [];
      let ended = false;
      res.on("data", (chunk: any) => chunks.push(chunk));
      res.on("end", () => {
        ended = true;
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      });
      res.on("error", reject);
      res.on("close", () => {
        if (ended) return;
        const error: any = new Error("upstream closed before the response ended");
        error.code = "ECONNRESET";
        reject(error);
      });
    });
    req.setTimeout(UPSTREAM_IDLE_TIMEOUT_MS, () => {
      const error: any = new Error("upstream idle timeout");
      error.code = "ETIMEDOUT";
      req.destroy(error);
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * 上游取回。用 Node 的网络栈（见文件头的说明）。
 * 每一跳都重新校验并解析地址，请求固定使用这次校验选中的 DNS 结果；
 * 连接层面的失败（握手被掐、连接被关）换下一个已校验过的地址重试。
 * @param {string} urlStr
 * @param {{method?: string, headers?: Object, getHeaders?: (url: string) => Promise<Object>, range?: string, allowPrivate?: boolean, agent?: Object}} [opts]
 * @returns {Promise<{status: number, headers: Object, body: Buffer, finalUrl: string}>}
 */
async function fetchUpstream(
  urlStr: string,
  opts: {
    method?: string;
    headers?: Record<string, any>;
    getHeaders?: (url: string) => Promise<Record<string, any>>;
    range?: string;
    allowPrivate?: boolean;
    agent?: any;
  } = {},
) {
  const { method = "GET", headers = {}, getHeaders, range, allowPrivate = false, agent } = opts;
  const staticHeaders = { ...headers };
  let url = new URL(urlStr);

  while (true) {
    const addresses = await resolveUpstream(url);
    if (
      !allowPrivate &&
      addresses.some(({ address, family }) => isBlockedAddress(address, family))
    ) {
      throw new Error(`Blocked private media proxy target: ${url.hostname}`);
    }
    // 走 Clash 内核时地址由内核解析，本机不再钉 DNS——私网拦截已经在上面判过了。
    const candidates: Array<{ address: string; family: number } | null> = agent
      ? [null]
      : addresses;
    let response: { status: number; headers: any; body: Buffer } | null = null;
    let lastError: any = null;
    for (let attempt = 0; attempt < UPSTREAM_ATTEMPTS; attempt += 1) {
      const selected = candidates[attempt % candidates.length];
      try {
        const requestHeaders = getHeaders ? await getHeaders(url.href) : { ...staticHeaders };
        if (range) requestHeaders.range = range;
        response = await requestUpstream(url, method, requestHeaders, agent, selected);
        // 上游自己出毛病（5xx）也重试：还没交付过任何字节，重取一份是安全的。
        if (response.status >= 500 && attempt + 1 < UPSTREAM_ATTEMPTS) {
          const error: any = new Error(`upstream responded ${response.status}`);
          error.code = "ETIMEDOUT";
          lastError = error;
          response = null;
          await wait(UPSTREAM_RETRY_DELAY_MS * (attempt + 1));
          continue;
        }
        break;
      } catch (error) {
        lastError = error;
        if (!isTransientUpstreamError(error) || attempt + 1 >= UPSTREAM_ATTEMPTS) throw error;
        await wait(UPSTREAM_RETRY_DELAY_MS * (attempt + 1));
      }
    }
    if (!response) throw lastError || new Error("media proxy upstream failed");

    const redirect = [301, 302, 303, 307, 308].includes(response.status);
    if (redirect && response.headers.location) {
      const nextUrl = new URL(response.headers.location, url);
      if (!getHeaders && nextUrl.origin !== url.origin) {
        stripRedirectCredentials(staticHeaders);
      }
      url = nextUrl;
      continue;
    }

    return {
      status: response.status,
      headers: response.headers,
      body: response.body,
      finalUrl: url.href,
    };
  }
}
/**
 * 上游这份是不是清单。
 * @param {Object} headers 上游响应头
 * @returns {boolean}
 */
function isManifestResponse(headers) {
  const type = String(headers["content-type"] || "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  return MANIFEST_TYPES.includes(type);
}

/**
 * 发给渲染进程的响应头：上游的头 + 跨源播放要有的 CORS 头。
 * @param {Object} headers
 * @param {string} origin 渲染进程的来源（站点页的来源）
 * @returns {Object}
 */
function responseHeaders(headers, origin) {
  const out = {};
  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();
    // 会话的网络栈解了 gzip，这里不能再声明编码。
    if (lower === "content-encoding" || lower === "content-length") continue;
    if (lower === "access-control-allow-origin") continue;
    if (lower === "access-control-allow-credentials") continue;
    out[key] = value;
  }
  // 有来源就照抄来源（带凭据的请求只认具体来源，不认 `*`）；没有来源就用 `*`。
  out["Access-Control-Allow-Origin"] = origin || "*";
  if (origin) out["Access-Control-Allow-Credentials"] = "true";
  out["Access-Control-Expose-Headers"] = "Content-Length,Content-Range,Accept-Ranges";
  return out;
}

/**
 * 建一个媒体代理，挂到站点页所在的会话上。
 *
 * @param {{session: Object, getMediaKey: (webContentsId: number) => string|null, getReferer: (mediaKey: string) => string|null, getProxyUrl?: () => string|null, onPlaylist?: (upstreamUrl: string) => void}} opts
 *   session：站点页所在的会话
 *   getMediaKey：按发起请求的 WebContents 找到所属标签页。null 表示普通网页媒体原样放行。
 *   getReferer：按媒体键找到该标签页当前的地址；未知或已关闭时返回 null
 *   getProxyUrl：Clash 内核的 mixed 端口；没起内核就返回 null（直连）
 *   onPlaylist：开始放一份清单（也就是开始播放）时调一次
 * @returns {{handle: Function, proxyUrl: Function, redirectMedia: Function}}
 */
function createMediaProxy({ session, getMediaKey, getReferer, getProxyUrl, onPlaylist }) {
  const agents = new Map();
  /** 内核开着就经它取回，否则直连。 */
  function agentFor(url) {
    const proxy = getProxyUrl ? getProxyUrl() : null;
    if (!proxy) return undefined;
    const key = url.protocol + proxy;
    if (!agents.has(key)) {
      agents.set(
        key,
        url.protocol === "https:" ? new HttpsProxyAgent(proxy) : new HttpProxyAgent(proxy),
      );
    }
    return agents.get(key);
  }
  /**
   * 发给上游的头：站点页的 Referer 与该站点的 Cookie。
   * @param {string} upstreamUrl
   * @returns {Promise<Object>}
   */
  async function upstreamHeaders(upstreamUrl, pageUrl) {
    const headers: Record<string, any> = {
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Acuminata",
      "accept-encoding": "identity",
    };
    const ref = pageUrl;
    if (ref) headers.referer = ref;
    try {
      const cookies = await session.cookies.get({ url: upstreamUrl });
      if (cookies.length) {
        headers.cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
      }
    } catch (e) {
      /* 取不到 Cookie 就不要了 */
    }
    return headers;
  }

  function rewritePlaylistResponse(res, requestOrigin, scope, mediaKey) {
    const rewritten = rewriteManifest(res.body.toString("utf8"), {
      baseUrl: res.finalUrl,
      proxyUrl: (absoluteUrl, kind) => proxyUrl(absoluteUrl, kind, scope, mediaKey),
    });
    return new Response(rewritten, {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.apple.mpegurl",
        ...responseHeaders({}, requestOrigin),
      },
    });
  }

  /**
   * 取一份清单并改写。改写出来的地址带上同一个作用域：
   * 站点页的清单指向 site 一侧，我们自己的清单指向 app 一侧。
   * @param {string} upstreamUrl
   * @param {string} requestOrigin
   * @param {string} scope
   * @returns {Promise<Response>}
   */
  async function servePlaylist(upstreamUrl, requestOrigin, scope, pageUrl, mediaKey) {
    // 清单整份取：上游不接受 Range 时（206）改写不了，这里只发不带 Range 的请求。
    if (onPlaylist) onPlaylist(upstreamUrl);
    const res = await fetchUpstream(upstreamUrl, {
      getHeaders: (url) => upstreamHeaders(url, pageUrl),
      allowPrivate: await isPrivateReferer(pageUrl),
      agent: agentFor(new URL(upstreamUrl)),
    });
    return rewritePlaylistResponse(res, requestOrigin, scope, mediaKey);
  }

  /**
   * 透传一个媒体文件：Range 照发，上游的 206 与 Content-Range 照回。
   * @param {string} upstreamUrl
   * @param {string} range 渲染进程给的 Range
   * @param {string} requestOrigin
   * @param {boolean} [allowManifestFallback] 上游说是清单时按清单改写
   * @returns {Promise<Response>}
   */
  async function serveMedia(
    upstreamUrl,
    range,
    requestOrigin,
    allowManifestFallback,
    scope,
    pageUrl,
    mediaKey,
  ) {
    const res = await fetchUpstream(upstreamUrl, {
      getHeaders: (url) => upstreamHeaders(url, pageUrl),
      range,
      allowPrivate: await isPrivateReferer(pageUrl),
      agent: agentFor(new URL(upstreamUrl)),
    });
    if (allowManifestFallback && isManifestResponse(res.headers)) {
      // 上游说是清单（地址后缀不像），照样按清单改写。
      return rewritePlaylistResponse(res, requestOrigin, scope, mediaKey);
    }
    return new Response(res.body as any, {
      status: res.status,
      headers: responseHeaders(res.headers, requestOrigin),
    });
  }

  async function fetchMedia(url, pageUrl) {
    return fetchUpstream(url, {
      getHeaders: (upstreamUrl) => upstreamHeaders(upstreamUrl, pageUrl),
      allowPrivate: await isPrivateReferer(pageUrl),
      agent: agentFor(new URL(url)),
    });
  }

  /**
   * scheme 的处理器：媒体请求到这里，按地址里的 kind 决定改写还是透传。
   * @param {Request} request
   * @returns {Promise<Response>}
   */
  async function handle(request) {
    const url = new URL(request.url);
    const requestOrigin = request.headers.get("origin") || "";
    const parsed = parseProxyUrl(url);
    if (!parsed) return new Response("not found", { status: 404 });
    const pageUrl = getReferer(parsed.mediaKey);
    if (pageUrl === null || pageUrl === undefined) {
      return new Response("media context revoked", { status: 410 });
    }
    if (request.method === "OPTIONS") {
      // 跨源播放要过的预检：放行方法与头，别的交给真正的请求。
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": requestOrigin || "*",
          "Access-Control-Allow-Methods": "GET,HEAD,OPTIONS",
          "Access-Control-Allow-Headers": "Range,Content-Type",
          "Access-Control-Max-Age": "86400",
          ...(requestOrigin ? { "Access-Control-Allow-Credentials": "true" } : {}),
        },
      });
    }
    if (parsed.kind === "playlist") {
      return servePlaylist(parsed.upstream, requestOrigin, parsed.scope, pageUrl, parsed.mediaKey);
    }
    // 分片（可能地址后缀不像的清单）与文件（密钥、初始化段）都按字节透传。
    return serveMedia(
      parsed.upstream,
      request.headers.get("range"),
      requestOrigin,
      parsed.kind === "segment",
      parsed.scope,
      pageUrl,
      parsed.mediaKey,
    );
  }

  /**
   * 把站点的媒体请求重定向到代理。站点的其余请求原样放行。
   * @param {Object} details webRequest 的请求详情
   * @param {Function} cb
   */
  function redirectMedia(details, cb) {
    let url;
    try {
      url = new URL(details.url);
    } catch (e) {
      cb({});
      return;
    }
    const kind = mediaKind(url.pathname);
    if (!kind) {
      cb({});
      return;
    }
    const mediaKey = getMediaKey(details.webContentsId);
    if (mediaKey === null) {
      cb({});
      return;
    }
    if (!mediaKey) {
      cb({ cancel: true });
      return;
    }
    cb({ redirectURL: proxyUrl(url.href, kind, SCOPE_SITE, mediaKey) });
  }

  session.webRequest.onBeforeRequest({ urls: ["*://*/*"] }, redirectMedia);
  session.protocol.handle(SCHEME, handle);

  return { handle, proxyUrl, redirectMedia, fetchMedia };
}

export {
  createMediaProxy,
  registerMediaScheme,
  proxyUrl,
  parseProxyUrl,
  mediaKind,
  fetchUpstream,
  destroyKeepAliveAgents,
  isManifestResponse,
  SCHEME,
  SCOPE_SITE,
  SCOPE_APP,
};
