import { useEffect, useMemo, useRef } from "react";
import type { KeyboardEvent } from "react";

type JsonError = { message: string; line: number };

function escapeHtml(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function tokenClass(token: string, isKey: boolean) {
  if (isKey) return "text-iris";
  if (token.startsWith('"')) return "text-emerald-300";
  if (token === "true" || token === "false") return "text-amber-300";
  if (token === "null") return "text-slate-400";
  if (/^-?\d/.test(token)) return "text-sky-300";
  return "text-slate-500";
}

function highlightJson(text: string) {
  const token =
    /("(?:\\.|[^"\\])*")(?=\s*:)|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],:]/g;
  let output = "";
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = token.exec(text))) {
    output += escapeHtml(text.slice(last, match.index));
    const value = match[0];
    output += `<span class="${tokenClass(value, !!match[1])}">${escapeHtml(value)}</span>`;
    last = match.index + value.length;
  }
  return output + escapeHtml(text.slice(last));
}

function positionFromJsonMessage(message: string) {
  const match = message.match(/position\s+(\d+)/i);
  return match ? Number(match[1]) : null;
}

function lineFromJsonMessage(message: string) {
  const match = message.match(/\(line\s+(\d+)\s+column\s+\d+\)/i);
  return match ? Number(match[1]) : null;
}

export function getJsonError(text: string): JsonError | null {
  try {
    JSON.parse(text);
    return null;
  } catch (error) {
    const message = String((error as Error)?.message || error);
    const position = positionFromJsonMessage(message);
    const line =
      position === null
        ? lineFromJsonMessage(message) || Math.max(1, text.split("\n").length)
        : text.slice(0, position).split("\n").length;
    return { message, line };
  }
}

export function formatJson(text: string) {
  return `${JSON.stringify(JSON.parse(text), null, 2)}\n`;
}

export function AtaJsonEditor({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  const code = useRef<HTMLPreElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const error = useMemo(() => getJsonError(value), [value]);
  const lineCount = Math.max(1, value.split("\n").length);
  const highlighted = useMemo(() => highlightJson(value), [value]);

  useEffect(() => {
    if (!textarea.current || !code.current || !gutter.current) return;
    code.current.scrollTop = textarea.current.scrollTop;
    code.current.scrollLeft = textarea.current.scrollLeft;
    gutter.current.scrollTop = textarea.current.scrollTop;
  }, [value]);

  function syncScroll() {
    if (!textarea.current || !code.current || !gutter.current) return;
    code.current.scrollTop = textarea.current.scrollTop;
    code.current.scrollLeft = textarea.current.scrollLeft;
    gutter.current.scrollTop = textarea.current.scrollTop;
  }

  function changeText(next: string) {
    onChange(next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Tab") {
      event.preventDefault();
      const target = event.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      changeText(value.slice(0, start) + "  " + value.slice(end));
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 2;
      });
      return;
    }
    if (event.key.toLowerCase() === "f" && event.ctrlKey && event.shiftKey) {
      event.preventDefault();
      if (!error) changeText(formatJson(value));
    }
  }

  return (
    <div className="overflow-hidden rounded border border-border bg-black" data-json-editor>
      <div className="flex h-[390px] min-h-0">
        <div
          ref={gutter}
          aria-hidden="true"
          className="w-12 shrink-0 overflow-hidden border-r border-border bg-[#08090b] px-2 py-3 text-right font-mono text-xs leading-6 text-muted-foreground select-none"
        >
          {Array.from({ length: lineCount }, (_, index) => {
            const line = index + 1;
            const hasError = error?.line === line;
            return (
              <div
                key={line}
                className={hasError ? "bg-destructive/10 text-destructive" : undefined}
              >
                {hasError ? "●" : line}
              </div>
            );
          })}
        </div>
        <div className="relative min-w-0 flex-1">
          <pre
            ref={code}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words p-3 font-mono text-xs leading-6"
            dangerouslySetInnerHTML={{ __html: highlighted || " " }}
          />
          <textarea
            ref={textarea}
            aria-label="ATA JSON 内容"
            aria-invalid={!!error}
            value={value}
            onChange={(event) => changeText(event.target.value)}
            onScroll={syncScroll}
            onKeyDown={onKeyDown}
            spellCheck={false}
            disabled={disabled}
            className="absolute inset-0 h-full w-full resize-none overflow-auto bg-transparent p-3 font-mono text-xs leading-6 text-transparent caret-foreground outline-none selection:bg-iris/25 selection:text-transparent disabled:cursor-not-allowed disabled:opacity-60"
          />
        </div>
      </div>
      <div
        className="flex min-h-9 items-center border-t border-border px-3 py-2 text-[11px]"
        aria-live="polite"
      >
        {error ? (
          <span className="text-destructive">
            第 {error.line} 行：{error.message}
          </span>
        ) : (
          <span className="text-muted-foreground">JSON 格式正确 · Ctrl+Shift+F 格式化</span>
        )}
      </div>
    </div>
  );
}
