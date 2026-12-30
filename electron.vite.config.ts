import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";

/**
 * src/shared/*.js 是双模文件：Node 侧 `module.exports`，页面侧挂全局。
 * 构建时 Rollup 的 CJS 互操作能处理；**dev 时 Vite 按 ESM 原样发给浏览器**，
 * 没有 module 就没有任何导出，`import x from "../shared/utils"` 直接报
 * "does not provide an export named 'default'"——渲染层白屏。
 * 这里在 dev 下补一个 `export default <它挂的那个全局>`。
 */
function dualModeShared(): Plugin {
  return {
    name: "dual-mode-shared",
    apply: "serve",
    transform(code, id) {
      if (!/[\\/]shared[\\/][\w-]+\.js$/.test(id)) return null;
      const global = code.match(/root\.(\w+)\s*=\s*api/);
      if (!global) return null;
      return { code: `${code}\nexport default globalThis.${global[1]};\n`, map: null };
    },
  };
}

/**
 * 三段构建：main / preload / renderer（docs/adr/0018-modern-toolchain.md）。
 */
export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: "out/main",
      rollupOptions: { input: { index: "src/main/index.ts" } },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: "out/preload",
      rollupOptions: { input: { index: "src/preload/index.ts" } },
    },
  },
  renderer: {
    // 渲染层在 src/renderer/：它用 ../shared/*.js 的双模文件（Node 侧 require，页面侧全局）。
    // root = src/renderer：产物落在 out/renderer/index.html（src/main/index.ts 按这个路径找）。
    root: "src/renderer",
    plugins: [dualModeShared(), react(), tailwindcss()],
    build: {
      // outDir 相对项目根（不是 renderer 的 root）——写相对路径会落到项目外面去。
      outDir: "out/renderer",
      rollupOptions: { input: { index: "index.html" } },
    },
  },
});
