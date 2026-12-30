// Drizzle 表定义：库里每张表长什么样，只写这一处。
//
// 建表走 `drizzle/` 下的迁移（drizzle-kit generate，改了这里就跑一次），
// 启动时由 `db.migrate()` 应用——没有手写 DDL，也没有补列的 ALTER。
// 驱动是 better-sqlite3（原生模块，自带 FTS5）；Drizzle 走 `drizzle-orm/better-sqlite3`。

import { sqliteTable, text, integer, real, primaryKey, index } from "drizzle-orm/sqlite-core";
import type { Highlight } from "../shared/reading-list.ts";

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

export const watchlist = sqliteTable("watchlist", {
  domain: text("domain").primaryKey(),
  label: text("label").notNull().default(""),
  color: text("color").notNull().default("#5b8dee"),
  regexFilter: text("regexFilter").default(""),
  regexTarget: text("regexTarget").default("url"),
});

export const records = sqliteTable(
  "records",
  {
    id: text("id").primaryKey(),
    url: text("url").notNull(),
    title: text("title").notNull().default(""),
    domain: text("domain").notNull(),
    matchedRule: text("matchedRule").notNull(),
    tabId: integer("tabId").notNull().default(0),
    timestamp: integer("timestamp").notNull(),
    pinned: integer("pinned").default(0),
    score: integer("score"),
    rating: integer("rating").default(0),
    createdAt: integer("createdAt"),
    updatedAt: integer("updatedAt"),
    favIconUrl: text("favIconUrl").default(""),
    description: text("description").default(""),
    ogImage: text("ogImage").default(""),
    dwellTime: integer("dwellTime").default(0),
    workId: text("workId"),
    edition: text("edition").default(""),
    pageSignature: text("pageSignature").default("[]"),
    pageFields: text("pageFields").default("{}"),
    site: text("site"),
  },
  (t) => [
    index("idx_records_ts").on(t.timestamp),
    index("idx_records_mr").on(t.matchedRule),
    index("idx_records_dedup").on(t.url, t.tabId, t.timestamp),
    index("idx_records_work").on(t.workId),
    index("idx_records_site").on(t.site),
  ],
);

export const works = sqliteTable("works", {
  id: text("id").primaryKey(),
  title: text("title").notNull().default(""),
  score: integer("score").notNull().default(0),
  firstSeen: integer("firstSeen").notNull(),
  createdAt: integer("createdAt").notNull(),
  updatedAt: integer("updatedAt"),
});

export const workKeys = sqliteTable(
  "work_keys",
  {
    workId: text("workId").notNull(),
    kind: text("kind").notNull(),
    value: text("value").notNull(),
    confidence: text("confidence").notNull().default("medium"),
    createdAt: integer("createdAt").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.value] }), index("idx_wk_work").on(t.workId)],
);

export const localCopies = sqliteTable(
  "local_copies",
  {
    kind: text("kind").notNull(),
    value: text("value").notNull(),
    sourceUrl: text("sourceUrl").notNull(),
    directory: text("directory").notNull(),
    createdAt: integer("createdAt").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.value] })],
);

export const workAmbiguities = sqliteTable(
  "work_ambiguities",
  {
    workA: text("workA").notNull(),
    workB: text("workB").notNull(),
    kind: text("kind").notNull(),
    value: text("value").notNull(),
    createdAt: integer("createdAt").notNull(),
  },
  (t) => [primaryKey({ columns: [t.workA, t.workB, t.kind, t.value] })],
);

export const candidates = sqliteTable(
  "candidates",
  {
    id: text("id").primaryKey(),
    url: text("url").notNull().unique(),
    title: text("title").notNull().default(""),
    domain: text("domain").notNull(),
    matchedRule: text("matchedRule").notNull(),
    groupLabel: text("groupLabel").notNull(),
    adapterFile: text("adapterFile").notNull().default(""),
    listName: text("listName").notNull().default(""),
    fields: text("fields").notNull().default("{}"),
    createdAt: integer("createdAt").notNull(),
    updatedAt: integer("updatedAt").notNull(),
  },
  (t) => [
    index("idx_candidates_rule").on(t.matchedRule),
    index("idx_candidates_created").on(t.createdAt),
  ],
);

