import { terms } from "./recognition.ts";

// Source-specific conventions learned from list pages. Never promote a handle,
// distributor, code prefix or a trailing cast name to a verified author.
export function siteHints(raw: string, domestic = false) {
  const title = String(raw || "")
    .normalize("NFKC")
    .trim()
    .slice(0, 500);
  const tags: string[] = [];
  let author = "",
    source = "";
  const handle = title.match(/^(myfans|pding)[^-－]{0,32}[-－]([a-z0-9_][a-z0-9_.]{1,39})[-－]/i);
  if (handle && /[a-z]/i.test(handle[2])) {
    author = handle[2];
    source = "平台账号待确认";
    tags.push("平台·" + handle[1].toLowerCase());
  }
  const brand =
    title.match(/^([A-Z][A-Z0-9]{1,28}?)20\d{2}-(?:0[1-9]|1[012])-(?:0[1-9]|[12]\d|3[01])-/i) ||
    title.match(/^(pacopacomama|japanhdv|heyzo)-\d{3,}(?:_\d+)?[-\s]/i);
  if (brand) tags.push("厂牌·" + brand[1].toUpperCase());
  const code = title.match(
    /^(?:新版破解|中文字幕|中字)?(FC2PPV|[A-Z]{2,9}|H\d{4})[-_](\d{3,8})(?!\d)/i,
  );
  if (code && !brand) tags.push("编号系列·" + code[1].toUpperCase());
  const rules: [RegExp, string][] = [
    [/旅馆|旅館|酒店|ホテル|宾馆|民宿/, "酒店"],
    [/厨房|廚房|キッチン/, "厨房"],
    [/聖誕|圣诞|クリスマス/, "圣诞"],
    [/办公室|上司|同事|秘書|秘书|オフィス|職場|职场/, "职场"],
    [/模特|モデル/, "模特"],
    [/美容|エステ/, "美容"],
    [/情侣|情侶|カップル/, "情侣"],
    [/偶像|アイドル/, "偶像"],
    [/运动|運動|スポーツ/, "运动"],
    [/摄影|写真撮影|拍摄|撮影会/, "摄影"],
    [/护士|看護師|ナース/, "护士"],
    [/約會|约会|デート/, "约会"],
    [/女仆|女僕|メイド/, "女仆"],
    [/泳装|水着/, "泳装"],
    [/家庭|家族/, "家庭"],
    [/按摩|マッサージ/, "按摩"],
    [/眼镜|眼鏡|メガネ/, "眼镜"],
    [/电车|電車|地铁|地下鉄/, "轨道交通"],
    [/车内|車内/, "车内"],
    [/瑜伽|ヨガ/, "瑜伽"],
    [
      /(?:\bvol\.?\s*\d|第[零〇一二三四五六七八九十百\d]+[集話话部季]|其[一二三四五六七八九十])/i,
      "分集",
    ],
    [/动漫|動畫|アニメ|动画/, "动画"],
    [/中文字幕|中字|中文字幕版/, "中文字幕"],
    [/コスプレ|cosplay|角色扮演/i, "角色扮演"],
    [/インタビュー|采访|訪談|访谈/, "访谈"],
    [/旅行|旅拍|旅游|旅遊|温泉|溫泉/, "旅行"],
    [/露营|キャンプ|露營/, "露营"],
    [/健身|ジム|フィットネス/, "健身"],
    [/户外|戶外|屋外/, "户外"],
    [/オフィス|办公室|辦公室|職場|职场/, "职场"],
    [/カフェ|咖啡店|咖啡厅/, "咖啡店"],
    [/制服|ユニフォーム/, "制服"],
    [/婚礼|婚禮|結婚式|ウェディング/, "婚礼"],
    [/海辺|海水浴|海边|海邊|沙滩|ビーチ/, "海边"],
    [/泳池|プール/, "泳池"],
    [/直播|生配信|直播放送/, "直播"],
    [/自拍|自撮り/, "自拍"],
    [/舞蹈|ダンス|跳舞/, "舞蹈"],
    [/剧情|劇情|ドラマ/, "剧情"],
    [/幕后|花絮|メイキング/, "花絮"],
    [/露天風呂|温泉|溫泉/, "温泉"],
    [/合集|総集編|精選集|精选集/, "合集"],
    [/第一视角|主観映像|\bPOV\b/i, "第一视角"],
  ];
  for (const [pattern, tag] of rules) if (pattern.test(title)) tags.push(tag);
  const suffix =
    domestic && !author && !code && !brand
      ? title.match(/^[^-]{4,100}[-－]\s*([\p{L}\p{N}_]{2,20})$/u)?.[1]
      : "";
  const token =
    suffix &&
    /\p{L}/u.test(suffix) &&
    !/^(?:上集|下集|上篇|下篇|字幕版|完整版|高清|全集|中字|[0-9]+[Kp]|HD|第?.{0,3}[集部季]|合集|未完待续)$/i.test(
      suffix,
    )
      ? suffix
      : "";
  return { author, source, tags: terms(tags), token };
}

export function verifiedSuggestion(title: string, item: any) {
  const text = title.normalize("NFKC");
  const valid = (value: unknown, max: number) => {
    if (typeof value !== "string") return "";
    const s = value.normalize("NFKC").trim();
    return s.length >= 2 &&
      s.length <= max &&
      text.includes(s) &&
      /^[\p{L}\p{N}_· ]+$/u.test(s) &&
      /\p{L}/u.test(s)
      ? s
      : "";
  };
  const author = valid(item?.author, 32);
  // Suggestions need a credit cue, not merely a person's name in the text.
  const pos = author ? text.indexOf(author) : -1;
  const allowed =
    pos >= 0 &&
    /(?:作者|创作者|制作人|原作|作画|导演|\bauthor|\bcreator|\bby|@)\s*[:：]?\s*$/iu.test(
      text.slice(0, pos),
    );
  const tags = terms(
    (Array.isArray(item?.tags) ? item.tags : [])
      .map((t) => valid(t, 12))
      .filter((t) => t && t !== author && t !== text && !/^[a-z]*\d+$/i.test(t)),
  ).slice(0, 5);
  return { author: allowed ? author : "", tags };
}
