import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Minus, Plus, Search, X } from "lucide-react";
import type { BrowserTabState } from "../../../shared/types";
import { api, fire } from "../../api";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import * as S from "../../styles";

export function FindBar({ tab, close }: { tab: BrowserTabState; close: () => void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const id = tab.id;
  useEffect(() => {
    input.current?.focus();
    return () => fire(api.browserTabCommand(id, { type: "find", text: "" }));
  }, [id]);
  function find(value: string, direction?: "next" | "previous") {
    fire(api.browserTabCommand(id, { type: "find", text: value, direction }));
  }
  return (
    <div className={S.bookmarkBar} role="search" aria-label="页内查找与缩放">
      <Search size={14} className="mr-1" />
      <Input
        ref={input}
        id="browserFindInput"
        aria-label="在页面中查找"
        placeholder="在页面中查找"
        className="h-6 max-w-72 text-xs"
        value={text}
        maxLength={1024}
        onChange={(e) => {
          setText(e.target.value);
          find(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") close();
          if (e.key === "Enter" && text) find(text, e.shiftKey ? "previous" : "next");
        }}
      />
      <span role="status" className="mx-1 min-w-16 text-center font-mono text-xs">
        {text && tab.find ? `${tab.find.current} / ${tab.find.total}` : ""}
      </span>
      <Button
        variant="outline"
        size="icon-xs"
        aria-label="上一处"
        disabled={!text}
        onClick={() => find(text, "previous")}
      >
        <ArrowUp />
      </Button>
      <Button
        variant="outline"
        size="icon-xs"
        aria-label="下一处"
        disabled={!text}
        onClick={() => find(text, "next")}
      >
        <ArrowDown />
      </Button>
      <Button
        className="ml-auto"
        variant="outline"
        size="icon-xs"
        aria-label="缩小"
        onClick={() => fire(api.browserTabCommand(id, { type: "zoomOut" }))}
      >
        <Minus />
      </Button>
      <Button
        variant="outline"
        size="xs"
        aria-label="重置缩放"
        className="w-14 font-mono"
        onClick={() => fire(api.browserTabCommand(id, { type: "zoomReset" }))}
      >
        {tab.zoom}%
      </Button>
      <Button
        variant="outline"
        size="icon-xs"
        aria-label="放大"
        onClick={() => fire(api.browserTabCommand(id, { type: "zoomIn" }))}
      >
        <Plus />
      </Button>
      <Button
        variant="outline"
        size="icon-xs"
        aria-label="关闭查找"
        className="ml-3"
        onClick={close}
      >
        <X />
      </Button>
    </div>
  );
}
