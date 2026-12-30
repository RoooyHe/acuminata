import { z } from "zod";
import { canSavePage } from "../../shared/tab-workspace.ts";
import {
  maxHighlights,
  maxNoteLength,
  maxReadingEntries,
  maxTags,
  type ReadingEntry,
} from "../../shared/reading-list.ts";

export const archiveBytes = 32 * 1024 * 1024;
// 先检查数组长度，再逐项解析，避免为超长的无效数组生成大量错误信息。
function boundedArray<T extends z.ZodType>(item: T, limit: number) {
  return z
    .custom<unknown[]>((values) => Array.isArray(values) && values.length <= limit)
    .pipe(z.array(item));
}
export const readingTag = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[^,，、\r\n]+$/);
const entrySchema = z
  .strictObject({
    url: z.string().max(8192).refine(canSavePage),
    title: z.string().max(8192),
    body: z
      .string()
      .max(60000)
      .refine((s) => !!s.trim()),
    truncated: z.boolean(),
    savedAt: z.int().min(0).max(8640000000000000),
    done: z.boolean(),
    progress: z.int().min(0).max(10000),
    note: z.string().max(maxNoteLength),
    tags: boundedArray(readingTag, maxTags).refine((tags) => new Set(tags).size === tags.length),
    highlights: boundedArray(
      z.strictObject({ start: z.int().nonnegative(), end: z.int().positive() }),
      maxHighlights,
    ),
  })
  .refine(({ highlights, body }) =>
    highlights.every(
      ({ start, end }, i) =>
        start < end &&
        end <= body.length &&
        (!i || highlights[i - 1].end <= start) &&
        !!body.slice(start, end).trim(),
    ),
  );
const envelope = z.strictObject({
  format: z.literal("acuminata.reading"),
  version: z.literal(1),
  articles: boundedArray(z.unknown(), maxReadingEntries).refine((entries) => entries.length > 0),
});

export function parseReadingArchive(text: string): ReadingEntry[] {
  if (Buffer.byteLength(text) > archiveBytes) throw new Error("请使用 32 MB 以内的稍后读备份");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("无法解析稍后读备份");
  }
  const data = envelope.safeParse(parsed);
  if (!data.success) throw new Error("请使用有效的稍后读备份，最多 2,000 篇");
  return data.data.articles.map((value, i) => {
    const entry = entrySchema.safeParse(value);
    if (!entry.success) throw new Error("备份中的第 " + (i + 1) + " 篇文章无效，未导入任何文章");
    return entry.data;
  });
}

export function serializeReadingArchive(entries: Iterable<ReadingEntry>) {
  const parts = ['{"format":"acuminata.reading","version":1,"articles":['];
  let bytes = Buffer.byteLength(parts[0]) + 2;
  let count = 0;
  for (const entry of entries) {
    const row = (count ? "," : "") + JSON.stringify(entry);
    bytes += Buffer.byteLength(row);
    if (++count > maxReadingEntries || bytes > archiveBytes)
      throw new Error("备份超过 2,000 篇或 32 MB，请分批选择导出");
    parts.push(row);
  }
  if (!count) throw new Error("没有可导出的文章");
  parts.push("]}");
  return { text: parts.join(""), count };
}
