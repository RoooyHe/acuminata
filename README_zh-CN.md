# Acuminata

**Acuminata** 是一款隐私优先的桌面应用，用于追踪和分析已登记站点的访问。它在 Electron 内承载站点页，把访问存入本地数据库，并提供 AI Agent 工具来搜索和管理这些历史。

## 核心特性

### 1. 智能定向追踪与“伪装组”逻辑

- **定向监控 (Watchlist)**：不同于全量记录，只针对您关心的站点进行追踪。
- **伪装归类 (Camouflage Grouping)**：支持将多个域名（如镜像站）归类为一个逻辑站点，一律使用最新访问的域名跳转，彻底解决死链烦恼。
- **正则级过滤**：为每个站点配置针对 URL 或标题的正则规则，精准拦截首页垃圾信息或特定的编号（如番号格式匹配）。

### 2. 深度 AI Agent 交互

- **可视化思维链**：Agent 的每一步推演（思考、计划、调用工具）都会实时广播到极客感十足的黑色终端中。
- **命令驱动交互 (Command Bar)**：支持自然语言指令。输入“帮我清理昨天的无效记录”或“总结我最近关于 React 的研究”，Agent 即可自动调用工具执行任务。
- **安全护栏 (Guardrails)**：所有写入类操作（删除、修改配置）都会进入待审批队列，由您决定“吸收”或“排斥”。
- **自我进化系统 (Reflection)**：通过分析您对推荐内容的拒绝行为，Agent 会自动更新用户画像，识别反模式，变得越来越懂你。

### 3. 极简极黑设计体系 (Inspired by Runway)

- **Pure Black 视觉**：采用 `#000000` 纯黑背景，搭配极细边框（`#27272a`），追求视觉上的隐形与沉浸感。
- **极客字体排版**：全局使用 Inter，数据展示区强制使用 JetBrains Mono，营造高度一致的专业质感。
- **Zero Shadows**：坚持零阴影原则，通过光影与色块层级构建空间感。

---

## 技术架构

Electron 应用是唯一的数据源，也是唯一的捕获宿主。

- **站点页**：在应用内打开已登记站点。页面导航会触发采集，并把访问写入本地 SQLite (sql.js) 数据库。
- **桌面界面**：提供记录列表、访问搜索、站点筛选、置顶和 JSON 导出。
- **AI Engine**：支持 OpenAI、Anthropic (Claude) 以及本地部署的 Ollama。

---

## 快速开始

### 桌面客户端 (Desktop)

```bash
# 安装依赖
npm install

# 启动开发版
npm run dev

# 构建打包 (待完善)
# npm run build

# 类型检查（领域层 + main + preload + shared）
# npm run typecheck

```

## 数据模型 (SQLite)

核心数据存储于本地 `tracker.db` 文件中：

- `records`：存储详细的浏览路径、得分、置顶状态及时间戳。
- `watchlist`：存储监控站点、伪装组标签、颜色标识及正则规则。
- `agent_memories`：存储 Agent 学习到的偏好、反模式与画像更新日志。

---

## AI Agent 工具箱 (Tools)

Agent 可以自由组合以下能力来响应您的指令：

- `search_records`：多维搜索浏览历史。
- `get_statistics`：获取浏览习惯分布。
- `update_regex_rule`：动态优化站点拦截规则。
- `delete_records`：批量清理低质量内容。
- `get_agent_profile`：读取已习得的用户偏好。

---

## 许可证

基于开源协议分发。开发者：RoyHe。
