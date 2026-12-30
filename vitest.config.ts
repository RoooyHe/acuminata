// Vitest：跑 src 的单元测试（node 脚本那套 e2e / electron 测试仍走 npm test）。
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
  },
});
