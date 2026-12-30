// Only explicit credits identify creators. A cast list, publisher or SEO title is not a credit.
export function terms(input: unknown): string[] {
  const parts = (Array.isArray(input) ? input : [input])
    .filter((v): v is string => typeof v === "string")
    .flatMap((v) => v.split(/[,，、;；|\n]/u))
    .map((v) => v.trim().replace(/^#+/, "").trim())
    .filter((v) => v.length > 0 && v.length <= 64 && !/https?:\/\//i.test(v));
  return [...new Set(parts)].slice(0, 32);
}
export function recognize(title: string, data: any = {}) {
  const text = String(title || "").slice(0, 500);
  let authors = terms(data.authors ?? data.author);
  let tags = terms(data.tags ?? data.tag);
  let authorSource = authors.length ? "页面署名" : "";
  let tagSource = tags.length ? "页面标签" : "";
  if (!authors.length) {
    const credit = text.match(
      /(?:^|[\s【[(（|])(?:作者|创作者|制作人|出品人|author|creator)\s*[:：]\s*([^】\])）|#\n]{1,64})(?=$|[】\])）|#\n])/iu,
    );
    if (credit) {
      authors = terms(credit[1]);
      authorSource = "标题署名";
    }
  }
  if (!authors.length && data.creditHint) {
    authors = terms(data.creditHint);
    if (authors.length) authorSource = "尾部署名待确认";
  }
  if (!tags.length) {
    const explicit = [
      ...text.matchAll(/(?:^|[\s【[(（|])(?:标签|tags?)\s*[:：]\s*([^】\])）|#\n]{1,120})/giu),
    ].map((m) => m[1]);
    const hashes = [...text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]{1,32})/gu)].map((m) => m[1]);
    tags = terms([...explicit, ...hashes]);
    if (tags.length) tagSource = "标题标签";
  }
  if (!tags.length) {
    tags = terms(
      [...text.matchAll(/【([^】]{2,16})】/gu)]
        .map((m) => m[1])
        .filter((t) => !/[：:]/.test(t) && !authors.includes(t)),
    );
    const hints =
      text.match(
        /中文字幕|中字|双语字幕|字幕版|纪录片|短片|动画|动漫|动漫剧情|合集|完整版|预告片|花絮|访谈|旅拍|写真|直播|原创|高清|超清|[48]K|1080[Pp]|VR|ASMR|Vlog|COSPLAY/gi,
      ) || [];
    tags = terms([...tags, ...hints.map((t) => (t === "中字" ? "中文字幕" : t.toUpperCase()))]);
    if (tags.length) tagSource = "标题推测";
  }
  return { authors, tags, authorSource, tagSource };
}

// On selected lists, a repeated short suffix is only a review suggestion.
export function markCreditHints(entries: any[]) {
  const groups = new Map<string, any[]>();
  for (const entry of entries) {
    const match = String(entry.title || "")
      .trim()
      .match(/^([^-]{5,100})\s*[-－]\s*([\p{L}\p{N}_]{2,16})$/u);
    if (
      !match ||
      !/\p{L}/u.test(match[2]) ||
      /^(?:第?\d+|4K|HD|[0-9]+[Pp]|全集|高清|合集|字幕版|上集|下集|完整版|中字|未完待续)$/i.test(
        match[2],
      )
    )
      continue;
    const key = match[2];
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
  }
  for (const [name, items] of groups)
    if (new Set(items.map((e) => e.title)).size > 1)
      for (const item of items) item.creditHint = name;
}
