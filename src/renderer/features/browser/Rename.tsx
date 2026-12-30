import { useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";

export function Rename({ name, save }: { name: string; save: (name: string) => Promise<boolean> }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null)
    return (
      <Button variant="outline" size="xs" onClick={() => setDraft(name)}>
        重命名
      </Button>
    );
  return (
    <form
      className="flex items-center gap-1"
      onSubmit={async (event) => {
        event.preventDefault();
        if (draft.trim() && (await save(draft.trim()))) setDraft(null);
      }}
    >
      <Input
        aria-label="新名称"
        className="h-7 w-36"
        value={draft}
        maxLength={40}
        autoFocus
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button size="xs" variant="outline" disabled={!draft.trim()}>
        确定
      </Button>
      <Button size="xs" variant="outline" type="button" onClick={() => setDraft(null)}>
        取消
      </Button>
    </form>
  );
}
