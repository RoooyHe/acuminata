import { z } from "zod";
import { tabActions } from "../../shared/tab-command.ts";
import { resultTargets } from "../../shared/browser-search.ts";
import {
  maxNoteLength,
  maxTags,
  readingFilters,
  readingOrders,
  readingPageSize,
} from "../../shared/reading-list.ts";
import { readingTag } from "../browser/reading-archive.ts";
import { canSavePage } from "../../shared/tab-workspace.ts";
import { minSplit, maxSplit, maxPages } from "../../shared/tab-workspace.ts";
import { preferencesSchema } from "../browser/preferences.ts";
import { dataKinds } from "../../shared/browser-privacy.ts";
import type { InvokeChannel } from "./transport.ts";
const groupName = z
  .string()
  .trim()
  .max(40)
  .regex(/^[^\r\n]*$/);
const requiredName = groupName.min(1);
const tabIds = z.array(z.number().int().positive()).min(1).max(1000);
const indices = z.array(z.int().min(0).lt(maxPages)).min(1).max(maxPages);
const revision = z.int().nonnegative();
const readingIds = z
  .array(z.uuid())
  .min(1)
  .max(readingPageSize)
  .refine((ids) => new Set(ids).size === ids.length);
// IPC 入参校验：每个带参数的通道一条 zod 元组 schema。
// 校验失败算调用方的错（INVALID_ARG），不是内部错误——渲染层可以据此提示用户。
const ARG_SCHEMAS = {
  "reading:save": z.tuple([
    z.string().min(1),
    z.int().positive(),
    z.string().max(8192).refine(canSavePage),
  ]),
  "reading:list": z.tuple([
    z.string().min(1),
    z.strictObject({
      filter: z.enum(readingFilters),
      tag: readingTag.optional(),
      order: z.enum(readingOrders).optional(),
      search: z.string().max(256),
      page: z.int().min(0).max(1000000),
    }),
  ]),
  "reading:refresh": z.tuple([
    z.string().min(1),
    z.int().positive(),
    z.string().max(8192).refine(canSavePage),
    z.uuid(),
  ]),
  "reading:batch": z.tuple([
    z.string().min(1),
    readingIds,
    z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("done"), value: z.boolean() }),
      z.strictObject({ type: z.enum(["tag", "untag"]), tag: readingTag }),
      z.strictObject({ type: z.literal("remove") }),
    ]),
  ]),
  "reading:archive": z.tuple([
    z.string().min(1),
    z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("export"), ids: readingIds.optional() }),
      z.strictObject({ type: z.literal("import") }),
    ]),
  ]),
  "reading:get": z.tuple([z.string().min(1), z.uuid()]),
  "reading:export": z.tuple([z.string().min(1), z.uuid()]),
  "reading:edit": z.tuple([
    z.string().min(1),
    z.uuid(),
    z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("done"), value: z.boolean() }),
      z.strictObject({ type: z.literal("progress"), value: z.int().min(0).max(10000) }),
      z.strictObject({
        type: z.literal("annotate"),
        note: z.string().max(maxNoteLength),
        tags: z.array(readingTag).max(maxTags),
      }),
      z.strictObject({
        type: z.enum(["highlight", "unhighlight"]),
        start: z.int().min(0).max(59999),
        end: z.int().min(1).max(60000),
      }),
      z.strictObject({ type: z.literal("remove") }),
    ]),
  ]),
  "logins:list": z.tuple([z.string().min(1)]),
  "logins:save": z.tuple([
    z.string().min(1),
    z.url({ protocol: /^https$/ }),
    z.string().trim().min(1).max(256),
    z.string().min(1).max(4096),
  ]),
  "logins:remove": z.tuple([z.string().min(1), z.uuid()]),
  "logins:fill": z.tuple([z.string().min(1), z.uuid(), z.number().int().positive()]),
  "desktop:action": z.tuple([z.enum(["defaults", "check"])]),
  "browser:permissions": z.tuple([z.string().min(1)]),
  "browser:memory": z.tuple([z.string().min(1)]),
  "browser:permission:reset": z.tuple([
    z.string().min(1),
    z.url({ protocol: /^https$/ }),
    z.enum(["audio", "video", "geolocation", "notifications"]),
  ]),
  "browser:data:clear": z
    .tuple([
      z.string().min(1),
      z.enum(dataKinds),
      z.literal([0, 1, 24, 168]),
      z.url({ protocol: /^https?$/ }).optional(),
    ])
    .refine(([, kind, hours]) => kind === "history" || hours === 0),
  "browser:tab:activate": z.tuple([z.number().int()]),
  "browser:collections:list": z.tuple([z.string().min(1)]),
  "browser:collections:file": z.tuple([
    z.string().min(1),
    z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("import") }),
      z.strictObject({ type: z.literal("export"), id: z.uuid().optional() }),
    ]),
  ]),
  "browser:tabs:organize": z.tuple([
    z.string().min(1),
    z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("group"), ids: tabIds, name: groupName }),
      z.strictObject({ type: z.literal("fold"), group: requiredName }),
      z.strictObject({ type: z.literal("renameGroup"), group: requiredName, name: groupName }),
      z.strictObject({ type: z.literal("close"), ids: tabIds }),
      z.strictObject({ type: z.literal("save"), ids: tabIds, name: requiredName }),
      z.strictObject({ type: z.literal("rename"), id: z.uuid(), name: requiredName }),
      z.strictObject({
        type: z.literal("restore"),
        id: z.uuid(),
        indices: indices.optional(),
        revision: revision.optional(),
      }),
      z.strictObject({ type: z.literal("append"), id: z.uuid(), ids: tabIds, revision }),
      z.strictObject({ type: z.literal("removePages"), id: z.uuid(), indices, revision }),
      z.strictObject({ type: z.literal("delete"), id: z.uuid() }),
    ]),
  ]),
  "browser:tab:close": z.tuple([z.number().int()]),
  "browser:preferences:set": z.tuple([z.string().min(1), preferencesSchema]),
  "downloads:control": z.tuple([
    z.string().min(1),
    z.string().min(1),
    z.enum(["pause", "resume", "cancel", "retry"]),
  ]),
  "browser:tab:command": z.tuple([
    z.number().int().positive(),
    z.discriminatedUnion("type", [
      z.strictObject({ type: z.enum(tabActions) }),
      z.strictObject({
        type: z.literal("translate"),
        language: z.enum(["简体中文", "English", "日本語", "한국어"]),
      }),
      z.strictObject({ type: z.literal("move"), target: z.number().int().positive() }),
      z.strictObject({
        type: z.literal("resizeSplit"),
        ratio: z.int().min(minSplit).max(maxSplit),
      }),
      z.strictObject({
        type: z.literal("find"),
        text: z.string().max(1024),
        direction: z.enum(["previous", "next"]).optional(),
      }),
    ]),
  ]),
  "browser:navigate": z.tuple([z.string().min(1)]),
  "browser:result:open": z.tuple([
    z.string().min(1),
    z.int().positive(),
    z.string().max(8192).refine(canSavePage),
    z.enum(resultTargets),
  ]),
  "browser:action": z.tuple([z.string().min(1)]),
  "browser:mode:set": z.tuple([z.enum(["browser", "settings"])]),
  "records:page": z.tuple([
    z.number().int().min(1),
    z.number().int().min(1),
    z.string(),
    z.string().optional(),
  ]),
  "works:page": z.tuple([z.number().int().min(1), z.number().int().min(1), z.unknown().optional()]),
  "works:detail": z.tuple([z.string().min(1)]),
  "works:save-local-copy": z.tuple([z.string().min(1)]),
  "works:unattributed": z.tuple([
    z.number().int().min(1),
    z.number().int().min(1),
    z.string().optional(),
  ]),
  "records:delete": z.tuple([z.array(z.string())]),
  "records:pin": z.tuple([z.string().min(1), z.boolean(), z.number().nullable()]),
  "rating-overlay:rate": z.tuple([
    z.number().int(),
    z.string().min(1),
    z.number().int().min(1).max(5),
  ]),
  "records:rating": z.tuple([z.string().min(1), z.number()]),
  "records:open-url": z.tuple([z.string().min(1)]),
  "adapters:load": z.tuple([z.string(), z.string().optional()]),
  "adapters:read": z.tuple([z.string().min(1)]),
  "adapters:save": z.tuple([z.string().min(1), z.string()]),
  "adapters:set-enabled": z.tuple([z.string().min(1), z.boolean()]),
  "adapters:remove": z.tuple([z.string().min(1)]),
  "watchlist:add": z.tuple([z.record(z.string(), z.unknown())]),
  "watchlist:remove": z.tuple([z.string().min(1)]),
  "settings:set-enabled": z.tuple([z.boolean()]),
  "settings:save-bounds": z.tuple([z.record(z.string(), z.unknown())]),
  "locale:set": z.tuple([z.string().min(1)]),
  "ai:config:set": z.tuple([z.record(z.string(), z.unknown())]),
  "candidates:fetch": z.tuple([]).or(z.tuple([z.boolean()])),
  "catalog:metadata": z.union([
    z.tuple([z.enum(["status", "pause", "tagsStatus", "tagsStart", "tagsOnce", "tagsPause"])]),
    z.tuple([z.enum(["start", "once"]), z.string().length(64)]),
  ]),
  "catalog:control": z.union([
    z.tuple([z.literal("scope"), z.string().min(1).max(256)]),
    z.tuple([z.literal("upgrade"), z.string().max(100000)]),
    z.tuple([z.enum(["status", "start", "pause", "check", "retry"])]),
    z.tuple([z.literal("switch"), z.string().min(3).max(253)]),
  ]),
  "catalog:edit": z.tuple([
    z.string().min(1).max(8192),
    z
      .object({
        rating: z.number().int().min(0).max(5).optional(),
        status: z.enum(["未看", "已打开", "观看中", "已看完", "自动"]).optional(),
        authors: z.array(z.string().trim().min(1).max(64)).max(32).nullable().optional(),
        tags: z.array(z.string().trim().min(1).max(64)).max(32).nullable().optional(),
      })
      .strict(),
  ]),
  "catalog:page": z.tuple([
    z.object({
      page: z.number().int().min(1).max(1000000),
      category: z.string().max(256),
      search: z.string().max(256),
      status: z.string().max(8).optional(),
      rating: z.number().int().min(-1).max(5).optional(),
      author: z.string().max(64).optional(),
      tag: z.string().max(64).optional(),
      quality: z.string().max(12).optional(),
      clean: z.boolean().optional(),
      facets: z
        .array(z.object({ group: z.string().max(24), label: z.string().max(256) }))
        .max(12)
        .optional(),
    }),
  ]),
  "candidates:remove": z.tuple([z.string().min(1)]),
  "recommendations:rank": z.tuple([z.unknown().optional()]),
  "recommendations:reject": z.tuple([z.string().min(1)]),
  "recommendations:accept": z.tuple([z.string().min(1)]),
  "agent:dismiss": z.tuple([z.array(z.string())]),
  "works:backfill": z.tuple([z.string().optional()]),
  "works:reparse": z.tuple([z.string().optional()]),
  "tasks:cancel": z.tuple([z.string().min(1)]),
  "bookmarks:list": z.tuple([z.string().optional()]),
  "bookmarks:file": z.tuple([z.string().min(1), z.enum(["import", "export"])]),
  "bookmarks:update": z.tuple([
    z.string().min(1),
    z.string().trim().max(1024),
    z
      .string()
      .trim()
      .max(512)
      .transform((path) =>
        path
          .split("/")
          .map((s) => s.trim())
          .filter(Boolean)
          .join("/"),
      )
      .refine((path) => path.split("/").length <= 32),
  ]),
  "bookmarks:add": z.tuple([z.string().min(1), z.string().optional(), z.string().optional()]),
  "bookmarks:remove": z.tuple([z.string().min(1)]),
  "bookmarks:find": z.tuple([z.string()]),
  "downloads:list": z.tuple([z.number().int().positive().optional()]),
  "downloads:search": z.tuple([
    z.string().min(1),
    z.string().max(256),
    z.int().min(0).max(1000000),
  ]),
  "downloads:remove": z.tuple([z.string().min(1)]),
  "downloads:reveal": z.tuple([z.string().min(1)]),
  "profiles:create": z.tuple([z.string().min(1)]),
  "profiles:remove": z.tuple([z.string().min(1)]),
  "profiles:switch": z.tuple([z.string().min(1)]),
  "clash:load": z.tuple([z.string().min(1)]),
  "clash:select": z.tuple([z.string().min(1)]),
  "clash:core": z.tuple([z.string()]),
  "gateway:grants": z.tuple([z.string().optional()]),
  "gateway:grant": z.tuple([
    z.string().min(1),
    z.string().min(1),
    z.string().optional(),
    z.number().int().positive().optional(),
  ]),
  "gateway:revoke": z.tuple([z.string().min(1)]),
  "gateway:audit": z.tuple([z.number().int().positive().optional()]),
} satisfies Partial<Record<InvokeChannel, z.ZodType>>;

export function parseArguments(channel: InvokeChannel, args: unknown[]) {
  const schema: z.ZodType<unknown[]> | undefined = ARG_SCHEMAS[channel];
  return schema ? schema.parse(args) : args;
}
