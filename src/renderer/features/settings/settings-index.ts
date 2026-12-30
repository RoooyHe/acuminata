export const sections = [
  "浏览器",
  "隐私与权限",
  "密码",
  "网络",
  "站点",
  "适配器",
  "AI 与授权",
  "数据",
] as const;
export type SettingsSection = (typeof sections)[number];

// 只索引设置名称和静态同义词，不读取表单、账号或用户数据。
export const topics = {
  search: [
    "浏览器",
    "搜索引擎",
    "默认搜索 地址栏 新标签页 引擎名称 网址模板 自定义 Google Bing Yandex",
  ],
  sleep: ["浏览器", "标签休眠", "标签页 内存 性能 进程 后台 自动休眠 节能"],
  gestures: ["浏览器", "鼠标手势", "右键 拖动 方向"],
  shortcuts: ["浏览器", "快捷键", "键盘 快速查找 热键 组合键 重置"],
  defaults: ["浏览器", "默认浏览器", "系统 默认应用 Windows HTTP HTTPS 链接"],
  updates: ["浏览器", "版本更新", "检查更新 升级 关于 Acuminata"],
  privacy: ["隐私与权限", "浏览数据", "清除 清理 删除 网页历史 记录 Cookie 站点数据 网页缓存"],
  permissions: ["隐私与权限", "站点权限", "重置 允许 拒绝 摄像头 麦克风 通知 定位"],
  profiles: ["隐私与权限", "浏览器用户", "新建用户 添加用户 切换用户 Profile 多用户"],
  passwords: ["密码", "密码管理", "保存账号 登录网址 填入 自动填充"],
  network: ["网络", "代理内核", "Clash Mihomo 订阅 YAML 节点 测速"],
  tracking: ["站点", "访问追踪", "开启 暂停 监控 开关"],
  addSite: ["站点", "添加站点", "登记 域名 分组 颜色 正则 过滤 规则 匹配 标题 URL"],
  sites: ["站点", "已登记站点", "管理 监控 移除 域名"],
  adapters: ["适配器", "适配器包", "加载 .ata 脚本 插件 镜像 HSCK 评分 广告过滤 播放器接管"],
  model: ["AI 与授权", "AI 模型配置", "Ollama OpenAI Anthropic 接口 地址 API Key 服务商"],
  grants: ["AI 与授权", "Agent 能力授权", "工具 授权 撤销 脚本包 权限 智能助理"],
  audit: ["AI 与授权", "最近调用", "审计 记录 拒绝 Agent"],
  backup: ["数据", "导出与备份", "导出 JSON 数据 备份数据库 SQLite"],
  clear: ["数据", "清空作品访问记录", "删除 清理 作品库 计分"],
} as const satisfies Record<string, readonly [SettingsSection, string, string]>;

export type Topic = keyof typeof topics;
export function searchSettings(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return (Object.keys(topics) as Topic[])
    .flatMap((id) => {
      const [section, name, keywords] = topics[id];
      const fields = [name, keywords, section].map((text) => text.toLowerCase());
      const ranks = words.map((word) => fields.findIndex((text) => text.includes(word)));
      if (ranks.includes(-1)) return [];
      return [{ id, rank: ranks.reduce((a, b) => a + b, 0) }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ id }) => id);
}
