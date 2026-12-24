# ADR-0019：Capability Gateway 是内核能力的唯一入口

## 状态

已采纳（第一刀：注册 + 权限 + 审计 + 浏览器工具）。

## 背景

ADR-0017 说 Acuminata 是浏览器；文档（AI Native Browser 那份）要求 Agent 与插件都不能直接碰
Electron 对象，必须经一个统一的、可授权、可审计的接口。现状是反过来的：Agent 的工具表
（`agent/tools.ts`）直接读写 store，没有任何权限与审计；浏览器能力（开标签页、导航、读页面）
Agent 根本碰不到。

## 决策

1. **一切内核能力调用都过 `agent/gateway.ts`**：工具注册（工具名 → 能力名 + zod schema + 执行体）、
   权限检查、审计，三件事只在这里做。
2. **能力用命名空间**：`browser.tabs.open`、`browser.pages.metadata.read`、`records.rating.write`……
   权限按**能力**授权，不按工具名。
3. **权限与数据范围是两个维度**：授权行里除了能力还有 `scope`（域名 / 标签页 / null=不限）
   与 `expiresAt`（null=长期，否则到期失效）。读页面按**域名**授权——授权读某站不等于能读全部页面。
4. **默认拒绝**：没有授权就是 `PermissionDenied`，被拒也记审计。Agent 启动时是 L0（无数据、无能力）。
5. **审计每次调用都留**：谁、什么能力、什么工具、参数、结果（ok / denied / invalid-args / error）。

## 第一刀做了什么

- `agent/gateway.ts`：注册、授权（grant/revoke/listGrants）、调用（invoke）、审计（listAudit）。
- `agent/browser-tools.ts`：五个浏览器工具（开标签页、切标签页、导航、读页面元数据、给访问评分），
  页面正文**不给**——那是 Context Broker（ADR-0020）那一档。
- 表：`permissions`、`audit_log`（迁移 `drizzle/0002_gateway.sql`）。
- Agent 的工具执行入口改为：网关注册的工具走网关，其余数据工具走原 orchestrator；
  网关工具也会出现在给模型的工具清单里。
- IPC：`gateway:tools` / `gateway:grants` / `gateway:grant` / `gateway:revoke` / `gateway:audit`；
  设置页有「Agent 能力授权」一节（授权、撤销、审计尾部）。

## 没做的

- 插件（`.ata`）还不能注册工具、也不能申请权限；`subject` 已经预留成 `plugin:<id>`。
- 「高风险二次确认」已补：标 `sensitive` 的网关工具进 Agent 既有的 pending actions 队列
  （`agent/executor.ts`），批准后仍走网关（`agent:approve` 改用 `runTool`）。
- 网关工具的参数 schema 原来没到模型手里（`getOpenAITools` 只认库级工具的 `input_schema`），已补。
- Context Broker（数据共享级别 L0–L3、grantId、上下文生命周期）是下一刀，见 ADR-0020。

## 后果

- Agent 现在能开标签页、导航、读页面元数据、评分——但每一件都要用户先授权，且都留痕。
- 每次调用多一次权限查询与一次审计写入（都是索引命中的小查询）。
