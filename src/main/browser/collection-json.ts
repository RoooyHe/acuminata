import { z } from "zod";
import {
  canSavePage,
  maxCollections,
  maxPages,
  minSplit,
  maxSplit,
  type TabCollection,
} from "../../shared/tab-workspace.ts";
import { remapSplits } from "./split-layout.ts";

export const fileLimit = 16 * 1024 * 1024;
const name = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .regex(/^[^\r\n]+$/);
const page = z.strictObject({
  url: z.string().max(8192).refine(canSavePage),
  title: z.string().max(512),
  pinned: z.boolean().optional(),
  muted: z.boolean().optional(),
  group: name.optional(),
  folded: z.boolean().optional(),
});
const position = z.int().min(0).lt(maxPages);
const pair = z.strictObject({
  left: position,
  right: position,
  ratio: z.int().min(minSplit).max(maxSplit),
});
const entry = z
  .strictObject({
    name,
    savedAt: z.int().nonnegative().max(8640000000000000),
    active: position,
    pages: z.array(page).min(1).max(maxPages),
    splits: z
      .array(pair)
      .max(maxPages / 2)
      .default([]),
  })
  .refine(
    (e) =>
      e.active < e.pages.length &&
      remapSplits(e.splits, (i) => (i < e.pages.length ? i : undefined)).length === e.splits.length,
  );
const format = z.strictObject({
  format: z.literal("acuminata-tab-collections"),
  version: z.literal(1),
  collections: z.array(entry).min(1).max(maxCollections),
});

export function parseCollections(source: string): Omit<TabCollection, "id">[] {
  if (Buffer.byteLength(source) > fileLimit) throw new Error("集合文件不得超过 16 MB");
  try {
    const data = format.parse(JSON.parse(source.replace(/^\uFEFF/, "")));
    return data.collections;
  } catch {
    throw new Error("集合文件格式、网页地址或分屏信息无效，未导入任何集合");
  }
}
export function serializeCollections(entries: TabCollection[]) {
  const data = {
    format: "acuminata-tab-collections",
    version: 1,
    collections: entries.map(({ name, savedAt, active, pages, splits }) => ({
      name,
      savedAt,
      active,
      pages,
      splits,
    })),
  };
  if (!format.safeParse(data).success)
    throw new Error("请检查集合中的名称和网址，网址最长为 8192 个字符");
  const result = JSON.stringify(data, null, 2);
  if (Buffer.byteLength(result) > fileLimit) throw new Error("导出内容超过 16 MB，请逐个导出集合");
  return result;
}
