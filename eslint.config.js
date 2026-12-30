// ESLint（flat config）。TS 的类型检查由 `npm run typecheck` 负责——
// typescript-eslint 的 peer 还卡在 TypeScript <6.1，而仓库用的是 7.x。
const js = require("@eslint/js");
const globals = require("globals");
const prettier = require("eslint-config-prettier");

module.exports = [
  {
    ignores: [
      "out/**",
      "node_modules/**",
      "drizzle/**",
      ".scratch/**",
      "extend/**",
      "test/fixtures/**",
    ],
  },
  js.configs.recommended,
  prettier,
  {
    // 主进程 / preload / 领域层：Node 环境。
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "commonjs",
      globals: { ...globals.node },
    },
    rules: {
      "no-unused-vars": ["warn", { args: "none", caughtErrors: "none" }],
      eqeqeq: ["warn", "smart"],
      // 留着「先声明后赋值」的写法在测试里很常见，不当错误。
      "no-useless-assignment": "warn",
      "no-empty": ["warn", { allowEmptyCatch: true }],
    },
  },
  {
    // 注入到站点页里跑的采集/绘制脚本：浏览器环境。
    files: ["src/shared/**/*.js", "src/injected/**/*.js", "src/preload/site.js"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "script",
      globals: { ...globals.browser, ...globals.node },
    },
  },
];
