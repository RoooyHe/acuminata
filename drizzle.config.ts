// drizzle-kit 的配置：改了 src/database/schema.ts 之后跑一次
//   npx drizzle-kit generate
// 生成的迁移在 drizzle/，启动时由 db.migrate() 应用。
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/database/schema.ts",
  out: "./drizzle",
});
