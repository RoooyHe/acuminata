export type Highlight = { start: number; end: number };
export interface ReadingSnapshot {
  url: string;
  title: string;
  body: string;
  truncated: boolean;
}
export interface ReadingArticle extends ReadingSnapshot {
  id: string;
  savedAt: number;
  done: boolean;
  /** 离线正文滚动位置，0 到 10000。 */
  progress: number;
  note: string;
  tags: string[];
  highlights: Highlight[];
}
export type ReadingSummary = Omit<ReadingArticle, "body" | "highlights" | "note"> & {
  preview: string;
  highlightCount: number;
  hasNote: boolean;
};
export const readingFilters = ["all", "unread", "done", "annotated"] as const;
export const readingOrders = ["newest", "oldest", "progress", "title"] as const;
export type ReadingQuery = {
  search: string;
  filter: (typeof readingFilters)[number];
  page: number;
  tag?: string;
  order?: (typeof readingOrders)[number];
};
export type ReadingBatch =
  { type: "done"; value: boolean } | { type: "tag" | "untag"; tag: string } | { type: "remove" };
export type ReadingArchive = { type: "import" } | { type: "export"; ids?: string[] };
export type ReadingEntry = Omit<ReadingArticle, "id">;
export const maxReadingEntries = 2000;
export const readingPageSize = 30;
export type ReadingPage = { items: ReadingSummary[]; total: number; unread: number };
export type ReadingEdit =
  | { type: "done"; value: boolean }
  | { type: "progress"; value: number }
  | { type: "annotate"; note: string; tags: string[] }
  | { type: "highlight" | "unhighlight"; start: number; end: number }
  | { type: "remove" };
export const maxHighlights = 100;
export const maxNoteLength = 10000;
export const maxTags = 12;

export function readingTags(input: string) {
  return [
    ...new Set(
      input
        .split(/[,，、\n]/)
        .map((t) => t.trim())
        .filter(Boolean),
    ),
  ];
}
