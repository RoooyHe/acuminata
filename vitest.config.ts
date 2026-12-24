// Vitest：跑 agent/store 的单元测试（node 脚本那套 e2e / electron 测试仍走 npm test）。
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "agent/store/**/*.test.ts",
      "agent/clash.test.ts",
      "agent/gateway.test.ts",
      "agent/executor.test.ts",
      "ui/**/*.test.ts",
    ],
    environment: "node",
  },
});
