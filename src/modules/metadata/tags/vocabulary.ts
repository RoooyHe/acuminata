import { wordGroups } from "./local-words.ts";
export const groups = {
  场景: "职场 酒店 厨房 泳池 海边 户外 温泉 车内 轨道交通 咖啡店 餐厅 公寓 宿舍 居家 浴室 校园",
  角色: "模特 护士 女仆 偶像 主播 网红",
  关系: "情侣 家庭 夫妻",
  造型: "制服 眼镜 泳装 旗袍 汉服 古装 丝袜 黑丝 白丝 高跟鞋",
  活动: "旅行 露营 约会 婚礼 圣诞 按摩 美容 瑜伽 健身 运动 舞蹈 游戏 摄影",
  形式: "直播 自拍 角色扮演 访谈 花絮 剧情 写真 动画 合集 分集 短剧 日常 探花 VLOG 纪录片 短片 ASMR 旅拍",
  视角: "第一视角 特写 VR",
  版本: "中文字幕 原创 完整版 高清 4K 8K 超清",
};
for (const [key, words] of Object.entries(wordGroups)) {
  const kind = key as keyof typeof wordGroups;
  groups[kind] = [...new Set((groups[kind] + " " + words).split(" "))].join(" ");
}
export const vocabulary = Object.entries(groups)
  .filter(([k]) => k !== "版本")
  .flatMap(([, v]) => v.split(" "));