export const recommendations = sqliteTable("recommendations", {
  id: text("id").primaryKey(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  domain: text("domain").notNull(),
  groupLabel: text("groupLabel").notNull(),
  reason: text("reason"),
  score: integer("score").notNull().default(0),
  status: integer("status").default(0),
  createdAt: integer("createdAt").notNull(),
});

// agent_* 这几张表的属性名跟列名一样（snake_case）：读出来的行要给
// 提示词与界面按列名用，改成驼峰会连带改一片调用方。
export const agentConversations = sqliteTable("agent_conversations", {
  id: text("id").primaryKey(),
  type: text("type").notNull().default("analysis"),
  summary: text("summary").default(""),
  system_prompt: text("system_prompt").default(""),
  created_at: integer("created_at").notNull(),
  completed_at: integer("completed_at"),
});

export const agentMessages = sqliteTable(
  "agent_messages",
  {
    id: text("id").primaryKey(),
    conversation_id: text("conversation_id").notNull(),
    round: integer("round").notNull().default(0),
    role: text("role").notNull(),
    content: text("content").default(""),
    tool_calls: text("tool_calls"),
    tool_call_id: text("tool_call_id"),
    created_at: integer("created_at").notNull(),
  },
  (t) => [index("idx_am_conv").on(t.conversation_id)],
);

export const agentMemories = sqliteTable(
  "agent_memories",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    key: text("key").default(""),
    value: text("value").default(""),
    weight: real("weight").default(0.5),
    source_conversation_id: text("source_conversation_id"),
    source_reflection: text("source_reflection"),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (t) => [index("idx_amm_type").on(t.type)],
);

export const agentPendingActions = sqliteTable("agent_pending_actions", {
  id: text("id").primaryKey(),
  conversation_id: text("conversation_id").notNull(),
  tool_name: text("tool_name").notNull(),
  args: text("args").notNull().default("{}"),
  reason: text("reason").default(""),
  status: text("status").notNull().default("pending"),
  created_at: integer("created_at").notNull(),
  resolved_at: integer("resolved_at"),
});

/** 能力授权：谁（agent / plugin:<id>）能用什么能力、范围多大、到什么时候。 */
export const permissions = sqliteTable("permissions", {
  id: text("id").primaryKey(),
  subject: text("subject").notNull(),
  capability: text("capability").notNull(),
  /** 范围：null = 不限；否则是标签页 id / 域名这类具体值。 */
  scope: text("scope"),
  grantedAt: integer("grantedAt").notNull(),
  /** null = 持久授权；否则是到期时间戳（单次 / 会话授权用它）。 */
  expiresAt: integer("expiresAt"),
});

/** 审计：每次能力调用一条，被拒的也留。 */
export const auditLog = sqliteTable("audit_log", {
  id: text("id").primaryKey(),
  timestamp: integer("timestamp").notNull(),
  subject: text("subject").notNull(),
  capability: text("capability").notNull(),
  tool: text("tool").notNull(),
  args: text("args").notNull().default("{}"),
  outcome: text("outcome").notNull(),
  /** 结果指纹：这次调用返回了哪一版数据。不存内容本身，只存哈希与字节数。 */
  resultHash: text("resultHash"),
  resultBytes: integer("resultBytes"),
});

/** 书签：地址 + 标题 + 所属文件夹（folder 为空 = 书签栏）。 */
export const bookmarks = sqliteTable("bookmarks", {
  id: text("id").primaryKey(),
  url: text("url").notNull(),
  title: text("title").notNull().default(""),
  folder: text("folder").notNull().default(""),
  createdAt: integer("createdAt").notNull(),
});

// 每个用户有独立数据库。只保存用户主动选择的可见正文，不参与作品归属。
export const readingArticles = sqliteTable(
  "reading_articles",
  {
    id: text("id").primaryKey(),
    url: text("url").notNull().unique(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    truncated: integer("truncated", { mode: "boolean" }).notNull(),
    savedAt: integer("savedAt").notNull(),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    progress: integer("progress").notNull().default(0),
    note: text("note").notNull().default(""),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull().default([]),
    highlights: text("highlights", { mode: "json" }).$type<Highlight[]>().notNull().default([]),
  },
  (t) => [index("idx_reading_saved").on(t.savedAt)],
);

/** 下载：站点页触发的下载任务（进行中 / 完成 / 失败）。 */
export const downloads = sqliteTable("downloads", {
  id: text("id").primaryKey(),
  source: text("source").notNull().default("unknown"),
  url: text("url").notNull(),
  filename: text("filename").notNull().default(""),
  savePath: text("savePath").notNull().default(""),
  totalBytes: integer("totalBytes").notNull().default(0),
  receivedBytes: integer("receivedBytes").notNull().default(0),
  /** in-progress / completed / failed / cancelled */
  state: text("state").notNull().default("in-progress"),
  profileId: text("profileId").notNull().default("default"),
  startedAt: integer("startedAt").notNull(),
  finishedAt: integer("finishedAt"),
});

/** 浏览器 Profile：一个 Profile 一份 Session（partition），Cookie 与存储互不相通。 */
export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** Session partition；`persist:acuminata-<id>`。 */
  partition: text("partition").notNull(),
  createdAt: integer("createdAt").notNull(),
});

