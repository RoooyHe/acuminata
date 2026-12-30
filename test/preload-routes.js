// 路由表现在在 src/shared/ipc-routes.ts（preload 与测试读同一份）。
// 这里另外守住沙箱约束：preload 除了 electron 不许 import 别的运行时模块。

const fs = require("fs");
const path = require("path");
const assert = require("assert");

function loadPreloadRoutes() {
  const { ROUTES } = require("../src/shared/ipc-routes.ts");
  const src = fs.readFileSync(path.join(__dirname, "..", "src/preload/index.ts"), "utf8");
  const imports = [...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
  for (const id of imports) {
    assert.ok(
      id === "electron" || id.startsWith("../shared/"),
      `preload 只能 import electron 与 shared/ 里的类型/常量，got "${id}"`,
    );
  }
  return { routes: ROUTES };
}

module.exports = { loadPreloadRoutes };
