import type { ReadingArticle } from "../../shared/reading-list.ts";

// 离线正文和笔记始终按纯文本处理，不执行网页提供的 HTML 或远程图片标记。
function plain(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\\`*_{}[\]()#+.!|~=-]/g, "\\$&");
}
export function readingMarkdown(article: ReadingArticle) {
  const { title, url, body, note, tags, highlights, truncated, savedAt } = article;
  const source = new URL(url).href;
  const parts = [
    "# " + plain(title.replace(/[\r\n]+/g, " ")),
    "来源 <" + source + ">",
    "保存于 " + new Date(savedAt).toISOString(),
  ];
  if (tags.length) parts.push("标签　" + tags.map(plain).join("、"));
  if (note.trim()) parts.push("## 笔记", plain(note));
  if (highlights.length)
    parts.push(
      "## 摘录",
      ...highlights.map(({ start, end }) =>
        plain(body.slice(start, end))
          .split("\n")
          .map((line) => "> " + line)
          .join("\n"),
      ),
    );
  parts.push("## 正文", plain(body));
  if (truncated) parts.push("（仅保存了前 60,000 个字符）");
  return parts.join("\n\n") + "\n";
}
