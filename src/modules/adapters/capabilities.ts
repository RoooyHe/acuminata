import { isHsckFile } from "../../shared/hsck.ts";
/**
 * 能力注册表 —— 适配器能调用的「我们的 OpenAPI」。
 *
 * 一条能力 = Acuminata 已经做好的一块功能。适配器（`.ata` 包）不实现功能，
 * 只**按需调用**：包里写 `{"id":"adFilter","options":{...}}`，程序照做。
 * 功能只有一份实现（这里声明形状，各自的运行时去做），包只是调用方。
 *
 * 已经做好的「非常规浏览器」功能就是这三条：
 *   adFilter        把站点页里的横幅广告藏起来（图片也不再下载）
 *   playerTakeover  用 Acuminata 的原生播放器替下站点播放器
 *   rating          在站点页给出星级控件；打出的星记在这次访问上
 *
 * 能力调用是**数据**（ADR-0003）：包里没有代码，只有 id 与选项。
 * 只有 `.ata` 包能调用能力。平台适配器（`.json`）按签名认平台，签名哪个站点都可能有，
 * 所以它不授予任何能力。
 *
 * 运行时只问两个问题：这个包调用了哪条能力？参数是什么？
 * `capabilityOptions(pkg, id)` 就是这个问题的答案。
 */

const CAPABILITIES = {
  adFilter: {
    id: "adFilter",
    label: "广告过滤",
    description: "把站点页里的横幅广告（带图的外链）藏起来，广告图片也不再下载。",
    options: {
      hideExternalLinks: { type: "boolean", default: true },
    },
  },
  playerTakeover: {
    id: "playerTakeover",
    label: "播放器接管",
    description: "用 Acuminata 的原生播放器替下站点播放器。",
    options: {
      hide: { type: "selectorList" },
      mount: { type: "selectorList" },
      stop: { type: "string" },
    },
  },
  rating: {
    id: "rating",
    label: "评分",
    description: "在应用工具栏给出星级控件；打出的星记在这次访问上（访问记录里的 rating）。",
    options: {
      // 打完分做什么：留在原地 / 关闭这个标签页 / 返回上一页。
      afterRate: { type: "enum", values: ["stay", "close", "back"], default: "stay" },
    },
  },
  linkStatus: {
    id: "linkStatus",
    label: "链接状态",
    description:
      "在页面里的链接上标出已看/未看与评分。按**同组同路径**比对：那个链接我们访问过没有。",
    options: {
      // 只标这些链接（CSS 选择器）；不写就标页面上所有同站链接。
      selector: { type: "string" },
    },
  },
};

/** `.ata` 包的格式标记与版本。 */
const ATA_FORMAT = "acuminata.ata";
/** 版本 1：纯数据，只有能力调用。版本 2：可以带 `script`（脚本）与它声明的 `tools` / `permissions`（ADR-0023）。 */
const ATA_VERSIONS = [1, 2];
const SCRIPT_KEYS = ["script", "tools", "permissions"];
/** `.ata` 包认识的键。写错键名要报错，不静默忽略。 */
const ATA_KEYS = [
  "format",
  "version",
  "name",
  "sites",
  "mirrors",
  "openDomain",
  "openDomains",
  "entryPath",
  "detect",
  "collect",
  "parse",
  "list",
  "capabilities",
  "gate",
  ...SCRIPT_KEYS,
];

/** 闸门的目标：拿什么去匹配 `gate.regex`。 */
const GATE_TARGETS = ["url", "title"];

/** 插件工具名：给模型看的函数名只能是这个形状。 */
const TOOL_NAME = /^[a-z][a-z0-9_]{0,39}$/;

/** 包 → 插件 id：文件名去掉扩展名，小写，非字母数字变下划线。网关里用它当调用方 `plugin:<id>`。 */
function pluginIdFor(pkg) {
  const base = String((pkg && pkg.file) || (pkg && pkg.name) || "plugin").replace(/\.[^.]+$/, "");
  return (
    base
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "plugin"
  );
}

