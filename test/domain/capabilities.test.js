/**
 * 能力注册表 —— 适配器能调用的「我们的 OpenAPI」。
 * Run with: node test/domain/capabilities.test.js
 *
 * 能力调用是数据：写错的 id、错���选项类型都要**报出来**，
 * 不静默忽略（静默失效是这个项目头号故障，ADR-0003）。
 */

const assert = require("assert");
const {
  CAPABILITIES,
  capabilityIds,
  validateCapabilityCall,
  parseCapabilityCalls,
  capabilityOptions,
  mergePackages,
  validateAtaPackage,
  describePackage,
  pluginIdFor,
} = require("../../src/modules/adapters/capabilities.ts");

let passed = 0;
let failed = 0;
function ok(cond, msg) {
  try {
    assert.ok(cond, msg);
    passed++;
    console.log(`  ✓ ${msg}`);
  } catch (e) {
    failed++;
    console.error(`  ✗ ${msg}\n      ${e.message}`);
  }
}

console.log("Running capabilities tests...\n");

// ── ① 能力是有限的几个，id 认得出 ──
console.log("① 能力注册表");
ok(
  ["adFilter", "playerTakeover", "rating"].every((id) => CAPABILITIES[id]),
  "三条已实现的能力都在注册表里",
);
ok(capabilityIds().length === Object.keys(CAPABILITIES).length, "能力 id 列表与注册表一致");

// ── ② 一次调用错了要说得清 ──
console.log("\n② 调用校验");
const unknown = validateCapabilityCall({ id: "nope" });
ok(
  unknown && unknown.includes("未知能力") && unknown.includes("rating"),
  "未知能力报错，并列出可用能力：" + unknown,
);
ok(validateCapabilityCall({ id: "rating", options: { afterRate: 3 } }), "选项类型不对要报错");
ok(validateCapabilityCall({ id: "rating", options: { nope: 1 } }), "不认识的选项要报错");
ok(
  validateCapabilityCall({ id: "rating", options: { afterRate: "back" } }) === null,
  "合法的调用没有错误",
);
ok(
  validateCapabilityCall({ id: "playerTakeover", options: { mount: ["#a"] } }) === null,
  "选择器数组是合法的选项",
);

// ── ③ 缺省值补上，包里不必写全 ──
console.log("\n③ 缺省值");
const parsed = parseCapabilityCalls([{ id: "rating" }]);
ok(parsed.ok, "解析成功");
ok(
  capabilityOptions({ capabilities: parsed.calls }, "rating").afterRate === "stay",
  "rating 的 afterRate 缺省为 stay",
);
ok(
  parseCapabilityCalls([{ id: "rating", options: { afterRate: "close" } }]).calls[0].options
    .afterRate === "close",
  "写了的值不被缺省覆盖",
);
ok(capabilityOptions({ capabilities: [] }, "rating") === null, "没调用的能力没有选项");

// ── ④ 站点包盖过平台包（站点级更具体）──
console.log("\n④ 合并");
const merged = mergePackages(
  { capabilities: [{ id: "rating", options: { afterRate: "close" } }] },
  { capabilities: [{ id: "rating", options: { afterRate: "back" } }] },
);
ok(
  capabilityOptions(merged, "rating").afterRate === "back",
  "后一个包（站点级）盖过前一个（平台级）",
);

