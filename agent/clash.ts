"use strict";

/**
 * Clash 内核（mihomo / clash-meta）的一层薄壳：加载机场配置、起停内核、测速、切节点。
 *
 * 不自带内核二进制：找本机已经装着的 mihomo / clash（Clash Verge 自带一份），
 * 找不到就在设置里填可执行文件路径。内核起来之后一律走它的 RESTful API
 * （/proxies、/proxies/{name}/delay），这里不实现任何代理逻辑。
 *
 * 模式固定 global：全部流量走内核自带的 GLOBAL 选择器，于是「切节点」就是
 * PUT /proxies/GLOBAL。机场配置里的规则与分组因此不生效——这个功能只要
 * 「哪个节点快用哪个」。
 */

import { spawn, type ChildProcess } from "child_process";
import { randomUUID } from "crypto";
import fs from "fs";
import net from "net";
import path from "path";
import { load as loadYaml, dump as dumpYaml } from "js-yaml";

/** 测速地址：机场节点基本都是海外出口，用 Google 的 204 最接近真实用途。 */
const TEST_URL = "http://www.gstatic.com/generate_204";
const DELAY_TIMEOUT_MS = 5000;
/** 同时测几个节点：一次全打出去会把带宽和内核占满。 */
const CONCURRENCY = 10;
/** 内核自带的出口，不是机场节点，不参与测速也不给用户选。 */
const BUILTIN_TYPES = new Set(["Direct", "Reject", "Compatible", "Pass", "PassRule"]);
/** 由我们说了算的键：机场配置里同名的全部丢掉（YAML 不允许重复键，内核会直接报错）。 */
const OWNED_KEYS = [
  "mode",
  "mixed-port",
  "port",
  "socks-port",
  "redir-port",
  "tproxy-port",
  "external-controller",
  "external-controller-tls",
  "secret",
  "bind-address",
  "allow-lan",
  "tun",
  "listeners",
  "log-level",
];

export interface ClashNode {
  name: string;
  type: string;
  /** 最近一次测速的毫秒数；没测过或测不通是 null。 */
  delay: number | null;
}

export interface ClashStatus {
  running: boolean;
  /** 设置里填的内核路径；没填就是本机找到的那份。 */
  corePath: string | null;
  /** 内核的 mixed 端口，站点页与媒体取回都走它。 */
  proxyUrl: string | null;
  sourceUrl: string | null;
  current: string | null;
  nodes: ClashNode[];
  error: string | null;
}

export interface DelayResult {
  name: string;
  delay: number | null;
}

/**
 * 把机场配置改成我们跑内核要的那份：global 模式、只听本机、我们自己挑端口。
 * @param source 机场给的原始 YAML
 */
function buildConfig(
  source: string,
  opts: { mixedPort: number; controllerPort: number; secret: string },
): string {
  const parsed = loadYaml(source);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("这不是一份 Clash 配置（YAML 解析不出内容）。订阅返回的若是 base64 节点链接，先在机场后台换成 Clash 订阅。");
  }
  const config = parsed as Record<string, unknown>;
  const hasNodes =
    (Array.isArray(config.proxies) && config.proxies.length > 0) || !!config["proxy-providers"];
  if (!hasNodes) {
    throw new Error("配置里没有节点（既没有 proxies 也没有 proxy-providers）。");
  }
  for (const key of OWNED_KEYS) delete config[key];
  Object.assign(config, {
    mode: "global",
    "mixed-port": opts.mixedPort,
    "external-controller": `127.0.0.1:${opts.controllerPort}`,
    secret: opts.secret,
    "allow-lan": false,
    "log-level": "info",
  });
  return dumpYaml(config);
}

/** 延迟最低的那个节点；全都不通就没有。 */
function fastestNode(results: DelayResult[]): string | null {
  let best: DelayResult | null = null;
  for (const r of results) {
    if (r.delay !== null && (!best || r.delay < (best.delay as number))) best = r;
  }
  return best ? best.name : null;
}

function isSubscription(source: string): boolean {
  return /^https?:\/\//i.test(source.trim());
}