/** 脚本包声明的工具与权限的校验。返回错误说明；null 表示合法。 */
function validateScriptParts(raw) {
  if (!raw.script || typeof raw.script !== "string" || !raw.script.trim()) {
    return "version 2 的包必须有 script（脚本源码，一个 (api) => tools 的函数表达式）";
  }
  const tools = raw.tools === undefined ? [] : raw.tools;
  if (!Array.isArray(tools)) return "tools 必须是数组";
  const seen = new Set();
  for (const tool of tools) {
    if (!tool || typeof tool !== "object" || Array.isArray(tool)) return "tools 的每一项必须是对象";
    for (const key of Object.keys(tool)) {
      if (!["name", "description", "inputSchema"].includes(key)) {
        return `工具不认识的键「${key}」。可用键：name、description、inputSchema`;
      }
    }
    if (typeof tool.name !== "string" || !TOOL_NAME.test(tool.name)) {
      return `工具名「${tool.name}」不合法：小写字母开头，只含小写字母、数字、下划线，40 字以内`;
    }
    if (seen.has(tool.name)) return `工具名「${tool.name}」重复`;
    seen.add(tool.name);
    if (typeof tool.description !== "string" || !tool.description.trim()) {
      return `工具「${tool.name}」缺 description（给模型看的一句话）`;
    }
    if (
      tool.inputSchema !== undefined &&
      (!tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema))
    ) {
      return `工具「${tool.name}」的 inputSchema 必须是 JSON Schema 对象`;
    }
  }
  const permissions = raw.permissions === undefined ? [] : raw.permissions;
  if (!Array.isArray(permissions) || permissions.some((p) => typeof p !== "string" || !p.trim())) {
    return "permissions 必须是能力名字符串数组";
  }
  return null;
}

function capabilityIds() {
  return Object.keys(CAPABILITIES);
}

function checkOption(spec, value) {
  switch (spec.type) {
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "selectorList":
      return (
        typeof value === "string" ||
        (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string"))
      );
    case "enum":
      return Array.isArray(spec.values) && spec.values.includes(value);
    default:
      return false;
  }
}

/**
 * 一次能力调用的合法性。错了要**报出来**（加载 .ata 时给用户看），
 * 不静默忽略——静默失效是这个项目头号故障（ADR-0003）。
 * @returns {string|null} 错误说明；null 表示合法
 */
function validateCapabilityCall(call) {
  if (!call || typeof call !== "object" || Array.isArray(call)) {
    return "能力调用必须是对象";
  }
  const capability = CAPABILITIES[call.id];
  if (!capability) {
    return `未知能力「${call.id}」。可用能力：${capabilityIds().join("、")}`;
  }
  const options = call.options === undefined ? {} : call.options;
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    return `能力「${call.id}」的 options 必须是对象`;
  }
  for (const [key, value] of Object.entries(options)) {
    const spec = capability.options[key];
    if (!spec) {
      const known = Object.keys(capability.options);
      return `能力「${call.id}」不认选项「${key}」。可用选项：${
        known.length ? known.join("、") : "（无）"
      }`;
    }
    if (!checkOption(spec, value)) {
      return `能力「${call.id}」的选项「${key}」类型不对`;
    }
  }
  return null;
}

/** 补上缺省选项。没给的用缺省，多余的键原样留着（旧格式的字段不许被吃掉）。 */
function normalizeOptions(id, options) {
  const capability = CAPABILITIES[id];
  const out = { ...(options || {}) };
  for (const [key, spec] of Object.entries(capability.options) as [string, any][]) {
    if (out[key] === undefined && spec.default !== undefined) out[key] = spec.default;
  }
  return out;
}

/**
 * 一组能力调用 → 规范化后的调用列表。
 * @param {Array<Object>} list
 * @returns {{ok:boolean, error?:string, calls:Array<{id:string, options:Object}>}}
 */
