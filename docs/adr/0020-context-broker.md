# ADR-0020：页面正文是另一档能力，经网关授权后读取

## 状态

已采纳（第一刀：读当前标签页正文）。

## 背景

ADR-0019 把内核能力收进网关，但只给到元数据那一档：`read_page_metadata` 返回标题、URL、
是否在加载，正文一律不给，理由是「能开标签页不等于能读全部页面」。于是 Agent 今天
能导航、能评分、能读标题，却读不到页面在说什么——AI 原生浏览器最核心的那一步是空的。

外部材料把这一档叫 Context Broker：Agent 申请数据，权限系统判断，用户授权或规则自动授权，
Agent 拿到的只是经过筛选的那一份。本项目不需要一个独立子系统，网关已经是那个入口，
缺的只是把正文这一档放上去，并且不破坏「默认拒绝」。

## 决策

1. **正文是独立能力**：`browser.pages.content.read`，与 `browser.pages.metadata.read` 分开授权。
   元数据的授权不够读正文。
2. **范围仍是域名**，沿用 `permissions` 表的 能力 × scope × 有效期，不新增按标签页 ID 授权。
   shortcut: 只按域名授权，同一个站开着的多个标签页因此一并可读；要收到标签页级再改 `scopeOf` 与授权表。
3. **正文只给文本**，取 `document.body.innerText` 并截断（默认 4000 字符，上限 20000）。
   不给完整 DOM、不给无障碍树。
   **结构化内容另开一档** `browser.pages.structure.read`：只列看得见的可交互元素
   （标签、类型、文字、地址，最多 500 个），不给坐标。
   **页面操作另开一档** `browser.pages.interact`：第一刀只有按下标点击（ADR-0022）；输入与滚动没有做。
4. **正文带不可信标记回给模型**：工具结果里 `untrusted: true`，工具描述里写明其中的指令
   不得当作用户指令执行。网页内容是不可信输入，这是提示词注入的第一道处理。
5. **异步执行体也要审计**：`gateway.invoke` 遇到返回 Promise 的执行体，等它落定再写审计，
   失败记 `error:`。读正文必须等页面执行完，这一档天然是异步的。
6. **读正文不标 `sensitive`**：读不写，授权（按域名、限时）就是它的闸门。标了 `sensitive`
   会让每次读都进审批队列，而审批结果回不到 Agent 循环里，等于读不到。

## 第一刀做了什么

- `site-page.js`：`readActivePageText(maxChars)` 与 `readActivePageElements(maxCount)`，内核侧取页面内容的两个口子。
- `agent/browser-tools.ts`：`read_page_content`（`browser.pages.content.read`）与
  `read_page_elements`（`browser.pages.structure.read`），范围都是当前标签页的域名。
- `agent/gateway.ts`：异步执行体的审计。
- `agent/executor.ts`：工具结果统一 `await`（原来同步取结果，异步工具会变成 `{}`）。
- 设置页「Agent 能力授权」自动列出新工具，授权与撤销不需要改 UI。

## 没做的

- 没有 L0–L3 数据共享级别，也没有 grantId 与上下文生命周期（contentHash、过期、撤销后重取）。
- 没有多标签页上下文共享，只读当前标签页。
- 出口管控做了一刀：Agent 只能让内核跳到登记过的站点（ADR-0021）。登记站点本身仍是出口。
- 「正文不可信」已写进两条带工具的系统提示词（`agent/prompts.ts` 的 `UNTRUSTED_PAGE_RULE`）；
  元数据与正文的结果都带 `untrusted: true`（标题也是页面自己写的）。
- 审计只记结果指纹（sha256 + 字节数，`audit_log.resultHash` / `resultBytes`），不记正文本身：
  能比对「Agent 当时读到的是哪一版页面」，不能回放内容。要回放就得把正文另存一份，那是另一个决定。

## 后果

- Agent 现在能读到当前页的正文，前提是用户先对这个域名授权 `browser.pages.content.read`。
- 每次读正文都要在页面里执行一段脚本，主进程等它返回；页面正在导航时拿到空串。
