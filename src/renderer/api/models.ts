import type { HistoryRecord } from "../../shared/types";
export interface BookmarkRow {
  id: string;
  url: string;
  title: string;
  folder: string;
  createdAt: number;
}

export interface DownloadRow {
  source: string;
  paused?: boolean;
  controllable?: boolean;
  retryable?: boolean;
  id: string;
  url: string;
  filename: string;
  savePath: string;
  totalBytes: number;
  receivedBytes: number;
  state: string;
  profileId: string;
  startedAt: number;
  finishedAt: number | null;
}

export interface ProfileRow {
  id: string;
  name: string;
  partition: string;
  createdAt: number;
}

export interface ClashNode {
  name: string;
  type: string;
  /** 最近一次测速的毫秒数；没测过或测不通是 null。 */
  delay: number | null;
}

export interface ClashStatus {
  running: boolean;
  corePath: string | null;
  proxyUrl: string | null;
  sourceUrl: string | null;
  current: string | null;
  nodes: ClashNode[];
  error: string | null;
}

export interface GatewayToolInfo {
  name: string;
  capability: string;
  description: string;
  sensitive: boolean;
  schema: unknown;
}

export interface GatewayGrant {
  id: string;
  subject: string;
  capability: string;
  scope: string | null;
  grantedAt: number;
  expiresAt: number | null;
}

export interface PendingAction {
  id: string;
  conversation_id: string;
  tool_name: string;
  args: string;
  reason: string | null;
  created_at: number;
}

export interface GatewayAuditEntry {
  id: string;
  timestamp: number;
  subject: string;
  capability: string;
  tool: string;
  args: string;
  outcome: string;
  /** 结果指纹：成功调用才有；被拒 / 参数错 / 失败为 null。 */
  resultHash: string | null;
  resultBytes: number | null;
}

export interface WorkRow {
  id: string;
  title: string;
  score: number;
  visitCount: number;
  sourceCount: number;
  hasLocalCopy: boolean;
  lastVisitAt: number;
  sites: string[];
}

export interface WorkDetail {
  work: WorkRow & { firstSeen: number };
  sources: Array<{
    label: string;
    color: string;
    edition: string;
    visitCount: number;
    lastVisitText: string;
    lastUrl: string;
  }>;
  visits: HistoryRecord[];
  localCopy: boolean;
}

export interface Health {
  unattributedCount: number;
  adapters: Array<{
    key: string;
    label: string;
    kind: string;
    matched: number;
    dropped: number;
    suspect: boolean;
    warning: string;
  }>;
  ambiguousWorks: Array<{
    workA: { id: string; title: string };
    workB: { id: string; title: string };
    kind: string;
    value: string;
  }>;
}

export interface WatchlistEntry {
  domain: string;
  label: string;
  color: string;
  regexFilter?: string;
  regexTarget?: string;
  /** 托管它的 `.ata` 包文件名；用户自己登记的条目没有这个字段。 */
  managedBy?: string;
}

export interface AdapterPackage {
  enabled: boolean;
  file: string;
  name: string;
  format: string;
  origin: string;
  sites: string[];
  openDomains?: Record<string, string>;
  needsMetadataRules?: boolean;
  capabilities: Array<{ id: string; label: string }>;
  /** 脚本包（.ata version 2）：带脚本、声明的工具与它要用到的内核能力。 */
  script: boolean;
  id: string | null;
  tools: string[];
  permissions: string[];
}

export type CatalogTerm = { name: string; total: number; rated: number; stars: number | null };
export type TagFacet = { group: string; label: string };
export type CatalogFilter = {
  clean?: boolean;
  facets?: TagFacet[];
  quality?: string;
  page: number;
  category: string;
  search: string;
  status?: string;
  rating?: number;
  author?: string;
  tag?: string;
};
export type CatalogRow = {
  cleanTags?: (TagFacet & { inferred: boolean })[];
  url: string;
  openUrl: string;
  title: string;
  categories: string[];
  duration: string;
  status: string;
  manual: boolean;
  rating: number;
  authors: string[];
  tags: string[];
  authorSource: string;
  tagSource: string;
};
export type CatalogPatch = {
  status?: string;
  rating?: number;
  authors?: string[] | null;
  tags?: string[] | null;
};
export interface Candidate {
  id: string;
  title: string;
  url: string;
  domain: string;
  groupLabel: string;
  listName: string;
  fields: string;
}

export interface Recommendation {
  url: string;
  status: -1 | 0 | 1;
  id: string;
  title: string;
  domain: string;
  reason: string;
}

export interface BrowserHistoryEntry {
  url: string;
  title: string;
  timestamp: number;
  visits: number;
}

export interface PlaybackEntry {
  key: string;
  url: string;
  title: string;
  position: number;
  duration: number;
}
