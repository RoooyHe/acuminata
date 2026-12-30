// Only whole words in the curated vocabulary become facets. Frequency alone
// would promote common filler, distributor names and episode codes.
export const wordGroups = {
  场景: "酒吧 会所 医院 诊所 公司 健身房 公园 卧室 客厅 阳台 沙发 KTV 图书馆 超市 商场 电影院 教室 浴缸 海滩 山林 乡村",
  角色: "教师 空乘 技师 医生 教练 老板 房东 秘书 销售 家教 家政 服务员 经理 警察 司机 摄影师 演员 歌手 舞者 素人 学生 上班族 职员 设计师 漫画家 记者 导游 快递员 店员 厨师 美容师",
  关系: "邻居 同学 室友 同事 前任 网友 朋友 姐妹 兄弟 兄妹 姐弟 婚恋",
  造型: "短裙 牛仔装 纹身 西装 内衣 睡衣 和服 礼服 长裙 运动装 婚纱 皮衣 短发 长发 马尾 双马尾 眼罩",
  活动: "出差 面试 相亲 生日 新年 聚会 派对 毕业 兼职 洗浴 家访 授课 足球 篮球 游泳 跑步 购物 逛街 唱歌 做饭 钓鱼 登山 滑雪 骑行 露天烧烤 试穿 化妆 理发 过夜 加班 租房 搬家",
  形式: "实录 日记 教学 挑战 体验记录 预告 纪录片 幕后 选秀 短片 微电影",
};

export const synonyms: Record<string, string> = {};
for (const [name, words] of Object.entries({
  教师: "老师 老師 教師",
  空乘: "空姐 空服员 空服員 空中乘务员",
  房东: "房東 房东太太 包租婆",
  医生: "醫生 医师 醫師 大夫",
  护士: "護士 护士长 護士長",
  教练: "教練",
  老板: "老板娘 老闆 老闆娘",
  技师: "技師",
  秘书: "秘書",
  学生: "學生 大学生 大學生 留学生 留學生 女学生 女學生 男学生 男學生",
  公司: "办公室大楼",
  销售: "銷售 销售员 業務員",
  邻居: "鄰居 街坊",
  同学: "同學 同窗",
  室友: "舍友 合租室友",
  网友: "網友",
  朋友: "好友 闺蜜 閨蜜 好朋友",
  前任: "前男友 前女友 前夫 前妻",
  情侣: "情侶 女友 男友 女朋友 男朋友 恋人 戀人 男女朋友 小情侣",
  夫妻: "老公 老婆 妻子 丈夫 太太 夫妇 夫婦 新婚 新婚夫妻",
  婚恋: "未婚妻 未婚夫 人妻 已婚 未婚 结婚 結婚 离婚 離婚",
  姐妹: "姊妹 姐妹花",
  家庭: "家人 父亲 父親 母亲 母親 妈妈 媽媽 爸爸 继母 繼母 继父 繼父 表姐 表妹 表哥 表弟 嫂子 大嫂 姐夫 小姨子 小叔子 女儿 女兒 儿子 兒子 兄嫂 婆婆 岳母 公公",
  酒店: "饭店客房 賓館 民宿 旅店",
  户外: "野外 戶外 郊外 露天",
  居家: "家中 在家 家里 家裡 家裏",
  健身房: "健身室",
  洗浴: "洗澡 沐浴 泡澡 淋浴",
  沙发: "沙發",
  卧室: "臥室 睡房",
  阳台: "陽台",
  轨道交通: "列车 列車 火车 火車 高铁 高鐵 地铁 地鐵 电车 電車",
  会所: "會所",
  KTV: "ktv 卡拉OK",
  出差: "公干",
  面试: "面試 应聘 應聘",
  兼职: "兼職",
  毕业: "畢業",
  相亲: "相親",
  新年: "春节 春節 跨年 过年 過年",
  聚会: "聚會 同学会 同學會 聚餐",
  派对: "派對 party",
  旅行: "旅遊 旅游 出游 度假",
  婚礼: "婚禮",
  实录: "實錄 纪实 紀實",
  日记: "日記",
  教学: "教學 教程",
  挑战: "挑戰",
  预告: "預告 预告片 預告片",
  纹身: "紋身 刺青",
  牛仔装: "牛仔裤 牛仔褲 牛仔裙",
  内衣: "內衣",
  双马尾: "雙馬尾",
  婚纱: "婚紗",
  泳装: "泳衣 比基尼",
  角色扮演: "cosplay",
  网红: "網紅",
  直播: "直播间 直播間",
  短发: "短髮",
  长发: "長髮",
}))
  for (const word of words.split(" ")) synonyms[word.toLowerCase()] = name;

const segmenter = new Intl.Segmenter("zh", { granularity: "word" });
export function buildWordMatcher(labels: Map<string, string>, aliases: Record<string, string>) {
  const dictionary = new Map([...labels.keys()].map((l) => [l.toLowerCase(), l]));
  for (const [key, label] of Object.entries(aliases)) dictionary.set(key, label);
  // Skip the ICU pass for titles containing no dictionary substring.
  const possible = new RegExp(
    [...dictionary.keys()].map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
    "i",
  );
  return (title: string) => {
    const result = new Set<string>();
    if (!possible.test(title)) return result;
    // ICU may split 前女友 into 前 + 女友 or 双马尾 into 双 + 马尾.
    const rest = title.replace(
      /家庭作业|家庭作業|前男友|前女友|未婚妻|未婚夫|双马尾|雙馬尾|好朋友|男朋友|女朋友|大学生|大學生|留学生|留學生|摄影师|健身房|直播间|直播間/g,
      (word) => {
        const label = dictionary.get(word);
        if (label) result.add(label);
        return " ";
      },
    );
    for (const { segment, isWordLike } of segmenter.segment(rest)) {
      if (!isWordLike) continue;
      const name = dictionary.get(segment.toLowerCase());
      if (name) result.add(name);
    }
    return result;
  };
}