function parseCapabilityCalls(list) {
  if (list === undefined || list === null) return { ok: true, calls: [] };
  if (!Array.isArray(list)) return { ok: false, error: "capabilities 必须是数组" };
  const calls: any[] = [];
  for (const call of list) {
    const error = validateCapabilityCall(call);
    if (error) return { ok: false, error };
    calls.push({ id: call.id, options: normalizeOptions(call.id, call.options) });
  }
  return { ok: true, calls };
}

/**
 * 这个包调用了哪条能力？参数是什么？
 * @param {Object} pkg 包（或合并后的包）
 * @param {string} id 能力 id
 * @returns {Object|null} 选项；没调用这条能力时 null
 */
function capabilityOptions(pkg, id) {
  const call = ((pkg && pkg.capabilities) || []).find((c) => c.id === id);
  return call ? call.options : null;
}

/**
 * 合并几个包的能力调用：后面的盖前面的（站点级比平台级更具体）。
 * @param {...Object} packages
 * @returns {{capabilities:Array<{id:string, options:Object}>}}
 */
function mergePackages(...packages) {
  const byId = new Map();
  for (const pkg of packages) {
    for (const call of (pkg && pkg.capabilities) || []) byId.set(call.id, call);
  }
  return { capabilities: Array.from(byId.values()) };
}

/**
 * `.ata` 包的校验。**严格**：写错的键、缺的字段、错的能力调用都报错。
 * 旧格式（平台适配器 JSON）不走这里——它有自己的宽松规则（ADR-0006）。
 * @returns {{ok:boolean, error?:string, package?:Object}}
 */
