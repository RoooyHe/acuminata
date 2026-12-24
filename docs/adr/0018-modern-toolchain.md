---
status: accepted
---

# 现代技术栈：TypeScript + electron-vite + React + Zustand + TanStack Query + Drizzle

## 上下文

ADR-0017 定了「我们就是浏览器」，因此要有一份能长期演进的工程底座。外部材料给的
技术栈（React / TypeScript / electron-vite / Drizzle / Zustand / TanStack Query）
此前被我判断为「不必整体迁移」，现在决定采纳。

采纳的是**技术栈与工程结构**，不是照抄材料里的分层图。材料第一段那套栈被它第二段
自己推翻过；本 ADR 取两段里都成立的部分：类型化、构建链、组件化的界面、数据层用
Drizzle。

## 决定

| 领域     | 选择                 | 说明                                                     |
| -------- | -------------------- | -------------------------------------------------------- |
| 构建     | electron-vite + Vite | main / preload / renderer 三段构建；开发有 HMR           |
| 类型     | TypeScript（strict） | 渐进：先 `checkJs` 看住现有 JS，再逐文件转 `.ts`         |
| 界面     | React 19             | 渲染层重写为组件；设计系统（CSS 变量）不变               |
| 界面状态 | Zustand              | 浏览器状态、设置、面板状态                               |
| 异步数据 | TanStack Query       | 经 IPC 的读取（列表、统计、作品、候选）                  |
| 数据层   | Drizzle ORM          | 表结构与迁移由 schema 生成；查询逐个 store 迁移          |
| 驱动     | sql.js（现有）       | `drizzle-orm/sql-js`：不引入原生模块，打包与原子落盘不变 |
| 迁移工具 | drizzle-kit          | 只作开发期依赖，生成 SQL 迁移                            |

## 顺序（每一段都要能独立验收）

1. **构建与类型的地基**：electron-vite + tsconfig(strict) + `checkJs` 打开。
   验收：`npm run build` 出包、`npm start` 起得来、`npm test` 与冒烟测试照旧全绿、
   `tsc --noEmit` 零错误。
2. **渲染层 → React**：外壳（标签页、地址栏、工具栏、评分控件）与各面板组件化，
   Zustand 持浏览器状态，TanStack Query 管 IPC 读取。
   验收：冒烟测试的每条面板断言照旧通过（它已经在断言真实 DOM 内容）。
3. **数据层 → Drizzle**：schema 为唯一事实源，drizzle-kit 生成迁移；
   store 的查询逐个迁移（visits → works → 其余），每个 store 迁完跑自己的测试。
   验收：全部单测 + 冒烟测试通过，且迁移脚本能从旧库升级。

**不做**：不做 Chrome 扩展兼容层、不做插件代码执行（ADR-0003/0016）、不引入
better-sqlite3（原生模块会让 Node 与 Electron 两套 ABI 打架）、不把整棵树重排目录
（在原位接线，diff 小）。

## 进度

- **第一波（构建与类型的地基）已落地**：`electron-vite` 三段构建（`out/main`、`out/preload`、
  `out/renderer`）、`tsconfig`（strict，`tsc --noEmit` 零错误，领域层/main/preload/shared
  都在查）、`npm run dev|build|typecheck`。资源路径改按 `app.getAppPath()` 算（打包后
  `__dirname` 变成 `out/main`，按它拼的相对路径深度会变）；冒烟测试改为跑**构建产物**。
- **第二波（渲染层 → React）已落地**：`ui/` 变成 `main.tsx` + `components/` +
  `panels/`，状态分两处——浏览器状态（标签页、模式）用 Zustand，面板数据用
  TanStack Query（`ui/api.ts` 的查询钩子）。DOM 的 id 与 class 与旧实现一一对应，
  冒烟测试按它们找元素（它现在还额外等 `body[data-app-ready]`，界面是 React 渲染的，
  DOM 在首次提交之后才有）。
- React 带来两个必须记住的坑：受控输入**直接设 `input.value` 不会触发 onChange**
  （自动化要走原型上的 setter 再派发 input 事件）；表单提交要读**输入框当前的值**，
  不能读 React 的 state（state 是异步更新的）。
- 预加载脚本的路由表仍是 JS：类型化的路由表要等渲染层变成 TS 时一起做（契约放
  `shared/`，两边共用一份）。
- 渲染层的数据刷新从「就地改那几行」改成**按查询键作废**（TanStack Query 的做法），
  主进程那条广播（`data-update`）现在是唯一的刷新信号。

## Consequences

- 渲染层会从 1,748 行 JS + 1,381 行 HTML 变成组件树；DOM id 尽量保留，冒烟测试
  依赖它们。
- `preload` 的路由表变成真类型（`shared/types.ts` + 路由的 `satisfies` 约束），
  IPC 契约测试继续双向断言。
- 领域层（`agent/`）先不搬家，但会被 `checkJs` 看住；转 `.ts` 时一次一个模块。
- Drizzle 迁移期间，schema 与手写 SQL 会短暂并存；每个 store 迁完即删旧查询，
  不留两条路（ADR：引入新 API 时同波迁移并删除旧的）。
- 打包配置（electron-builder 的 `files`）要跟着改到 `out/`；本仓库还没有装
  electron-builder，打包验证留到装上之后。

## 待确认

- 渲染层是否保留 `ui/` 的目录名，还是改成 `src/renderer/`（不改也能构建）。
- Drizzle 的 schema 是否允许承载手写 SQL（`sql` 片段）——身份判定那几段要保留原样。