// A catalog entry survives removal from the recommendation pool.
export const catalog = sqliteTable(
  "catalog",
  {
    identity: text("identity").unique(),
    rating: integer("rating").notNull().default(0),
    authors: text("authors").notNull().default("[]"),
    tags: text("tags").notNull().default("[]"),
    authorEdit: text("authorEdit"),
    tagEdit: text("tagEdit"),
    evidence: text("evidence").notNull().default("{}"),
    url: text("url").primaryKey(),
    domain: text("domain").notNull(),
    title: text("title").notNull(),
    fields: text("fields").notNull(),
    updatedAt: integer("updatedAt").notNull(),
  },
  (t) => [index("idx_catalog_updated").on(t.updatedAt), index("idx_catalog_rating").on(t.rating)],
);

export const catalogLists = sqliteTable(
  "catalog_lists",
  {
    url: text("url").notNull(),
    category: text("category").notNull(),
    updatedAt: integer("updatedAt").notNull().default(0),
  },
  (t) => [
    index("idx_category_page").on(t.category, t.updatedAt, t.url),
    primaryKey({ columns: [t.url, t.category] }),
    index("idx_catalog_category").on(t.category),
  ],
);

export const watchStates = sqliteTable(
  "watch_states",
  {
    automatic: text("automatic").notNull().default("未看"),
    identity: text("identity").notNull(),
    profile: text("profile").notNull(),
    status: text("status").notNull(),
    manual: integer("manual").notNull().default(0),
    updatedAt: integer("updatedAt").notNull(),
  },
  (t) => [primaryKey({ columns: [t.identity, t.profile] })],
);

// Queue is scoped to the installed 1wck package. No copy of personal data.
export const metadataJobs = sqliteTable(
  "metadata_jobs",
  {
    url: text("url").primaryKey(),
    token: text("token"),
    readyDomain: text("readyDomain"),
    done: integer("done").notNull().default(0),
  },
  (t) => [
    index("idx_metadata_token").on(t.token),
    index("idx_metadata_done").on(t.done),
    index("idx_metadata_ready").on(t.readyDomain, t.done),
  ],
);
export const schema = {
  metadataJobs,
  watchStates,
  catalog,
  catalogLists,
  settings,
  watchlist,
  records,
  works,
  workKeys,
  localCopies,
  workAmbiguities,
  candidates,
  recommendations,
  agentConversations,
  agentMessages,
  agentMemories,
  agentPendingActions,
  permissions,
  auditLog,
  bookmarks,
  readingArticles,
  downloads,
  profiles,
};