async function fetchSubscription(url: string): Promise<string> {
  // 机场按 UA 决定返回什么格式：报一个 Clash 客户端的 UA 才会给 YAML。
  const res = await fetch(url, { headers: { "user-agent": "clash.meta/v1.19.33" } });
  if (!res.ok) throw new Error(`订阅地址返回 ${res.status}`);
  return res.text();
}

/** 找一个空闲端口：先占一下再放掉。 */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function mapPool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        out[index] = await fn(items[index]);
      }
    }),
  );
  return out;
}

/** 本机装着的内核：设置里填的 → 常见安装位置 → PATH。 */
function findCore(explicit?: string): string | null {
  if (explicit && fs.existsSync(explicit)) return explicit;
  const names =
    process.platform === "win32"
      ? ["verge-mihomo.exe", "mihomo.exe", "clash-meta.exe", "clash.exe"]
      : ["mihomo", "clash-meta", "clash"];
  const dirs =
    process.platform === "win32"
      ? [
          path.join(process.env.LOCALAPPDATA || "", "Programs", "Clash Verge"),
          path.join(process.env.PROGRAMFILES || "", "Clash Verge"),
          path.join(process.env.LOCALAPPDATA || "", "Programs", "Clash for Windows"),
        ]
      : ["/usr/local/bin", "/opt/homebrew/bin", "/usr/bin"];
  dirs.push(...(process.env.PATH || "").split(path.delimiter));
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * @param dir 内核的工作目录：原始配置、我们改出来的配置、端口与密钥都在这里
 */
function createClash({ dir }: { dir: string }) {
  const sourceFile = path.join(dir, "source.yaml");
  const configFile = path.join(dir, "config.yaml");
  const stateFile = path.join(dir, "state.json");

  const readState = (): { sourceUrl?: string; corePath?: string } => {
    try {
      return JSON.parse(fs.readFileSync(stateFile, "utf8"));
    } catch (e) {
      return {};
    }
  };
  const state = readState();
  const saveState = () => fs.writeFileSync(stateFile, JSON.stringify(state), "utf8");

  let proc: ChildProcess | null = null;
  let controller = "";
  let secret = "";
  let proxyUrl: string | null = null;
  let error: string | null = null;
  let delays: Record<string, number | null> = {};

  async function api(pathname: string, init: RequestInit = {}): Promise<any> {
    const res = await fetch(`http://${controller}${pathname}`, {
      ...init,
      headers: {
        authorization: `Bearer ${secret}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(`${pathname} → ${res.status} ${body.slice(0, 200)}`);
    }
    return res.status === 204 ? null : res.json();
  }

  async function listNodes(): Promise<{ current: string | null; nodes: ClashNode[] }> {
    const { proxies } = await api("/proxies");
    const group = proxies.GLOBAL;
    const names: string[] = group && Array.isArray(group.all) ? group.all : Object.keys(proxies);
    const nodes = names
      .filter((name) => proxies[name] && !BUILTIN_TYPES.has(proxies[name].type))
      .map((name) => ({
        name,
        type: proxies[name].type as string,
        delay: name in delays ? delays[name] : null,
      }));
    return { current: group ? group.now || null : null, nodes };
  }

  /** 等内核的 API 起来（进程秒退就是配置或内核本身的问题）。 */
  async function waitForApi(child: ChildProcess, tail: () => string): Promise<void> {
    for (let i = 0; i < 60; i++) {
      if (child.exitCode !== null || child.killed) throw new Error(tail() || "内核进程已退出");
      try {
        await api("/version");
        return;
      } catch (e) {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
    throw new Error(tail() || "内核的 API 15 秒内没有起来");
  }

  async function start(): Promise<void> {
    if (proc) return;
    const core = findCore(state.corePath);
    if (!core) {
      throw new Error("找不到 Clash 内核（mihomo / clash）。请在设置里填内核可执行文件的路径。");
    }
    if (!fs.existsSync(sourceFile)) throw new Error("还没有加载机场配置");
    fs.mkdirSync(dir, { recursive: true });

    const mixedPort = await freePort();
    const controllerPort = await freePort();
    secret = randomUUID();
    controller = `127.0.0.1:${controllerPort}`;
    fs.writeFileSync(
      configFile,
      buildConfig(fs.readFileSync(sourceFile, "utf8"), { mixedPort, controllerPort, secret }),
      "utf8",
    );

    const child = spawn(core, ["-d", dir, "-f", configFile], { stdio: ["ignore", "ignore", "pipe"] });
    let tail = "";
    child.stderr?.on("data", (chunk) => {
      tail = (tail + chunk).slice(-800);
    });
    child.on("exit", () => {
      if (proc === child) {
        proc = null;
        proxyUrl = null;
        controller = "";
      }
    });
    proc = child;
    try {
      await waitForApi(child, () => tail.trim());
      proxyUrl = `http://127.0.0.1:${mixedPort}`;
      error = null;
    } catch (e) {
      stop();
      throw new Error(`内核没能启动：${(e as Error).message}`);
    }
  }

  function stop(): void {
    if (proc) proc.kill();
    proc = null;
    proxyUrl = null;
    controller = "";
  }

  /**
   * 加载机场配置：订阅地址（http/https）就取回来，否则当 YAML 原文。
   * 只落盘，不启动——配置写坏了要当场报错，不能把坏配置留给内核。
   */
  async function load(source: string): Promise<void> {
    const text = isSubscription(source) ? await fetchSubscription(source.trim()) : source;
    buildConfig(text, { mixedPort: 1, controllerPort: 2, secret: "check" });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(sourceFile, text, "utf8");
    state.sourceUrl = isSubscription(source) ? source.trim() : undefined;
    saveState();
    // 配置换了：已经在跑的那份作废，下次 start 用新的。
    stop();
  }

  async function status(): Promise<ClashStatus> {
    const base = {
      running: !!proc,
      corePath: findCore(state.corePath),
      proxyUrl,
      sourceUrl: state.sourceUrl || null,
    };
    if (!proc) return { ...base, current: null, nodes: [], error };
    try {
      const { current, nodes } = await listNodes();
      return { ...base, current, nodes, error: null };
    } catch (e) {
      return { ...base, current: null, nodes: [], error: (e as Error).message };
    }
  }

  /** 每个节点测一次延迟，按延迟从低到高排。测不通的排在最后（delay 为 null）。 */
  async function testDelays(): Promise<DelayResult[]> {
    const { nodes } = await listNodes();
    const results = await mapPool(nodes, CONCURRENCY, async (node) => {
      try {
        const body = await api(
          `/proxies/${encodeURIComponent(node.name)}/delay?timeout=${DELAY_TIMEOUT_MS}&url=${encodeURIComponent(TEST_URL)}`,
          { signal: AbortSignal.timeout(DELAY_TIMEOUT_MS + 3000) },
        );
        return { name: node.name, delay: typeof body.delay === "number" ? body.delay : null };
      } catch (e) {
        return { name: node.name, delay: null };
      }
    });
    delays = Object.fromEntries(results.map((r) => [r.name, r.delay]));
    return results.sort((a, b) => (a.delay ?? Infinity) - (b.delay ?? Infinity));
  }

  async function select(name: string): Promise<void> {
    await api("/proxies/GLOBAL", { method: "PUT", body: JSON.stringify({ name }) });
  }

  /** 测一遍，切到最快的那个。播放开始时调它。 */
  async function pickFastest(): Promise<{ current: string | null; results: DelayResult[] }> {
    const results = await testDelays();
    const best = fastestNode(results);
    if (best) await select(best);
    return { current: best, results };
  }

  function setCorePath(corePath: string): void {
    state.corePath = corePath.trim() || undefined;
    saveState();
  }

  return {
    start,
    stop,
    load,
    status,
    testDelays,
    select,
    pickFastest,
    setCorePath,
    /** 应用启动时：上次加载过配置就接着跑。 */
    startIfConfigured: () => (fs.existsSync(sourceFile) ? start() : Promise.resolve()),
    get running() {
      return !!proc;
    },
    get proxyUrl() {
      return proxyUrl;
    },
  };
}

export { createClash, buildConfig, fastestNode, findCore, BUILTIN_TYPES };
