// Playwright：跑构建产物（out/main）的 Electron 端到端流程。
// 与 test/smoke.electron.js 的分工：冒烟是自写的全量通道回环（跑在 npm test 里），
// 这里是「像用户一样开应用」的 E2E 层（npm run test:e2e）。
import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
});
