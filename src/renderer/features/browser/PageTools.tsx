import { useEffect, useState } from "react";
import {
  BookOpen,
  FileDown,
  FileText,
  Printer,
  Minus,
  Plus,
  X,
  Languages,
  History,
  Search,
  VenetianMask,
} from "lucide-react";
import { cn } from "cn";
import { shortcutFor } from "../../../shared/browser-preferences";
import type { BrowserTabState } from "../../../shared/types";
import { api, fire } from "../../api";
import { useBrowser, useUi } from "../../store";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "../../components/ui/select";
import * as S from "../../styles";
import { SaveReading } from "../reading/SaveReading";

export function PageTools({
  tab,
  openFind,
  close,
  fail,
  privateWindow,
}: {
  tab: BrowserTabState;
  openFind?: () => void;
  close: () => void;
  fail: (message: string) => void;
  privateWindow: boolean;
}) {
  const prefs = useBrowser((s) => s.preferences);
  return (
    <div
      id="browserTools"
      className={cn(
        S.bookmarkBar,
        "px-2 max-[900px]:gap-0 max-[900px]:[&>button:not(:last-child)>svg]:hidden",
      )}
      role="toolbar"
      aria-label="网页工具选项"
    >
      <Button
        variant="outline"
        size="xs"
        className={S.barAction}
        title={`页内查找与缩放 (${shortcutFor(prefs, "f")})`}
        disabled={!openFind}
        onClick={openFind}
      >
        <Search />
        页内查找与缩放
      </Button>
      {!privateWindow && (
        <SaveReading key={tab.id + ":" + tab.url} tab={tab} fail={fail} close={close} />
      )}
      {(
        [
          [
            "reader",
            BookOpen,
            tab.reader ? "退出阅读" : privateWindow ? "阅读模式" : "阅读与翻译",
            !/^https?:/.test(tab.url),
          ],
          ["openPdf", FileText, "打开 PDF", false],
          ["savePdf", FileDown, "保存为 PDF", !tab.url || tab.pdf],
          ["print", Printer, "打印", !tab.url],
        ] as const
      ).map(([type, Icon, label, disabled]) => (
        <Button
          variant="outline"
          size="xs"
          key={type}
          className={S.barAction}
          disabled={disabled}
          title={label + " (" + shortcutFor(prefs, type) + ")"}
          onClick={() => {
            close();
            api.browserTabCommand(tab.id, { type }).catch((e) => fail(e.message));
          }}
        >
          <Icon />
          {label}
        </Button>
      ))}
      {!privateWindow && (
        <>
          <span className={cn(S.barDivider, "ml-auto")} />
          <Button
            variant="outline"
            size="xs"
            className={S.barAction}
            id="browserHistory"
            title={`网页历史 (${shortcutFor(prefs, "h")})`}
            aria-controls="browser-history"
            onClick={() => {
              close();
              useUi.getState().setPanel("browser-history");
              fire(api.setBrowserMode("settings"));
            }}
          >
            <History />
            网页历史
          </Button>
          <Button
            variant="outline"
            size="xs"
            className={S.barAction}
            id="browserPrivate"
            title={`打开隐私窗口 (${shortcutFor(prefs, "private")})`}
            onClick={() => {
              close();
              fire(api.openPrivateWindow());
            }}
          >
            <VenetianMask />
            隐私窗口
          </Button>
        </>
      )}
      <Button
        variant="outline"
        size="icon-xs"
        className={cn(S.barAction, privateWindow && "ml-auto")}
        onClick={close}
        aria-label="收起网页工具"
      >
        <X />
      </Button>
    </div>
  );
}

const languages = ["简体中文", "English", "日本語", "한국어"] as const;
export function Reader({ privateWindow }: { privateWindow: boolean }) {
  const { tabs, activeTabId, mode } = useBrowser();
  const tab = tabs.find((t) => t.id === activeTabId);
  const reader = tab?.reader;
  const [language, setLanguage] = useState<(typeof languages)[number]>("简体中文");
  const [size, setSize] = useState(19);
  const notify = useUi((s) => s.notify);
  function close() {
    api.browserTabCommand(activeTabId, { type: "closeReader" }).catch(() => {});
  }
  useEffect(() => {
    if (!reader || mode !== "browser") return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (e.target as HTMLElement)?.closest("#article-reader")) close();
    };
    document.addEventListener("keydown", onEscape);
    return () => document.removeEventListener("keydown", onEscape);
  }, [activeTabId, !!reader, mode]);
  if (!tab || !reader || mode !== "browser") return null;
  return (
    <section
      id="article-reader"
      aria-label="阅读模式"
      className="flex min-h-0 flex-1 flex-col bg-background text-foreground"
      tabIndex={-1}
      autoFocus
    >
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <BookOpen size={16} className="text-iris" />
        <span className="mr-auto max-w-52 truncate text-xs text-silver">
          {new URL(tab.url).hostname}
        </span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="减小字号"
          disabled={size <= 15}
          onClick={() => setSize(size - 2)}
        >
          <Minus />
        </Button>
        <span className="font-mono text-xs">{size}</span>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="增大字号"
          disabled={size >= 29}
          onClick={() => setSize(size + 2)}
        >
          <Plus />
        </Button>
        {!privateWindow && (
          <>
            <SaveReading
              key={tab.id + ":" + tab.url}
              tab={tab}
              fail={(message) => notify(message, "error")}
            />
            <Select
              disabled={reader.pending}
              value={language}
              onValueChange={(v) => setLanguage(v as typeof language)}
            >
              <SelectTrigger size="sm" aria-label="译文语言">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {languages.map((l) => (
                  <SelectItem key={l} value={l}>
                    {l}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                api
                  .browserTabCommand(
                    tab.id,
                    reader.pending
                      ? { type: "cancelTranslation" }
                      : { type: "translate", language },
                  )
                  .catch((error) => notify(error.message, "error"))
              }
            >
              <Languages />
              {reader.pending ? "停止翻译" : "翻译正文"}
            </Button>
          </>
        )}
        <Button variant="outline" size="sm" onClick={close}>
          <X />
          退出阅读
        </Button>
      </div>
      <div key={tab.id} className="flex-1 min-h-0 overflow-auto px-8 py-9 select-text">
        <article
          className="mx-auto max-w-[72ch] space-y-6 break-words leading-[1.4]"
          style={{ fontSize: size }}
        >
          <h1 className="text-3xl font-medium tracking-tight">{tab.title}</h1>
          {reader.truncated && <p className={S.sectionDesc}>仅显示正文前 60,000 个字符</p>}
          {reader.pending && (
            <p role="status" className={S.sectionDesc}>
              翻译中…
            </p>
          )}
          {reader.error && (
            <p role="alert" className="text-sm">
              {reader.error}
            </p>
          )}
          {reader.translated && (
            <div className="space-y-3 border-b pb-6">
              <p className={S.sectionDesc}>{reader.language} · AI 译文</p>
              <p className="whitespace-pre-wrap">{reader.translated}</p>
            </div>
          )}
          <p className="whitespace-pre-wrap">{reader.text}</p>
        </article>
      </div>
    </section>
  );
}
