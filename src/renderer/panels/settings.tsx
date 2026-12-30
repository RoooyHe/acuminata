import { useRef, useState } from "react";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import { cn } from "cn";
import { useAdapterPackages } from "../api";
import { SiteSettings } from "../features/settings/SiteSettings";
import { AdapterSettings } from "../features/settings/AdapterSettings";
import { AiSettings } from "../features/settings/AiSettings";
import { GatewaySettings } from "../features/settings/GatewaySettings";
import { NetworkSettings } from "../features/settings/NetworkSettings";
import { DataSettings } from "../features/settings/DataSettings";
import { PrivacySettings } from "../features/settings/PrivacySettings";
import { BrowserSettings, PasswordSettings } from "../features/settings/BrowserSettings";

import { ChevronRight, Search, X } from "lucide-react";
import { Input } from "../components/ui/input";
import {
  searchSettings,
  sections,
  topics,
  type SettingsSection,
  type Topic,
} from "../features/settings/settings-index";

export function SettingsPanel({ active }: { active: boolean }) {
  const [section, setSection] = useState<SettingsSection>("浏览器");
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const matches = useRef<HTMLDivElement>(null);
  const results = query.trim() ? searchSettings(query) : null;
  const { data: adapters = [] } = useAdapterPackages();
  const packages = adapters.filter((pkg) => pkg.format === "ata");
  const scriptPackages = packages.filter((pkg) => pkg.enabled && pkg.script);

  function clear() {
    setQuery("");
    input.current?.focus();
  }

  function open(next: SettingsSection, topic?: Topic) {
    setSection(next);
    setQuery("");
    requestAnimationFrame(() => {
      const area = content.current;
      if (!area) return;
      if (!topic) {
        area.scrollTop = 0;
        return;
      }
      const card = area.querySelector<HTMLElement>("#setting-" + topic);
      if (card) {
        // 只滚动卡片列表，避免工作区一起上移并遮住设置导航。
        area.scrollTop = card.offsetTop;
        card.focus({ preventScroll: true });
      }
    });
  }

  function jump(topic: Topic) {
    open(topics[topic][0], topic);
  }

  function hidden(name: SettingsSection) {
    return !active || section !== name || !!results;
  }

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      onKeyDown={(e) => {
        if (!results || e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.preventDefault();
          clear();
        } else if (results.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
          const buttons = Array.from(matches.current?.querySelectorAll("button") ?? []);
          const index = buttons.indexOf(e.target as HTMLButtonElement);
          if (index < 0 && e.target !== input.current) return;
          e.preventDefault();
          const next = index + (e.key === "ArrowDown" ? 1 : -1);
          (buttons[next] ?? input.current)?.focus();
        }
      }}
    >
      <header className="border-b px-4 md:px-6 pt-4">
        <div className="mx-auto max-w-[900px]">
          <div className="flex items-center justify-between gap-4 mb-3">
            <h2 className={cn(S.panelTitle, "mb-0")}>设置</h2>
            <form
              role="search"
              aria-label="查找设置"
              className="relative w-72"
              onSubmit={(e) => {
                e.preventDefault();
                if (results?.length) jump(results[0]);
              }}
            >
              <Search className="absolute top-2 left-2.5 size-4 text-muted-foreground pointer-events-none" />
              <Input
                ref={input}
                aria-label="搜索设置"
                placeholder="搜索设置"
                autoComplete="off"
                className="h-8 pl-9 pr-8 text-[13px] md:text-[13px]"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  className="absolute top-1 right-1 border-transparent"
                  aria-label="清空搜索"
                  onClick={clear}
                >
                  <X />
                </Button>
              )}
            </form>
          </div>
          <nav aria-label="设置分组" className="flex justify-between gap-1 max-w-[680px]">
            {sections.map((name) => (
              <Button
                key={name}
                variant="outline"
                size="sm"
                className="rounded-none border-0 border-b-2 border-transparent px-1 md:px-1.5 h-9 text-[13px] font-normal hover:border-border aria-pressed:border-iris aria-pressed:text-iris"
                aria-pressed={!results && section === name}
                onClick={() => open(name)}
              >
                {name}
              </Button>
            ))}
          </nav>
        </div>
      </header>
      {results && (
        <div ref={matches} key={query} className={S.settingsScroll}>
          <div className="mx-auto max-w-[900px]">
            <p className="mb-3 text-xs text-silver" role="status">
              {results.length
                ? `找到 ${results.length} 项设置`
                : "没有匹配的设置，试试「休眠」「代理」或「备份」。"}
            </p>
            {results.map((topic) => (
              <Button
                key={topic}
                variant="outline"
                className="mb-2 h-11 w-full justify-start font-normal"
                onClick={() => jump(topic)}
              >
                <span className="w-24 text-left text-xs text-muted-foreground">
                  {topics[topic][0]}
                </span>
                {topics[topic][1]}
                <ChevronRight className="ml-auto size-4" />
              </Button>
            ))}
          </div>
        </div>
      )}
      {/* 搜索和切换分区时保留各表单的草稿。 */}
      <div ref={content} className={S.settingsScroll} hidden={!!results}>
        <div className="relative mx-auto flex max-w-[900px] flex-col gap-3">
          <BrowserSettings hidden={hidden("浏览器")} />
          <PrivacySettings hidden={hidden("隐私与权限")} />
          <PasswordSettings hidden={hidden("密码")} />
          <NetworkSettings hidden={hidden("网络")} />
          <SiteSettings hidden={hidden("站点")} />
          <AdapterSettings hidden={hidden("适配器")} packages={packages} />
          <AiSettings hidden={hidden("AI 与授权")} />
          <GatewaySettings hidden={hidden("AI 与授权")} scriptPackages={scriptPackages} />
          <DataSettings hidden={hidden("数据")} />
        </div>
      </div>
    </div>
  );
}