// ── ⑤ .ata 包是严格的 ──
console.log("\n⑤ .ata 包校验");
const base = {
  format: "acuminata.ata",
  version: 1,
  name: "示例站",
  sites: ["example.com"],
  capabilities: [{ id: "rating" }],
};
const good = validateAtaPackage(base);
ok(good.ok, "合法的包通过");
ok(good.package.capabilities[0].options.afterRate === "stay", "通过校验的包已经补上缺省选项");
ok(validateAtaPackage({ ...base, format: "x" }).error.includes("format"), "format 不对要报错");
ok(validateAtaPackage({ ...base, version: 2 }).error.includes("version"), "version 不对要报错");
ok(validateAtaPackage({ ...base, name: "" }).error.includes("name"), "缺 name 要报错");
ok(validateAtaPackage({ ...base, typo: 1 }).error.includes("typo"), "不认识的键要报错");
ok(
  validateAtaPackage({ ...base, sites: [] }).error.includes("sites"),
  "既没有 sites 也没有 detect 要报错",
);
ok(
  validateAtaPackage({ ...base, sites: undefined, detect: { pageGlobal: "maccms" } }).ok,
  "平台签名也算绑定了东西",
);
ok(
  validateAtaPackage({ ...base, capabilities: [{ id: "nope" }] }).error.includes("未知能力"),
  "包里的能力调用也要校验",
);
ok(validateAtaPackage({ ...base, gate: { regex: "/v5/", target: "title" } }).ok, "合法的闸门通过");
ok(
  validateAtaPackage({ ...base, gate: { target: "url" } }).error.includes("regex"),
  "闸门缺 regex 要报错",
);
ok(validateAtaPackage({ ...base, gate: { regex: "(" } }).error.includes("正则"), "坏正则要报错");
ok(
  validateAtaPackage({ ...base, gate: { regex: "/x/", target: "body" } }).error.includes("target"),
  "闸门 target 不对要报错",
);
ok(
  validateAtaPackage({ ...base, gate: { regex: "/x/", nope: 1 } }).error.includes("nope"),
  "闸门里不认识的键要报错",
);

// ── ⑤b 脚本包（version 2）：带 script、tools、permissions ──
console.log("\n⑤b 脚本包");
const scriptPkg = {
  ...base,
  version: 2,
  script: "(api) => ({ extract_article: async (args) => api.invoke('read_page_content', args) })",
  tools: [
    {
      name: "extract_article",
      description: "提取文章正文",
      inputSchema: { type: "object", properties: { maxChars: { type: "number" } }, required: [] },
    },
  ],
  permissions: ["browser.pages.content.read"],
};
ok(validateAtaPackage(scriptPkg).ok, "合法的脚本包通过");
ok(
  validateAtaPackage({ ...base, script: "x" }).error.includes("version 1"),
  "version 1 不许带 script",
);
ok(
  validateAtaPackage({ ...base, version: 2 }).error.includes("script"),
  "version 2 缺 script 要报错",
);
ok(validateAtaPackage({ ...base, version: 3 }).error.includes("version"), "未知版本要报错");
ok(
  validateAtaPackage({
    ...scriptPkg,
    tools: [{ name: "Bad-Name", description: "x" }],
  }).error.includes("不合法"),
  "工具名形状不对要报错",
);
ok(
  validateAtaPackage({ ...scriptPkg, tools: [{ name: "a", description: "" }] }).error.includes(
    "description",
  ),
  "工具缺 description 要报错",
);
ok(
  validateAtaPackage({
    ...scriptPkg,
    tools: [
      { name: "a", description: "x" },
      { name: "a", description: "y" },
    ],
  }).error.includes("重复"),
  "工具名重复要报错",
);
ok(
  validateAtaPackage({ ...scriptPkg, permissions: [1] }).error.includes("permissions"),
  "permissions 必须是字符串数组",
);
ok(
  validateAtaPackage({ ...base, version: 1 }).package.tools.length === 0,
  "数据包不带 tools（已有的 v1 包照旧能用）",
);

// ── ⑥ 给界面看的摘要 ──
console.log("\n⑥ 摘要");
const described = describePackage({
  file: "demo.ata",
  name: "示例站",
  format: "ata",
  origin: "user",
  sites: ["example.com"],
  capabilities: [{ id: "rating", options: {} }],
});
ok(described.capabilities[0].label === "评分", "能力带着显示名");
ok(described.origin === "user", "摘要带着来源");
ok(described.script === false && described.id === null, "数据包的摘要不带脚本标记");
const scriptDescribed = describePackage({
  ...scriptPkg,
  file: "Research Helper.ata",
  format: "ata",
  origin: "user",
});
ok(scriptDescribed.script === true, "脚本包的摘要带脚本标记");
ok(scriptDescribed.id === "research_helper", "插件 id 由文件名来：" + scriptDescribed.id);
ok(scriptDescribed.tools[0] === "extract_article", "摘要列出工具名");
ok(scriptDescribed.permissions[0] === "browser.pages.content.read", "摘要列出声明的权限");

console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);
