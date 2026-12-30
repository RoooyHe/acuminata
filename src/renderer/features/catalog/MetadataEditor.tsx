import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { type CatalogRow, type CatalogPatch } from "../../api";

export function MetadataEditor({
  row,
  save,
}: {
  row: CatalogRow;
  save: (patch: CatalogPatch) => void;
}) {
  const [authors, setAuthors] = useState(row.authors.join("、"));
  const [tags, setTags] = useState(row.tags.join("、"));
  const split = (s: string) =>
    s
      .split(/[,，、;；|]/)
      .map((s) => s.trim())
      .filter(Boolean);
  return (
    <form
      className="flex flex-wrap gap-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const patch: CatalogPatch = {};
        if (authors !== row.authors.join("、")) patch.authors = split(authors);
        if (tags !== row.tags.join("、")) patch.tags = split(tags);
        save(patch);
      }}
    >
      <Input
        className="max-w-52"
        aria-label="作者"
        placeholder="作者，多个用逗号分隔"
        value={authors}
        onChange={(e) => setAuthors(e.target.value)}
      />
      <Input
        className="max-w-72"
        aria-label="标签"
        placeholder="标签，多个用逗号分隔"
        value={tags}
        onChange={(e) => setTags(e.target.value)}
      />
      {row.cleanTags?.some((t) => t.group !== "时长") ? (
        <Button
          variant="outline"
          type="button"
          onClick={() =>
            setTags(
              [
                ...new Set(row.cleanTags?.filter((t) => t.group !== "时长").map((t) => t.label)),
              ].join("、"),
            )
          }
        >
          填入整理结果
        </Button>
      ) : null}
      <Button variant="outline" type="submit">
        保存
      </Button>
      <Button variant="outline" type="button" onClick={() => save({ authors: null, tags: null })}>
        恢复识别结果
      </Button>
    </form>
  );
}