function validateAtaPackage(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "包必须是一个 JSON 对象" };
  }
  if (raw.format !== ATA_FORMAT) {
    return { ok: false, error: `format 必须是「${ATA_FORMAT}」` };
  }
  if (!ATA_VERSIONS.includes(raw.version)) {
    return { ok: false, error: `version 必须是 ${ATA_VERSIONS.join(" 或 ")}` };
  }
  if (!raw.name || typeof raw.name !== "string" || !raw.name.trim()) {
    return { ok: false, error: "name 必需（这个包的显示名）" };
  }
  for (const key of Object.keys(raw)) {
    if (!ATA_KEYS.includes(key)) {
      return {
        ok: false,
        error: `不认识的键「${key}」。可用键：${ATA_KEYS.join("、")}`,
      };
    }
  }
  if (raw.sites !== undefined) {
    if (!Array.isArray(raw.sites) || raw.sites.some((s) => typeof s !== "string" || !s.trim())) {
      return { ok: false, error: "sites 必须是域名数组" };
    }
  }
  // Sites-only packages can bind unrelated hosts. Group them only on explicit opt-in.
  if (raw.openDomain !== undefined) {
    if (raw.mirrors !== undefined || raw.openDomains !== undefined)
      return {ok:false,error:"单组 openDomain 不能与 mirrors 或 openDomains 同时使用"};
    if (!raw.sites?.includes(raw.openDomain) || raw.sites.length < 2)
      return {ok:false,error:"openDomain 必须位于至少包含两个域名的 sites 中"};
    const {openDomain, ...rest} = raw;
    raw = {...rest, mirrors:[raw.sites], openDomains:{[raw.sites[0]]:openDomain}};
  }
  if (raw.mirrors !== undefined) {
    const used = new Set<string>();
    if (!Array.isArray(raw.mirrors) || raw.mirrors.some(group =>
      !Array.isArray(group) || group.length < 2 || group.some(domain => {
        if (!raw.sites?.includes(domain) || used.has(domain)) return true;
        used.add(domain);
        return false;
      })
    )) return {ok:false,error:"镜像组只能引用本包 sites 内的域名，且不能重复"};
  }
  if (raw.openDomains !== undefined) {
    if (!raw.openDomains || typeof raw.openDomains !== "object" || Array.isArray(raw.openDomains))
      return {ok:false,error:"openDomains 必须是镜像组首域名到打开域名的映射"};
    for (const [key,host] of Object.entries(raw.openDomains)) {
      const group = raw.mirrors?.find(g=>g[0]===key);
      if (typeof host!=="string" || !group?.includes(host) ||
          !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(host))
        return {ok:false,error:"openDomains 的键必须是镜像组首域名，打开域名须在同组内"};
    }
  }
  if (raw.entryPath !== undefined) {
    if (typeof raw.entryPath !== "string" || !raw.entryPath) return {ok:false,error:"entryPath 必须是路径正则"};
    try { new RegExp(raw.entryPath); } catch { return {ok:false,error:"entryPath 正则无效"}; }
  }
  const hasSignature =
    raw.detect && typeof raw.detect.pageGlobal === "string" && raw.detect.pageGlobal.trim();
  if (!hasSignature && !(raw.sites && raw.sites.length)) {
    return {
      ok: false,
      error: "包得绑到东西上：sites（站点域名）或 detect.pageGlobal（平台签名）至少给一个",
    };
  }
  if (raw.gate !== undefined) {
    const gate = raw.gate;
    if (!gate || typeof gate !== "object" || Array.isArray(gate)) {
      return { ok: false, error: "gate 必须是对象：{ regex, target? }" };
    }
    for (const key of Object.keys(gate)) {
      if (!["regex", "target"].includes(key)) {
        return { ok: false, error: `gate 不认识的键「${key}」。可用键：regex、target` };
      }
    }
    if (typeof gate.regex !== "string" || !gate.regex.trim()) {
      return { ok: false, error: "gate.regex 必需（只有匹配它的页面才算作品页）" };
    }
    try {
      new RegExp(gate.regex);
    } catch (e) {
      return { ok: false, error: `gate.regex 不是合法正则：${e.message}` };
    }
    if (gate.target !== undefined && !GATE_TARGETS.includes(gate.target)) {
      return { ok: false, error: `gate.target 必须是 ${GATE_TARGETS.join(" 或 ")}` };
    }
  }
  const calls = parseCapabilityCalls(raw.capabilities);
  if (!calls.ok) return { ok: false, error: calls.error };
  const hasScriptKeys = SCRIPT_KEYS.some((key) => raw[key] !== undefined);
  if (raw.version === 1 && hasScriptKeys) {
    return {
      ok: false,
      error: "version 1 的包是纯数据，不带 script / tools / permissions；要脚本请写 version 2",
    };
  }
  if (raw.version === 2) {
    const error = validateScriptParts(raw);
    if (error) return { ok: false, error };
  }
  return {
    ok: true,
    package: {
      ...raw,
      capabilities: calls.calls,
      tools: raw.version === 2 ? raw.tools || [] : [],
      permissions: raw.version === 2 ? raw.permissions || [] : [],
    },
  };
}

/** 给界面看的包摘要。 */
function describePackage(pkg) {
  return {
    file: pkg.file || "",
    name: pkg.name || pkg.file || "",
    format: pkg.format || "json",
    origin: pkg.origin || "builtin",
    sites: pkg.sites || [],
    ...(pkg.openDomains ? {openDomains:pkg.openDomains} : {}),
    ...(isHsckFile(pkg.file) && !pkg.collect?.some(field=>field.field==="authors") ? {needsMetadataRules:true}:{}),
    capabilities: (pkg.capabilities || []).map((c) => ({
      id: c.id,
      label: (CAPABILITIES[c.id] || {}).label || c.id,
    })),
    // 脚本包（ADR-0023）：界面上要标出来，并列出它声明要用哪些内核能力。
    script: !!pkg.script,
    id: pkg.script ? pluginIdFor(pkg) : null,
    tools: (pkg.tools || []).map((t) => t.name),
    permissions: pkg.permissions || [],
  };
}

export {
  CAPABILITIES,
  ATA_VERSIONS,
  pluginIdFor,
  capabilityIds,
  validateCapabilityCall,
  parseCapabilityCalls,
  capabilityOptions,
  mergePackages,
  validateAtaPackage,
  describePackage,
};
