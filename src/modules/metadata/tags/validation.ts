import { vocabulary } from "./vocabulary.ts";
export class ModelError extends Error {}
export function validateTags(content: string, inputs) {
  const parsed = JSON.parse(
    content
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .trim()
      .replace(/^```(?:json)?\s*|\s*```$/gi, ""),
  );
  if (!Array.isArray(parsed)) throw new ModelError("模型返回的 JSON 不是数组，本批未写入");
  // A broken row must neither invalidate unrelated rows nor be marked done.
  const result: (string[] | undefined)[] = Array(inputs.length).fill(undefined);
  const seen = new Set<number>();
  for (const item of parsed) {
    const { id, tags } = item ?? {};
    if (!Number.isInteger(id) || !inputs[id]) continue;
    if (seen.has(id)) {
      result[id] = undefined;
      continue;
    }
    seen.add(id);
    if (!Array.isArray(tags) || tags.length > 4) continue;
    const labels = new Set<string>();
    let valid = true;
    for (const pair of tags) {
      if (!Array.isArray(pair) || pair.length !== 2) {
        valid = false;
        break;
      }
      const [label, quote] = pair;
      if (
        !vocabulary.includes(label) ||
        typeof quote !== "string" ||
        quote.trim().length < 2 ||
        !inputs[id].title.includes(quote)
      ) {
        valid = false;
        break;
      }
      if (!inputs[id].avoid.includes(label)) labels.add(label);
    }
    if (valid) result[id] = [...labels];
  }
  return result;
}
