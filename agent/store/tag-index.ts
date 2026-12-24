import { wordGroups, synonyms, buildWordMatcher } from "./local-words.ts";
import { fromJson } from "./json-column.ts";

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
const kinds = new Map<string, string>();
for (const [kind, labels] of Object.entries(groups))
  for (const name of labels.split(" ")) kinds.set(name, kind);
const aliases: Record<string, string> = {
  ...synonyms,
  vlog: "VLOG",
  vr: "VR",
  asmr: "ASMR",
  "8k": "8K",
  cos: "角色扮演",
  cosplay: "角色扮演",
  コスプレ: "角色扮演",
  角色扮演: "角色扮演",
  pov: "第一视角",
  第一人称: "第一视角",
  第一视角: "第一视角",
  自拍照: "自拍",
  旅館: "酒店",
  旅馆: "酒店",
  宾馆: "酒店",
  办公室: "职场",
  車內: "车内",
  车里: "车内",
  黑丝袜: "黑丝",
  白丝袜: "白丝",
  高跟: "高跟鞋",
  情侶: "情侣",
  戶外: "户外",
  中字: "中文字幕",
  中文字幕版: "中文字幕",
  動漫: "动画",
  动漫: "动画",
  跳舞: "舞蹈",
  "4k": "4K",
};
const matchWords = buildWordMatcher(kinds, aliases);
const hints: [RegExp, string][] = [
  [/探花/, "探花"],
  [/网红|網紅/, "网红"],
  [/主播/, "主播"],
  [/旗袍/, "旗袍"],
  [/汉服|漢服/, "汉服"],
  [/古装|古裝/, "古装"],
  [/黑丝|黑絲/, "黑丝"],
  [/白丝|白絲/, "白丝"],
  [/丝袜|絲襪/, "丝袜"],
  [/高跟/, "高跟鞋"],
  [/游戏|遊戲/, "游戏"],
  [/浴室/, "浴室"],
  [/公寓/, "公寓"],
  [/宿舍/, "宿舍"],
  [/居家|家里/, "居家"],
  [/车里|车内|車內/, "车内"],
  [/餐厅|餐廳/, "餐厅"],
  [/夫妻|夫妇|夫婦/, "夫妻"],
  [/日常/, "日常"],
  [/短剧|短劇/, "短剧"],
  [/第一人称|第一視角|\bPOV\b/i, "第一视角"],
  [/特写/, "特写"],
  [/(?<![a-z])cos(?:play)?(?![a-z])|コスプレ/i, "角色扮演"],
  [/办公室|辦公室/, "职场"],
  [/酒店|旅馆|旅館|宾馆/, "酒店"],
  [/完整版/, "完整版"],
  [/中文字幕/, "中文字幕"],
  [/直播/, "直播"],
  [/健身/, "健身"],
  [/户外|戶外/, "户外"],
  [/舞蹈|跳舞/, "舞蹈"],
];
export function classifyTags(row) {
  const manual = row.tagEdit != null;
  const raw = fromJson(row.tagEdit ?? row.tags, []);
  const result = new Map<string, { group: string; label: string; inferred: boolean }>();
  function add(group: string, label: string, inferred = false) {
    if (label && !result.has(group + "\n" + label))
      result.set(group + "\n" + label, { group, label, inferred });
  }
  for (const value of Array.isArray(raw) ? raw : []) {
    const text = String(value).normalize("NFKC").trim().replace(/^#+/, "").replace(/\s+/g, " ");
    if (!text) continue;
    if (/^(平台|厂牌|编号系列)·/.test(text)) {
      add("来源", text);
      continue;
    }
    const key = text.toLowerCase();
    const label = Object.hasOwn(aliases, key) ? aliases[key] : text;
    add(kinds.get(label) || "其他", label);
  }
  const content = () =>
    [...result.values()].some((v) => !["来源", "版本", "其他", "状态"].includes(v.group));
  const before = content();
  if (!manual) {
    const title = (row.title || "").normalize("NFKC").slice(0, 500);
    for (const label of matchWords(title)) add(kinds.get(label)!, label, true);
    for (const [pattern, label] of hints)
      if (pattern.test(title)) add(kinds.get(label)!, label, true);
  }
  const after = content();
  const duration = String(row.duration ?? fromJson(row.fields, {})?.duration ?? "").trim();
  const match = /^(?:(\d{1,3}):)?(\d{1,3}):([0-5]\d)$/.exec(duration);
  const seconds =
    match && (!match[1] || Number(match[2]) < 60)
      ? Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3])
      : 0;
  add(
    "时长",
    !seconds
      ? "时长未知"
      : seconds < 300
        ? "不足 5 分钟"
        : seconds < 900
          ? "5 至不足 15 分钟"
          : seconds < 1800
            ? "15 至不足 30 分钟"
            : seconds < 3600
              ? "30 至不足 60 分钟"
              : "60 分钟及以上",
  );
  add("状态", after ? "有内容标签" : "待补标签");
  if (!before && after) add("状态", "新增覆盖");
  if (manual) add("状态", "手动编辑");
  if ([...result.values()].some((t) => t.group === "其他")) add("状态", "待归类");
  return [...result.values()];
}

// A session-local derived index. Changes to the original tags invalidate only the affected row.
export function ensureTagIndex(db) {
  const conn = db.sql;
  conn.exec(`CREATE TEMP TABLE IF NOT EXISTS clean_labels(
    rid INTEGER,kind TEXT,label TEXT,PRIMARY KEY(rid,kind,label)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS temp.by_label ON clean_labels(kind,label,rid);
    CREATE TEMP TABLE IF NOT EXISTS clean_dirty(rid INTEGER PRIMARY KEY);
    CREATE TEMP TRIGGER IF NOT EXISTS clean_new AFTER INSERT ON main.catalog BEGIN
      INSERT OR IGNORE INTO clean_dirty VALUES(new.rowid); END;
    CREATE TEMP TRIGGER IF NOT EXISTS clean_edit AFTER UPDATE OF title,tags,tagEdit,fields ON main.catalog BEGIN
      INSERT OR IGNORE INTO clean_dirty VALUES(new.rowid); END;
    CREATE TEMP TRIGGER IF NOT EXISTS clean_delete AFTER DELETE ON main.catalog BEGIN
      DELETE FROM clean_labels WHERE rid=old.rowid; DELETE FROM clean_dirty WHERE rid=old.rowid; END;`);
  conn.transaction(() => {
    const first = !db.scalar("SELECT 1 FROM clean_labels LIMIT 1");
    const write = conn.prepare("INSERT INTO clean_labels VALUES(?,?,?)");
    if (!first) conn.exec("DELETE FROM clean_labels WHERE rid IN (SELECT rid FROM clean_dirty)");
    const rows = conn
      .prepare(
        "SELECT rowid AS rid,title,tags,tagEdit,json_extract(fields,'$.duration') AS duration FROM catalog" +
          (first ? "" : " WHERE rowid IN (SELECT rid FROM clean_dirty)"),
      )
      .all();
    for (const r of rows) for (const t of classifyTags(r)) write.run(r.rid, t.group, t.label);
    conn.exec("DELETE FROM clean_dirty");
  })();
}

export function rankingTags(row) {
  return classifyTags(row)
    .filter((t) => !["来源", "时长", "状态", "版本"].includes(t.group))
    .map((t) => t.label);
}

export function tagSummary(db, category: string) {
  ensureTagIndex(db);
  return db.all(
    `SELECT kind AS 'group',label,count(*) AS total FROM clean_labels
    ` +
      (category
        ? "WHERE rid IN (SELECT c.rowid FROM catalog c JOIN catalog_lists l ON l.url=c.url WHERE l.category=?)"
        : "") +
      " GROUP BY kind,label ORDER BY total DESC,label",
    category ? [category] : [],
  );
}
