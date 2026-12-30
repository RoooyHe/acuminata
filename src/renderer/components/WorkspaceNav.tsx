import { useLayoutEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  Bookmark,
  ChartNoAxesColumn,
  ChevronDown,
  Clock,
  Compass,
  Database,
  Download,
  History,
  Layers,
  Library,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sparkles,
  Star,
  type LucideIcon,
} from "lucide-react";
import { cn } from "cn";
import { shortcutFor } from "../../shared/browser-preferences";
import { api, fire } from "../api";
import { useBrowser, useUi, type Panel } from "../store";
import * as S from "../styles";
import { Button } from "./ui/button";

type Entry = readonly [Panel, string, LucideIcon];

const groups = [
  {
    id: "browser",
    title: "浏览器",
    items: [
      ["tabs", "标签管理", Layers],
      ["bookmarks", "书签", Bookmark],
      ["reading", "稍后读", BookOpen],
      ["browser-history", "网页历史", History],
      ["downloads", "下载", Download],
    ],
  },
  {
    id: "library",
    title: "媒体库",
    items: [
      ["works", "作品库", Library],
      ["history", "作品访问", Clock],
      ["ratings", "评分", Star],
      ["candidates", "候选与推荐", Compass],
      ["center", "全站数据中心", Database],
      ["overview", "总览", ChartNoAxesColumn],
    ],
  },
] as const satisfies readonly { id: string; title: string; items: readonly Entry[] }[];

export function WorkspaceNav({ panel, visible }: { panel: Panel; visible: boolean }) {
  const profile = useBrowser((s) => s.profileId);
  const shortcut = useBrowser((s) => shortcutFor(s.preferences, "quick"));
  const storageKey = "workspace.compact." + profile;
  const [compact, setCompact] = useState(() => localStorage.getItem(storageKey) === "1");
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const currentItem = useRef<HTMLButtonElement>(null);
  const group = groups.find(({ items }) => items.some(([target]: Entry) => target === panel))?.id;

  // 工具栏、快捷键和面板内链接都能切换页面。只滚动中间菜单，不抢走输入焦点。
  useLayoutEffect(() => {
    if (visible && group && !compact)
      setFolded((old) => (old[group] ? { ...old, [group]: false } : old));
  }, [panel, visible, compact, group]);

  const hidden = group && !compact && folded[group];
  useLayoutEffect(() => {
    if (visible && group && !hidden) currentItem.current?.scrollIntoView({ block: "nearest" });
  }, [panel, visible, compact, group, hidden]);

  function item([target, label, Icon]: Entry) {
    const quick = target === "quick";
    return (
      <button
        key={target}
        type="button"
        ref={panel === target ? currentItem : undefined}
        data-target={target}
        aria-label={label}
        aria-current={panel === target ? "page" : undefined}
        title={quick ? label + " (" + shortcut + ")" : compact ? label : undefined}
        className={cn(
          S.navItem,
          quick && "border-border",
          compact && "justify-center px-0",
          panel === target && S.navItemActive,
        )}
        onClick={() => {
          const ui = useUi.getState();
          if (quick) ui.openQuick();
          else if (target === "reading" && panel === "reading") ui.openReading(null);
          else ui.setPanel(target);
        }}
      >
        <Icon size={16} />
        {!compact && label}
        {quick && !compact && (
          <kbd aria-hidden className="ml-auto truncate font-mono text-[10px] text-muted-foreground">
            {shortcut.replace("Shift+", "⇧")}
          </kbd>
        )}
      </button>
    );
  }

  const toggle = compact ? "展开导航栏" : "收起导航栏";
  return (
    <nav aria-label="工作区导航" className={cn(S.sidebar, compact && "w-[52px] lg:w-[52px]")}>
      <div className="flex flex-col gap-1 p-2">
        <div className={cn("flex items-center gap-1", compact && "flex-col")}>
          <Button
            variant="outline"
            size="sm"
            aria-label="返回浏览"
            title="返回浏览"
            className={cn(
              "h-[30px] border-transparent text-[13px] font-normal gap-2.5",
              compact ? "w-full" : "flex-1 justify-start",
            )}
            onClick={() => fire(api.setBrowserMode("browser"))}
          >
            <ArrowLeft />
            {!compact && "返回浏览"}
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            className={cn(S.iconButton, "size-[30px]", compact && "w-full")}
            title={toggle}
            aria-label={toggle}
            aria-expanded={!compact}
            onClick={() => {
              localStorage.setItem(storageKey, compact ? "0" : "1");
              setCompact(!compact);
            }}
          >
            {compact ? <PanelLeftOpen /> : <PanelLeftClose />}
          </Button>
        </div>
        {item(["quick", "快速查找", Search])}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain pl-2 pr-1 pb-1 [scrollbar-gutter:stable] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-thumb]:bg-muted-foreground/50 [&::-webkit-scrollbar-thumb]:rounded">
        {groups.map(({ id, title, items }) => {
          const closed = !compact && folded[id] === true;
          const active = items.find(([key]) => key === panel);
          return (
            <div key={id} className={cn("not-first:mt-2", compact && "border-t pt-1")}>
              {!compact && (
                <Button
                  variant="outline"
                  size="xs"
                  className="h-6 w-full justify-start border-transparent text-muted-foreground text-xs font-normal has-[>svg]:px-2.5"
                  aria-label={title}
                  aria-description={closed && active ? "当前页面为" + active[1] : undefined}
                  aria-expanded={!closed}
                  aria-controls={"nav-" + id}
                  onClick={() => setFolded((old) => ({ ...old, [id]: !closed }))}
                >
                  {title}
                  {closed && active && <span className="truncate text-iris">{active[1]}</span>}
                  <ChevronDown className={cn("ml-auto size-3.5", closed && "-rotate-90")} />
                </Button>
              )}
              <div id={"nav-" + id} role="group" aria-label={title} hidden={closed}>
                {items.map(item)}
              </div>
            </div>
          );
        })}
      </div>
      <div className="border-t p-2">
        {item(["ai-agent", "AI 智能助理", Sparkles])}
        {item(["settings", "设置", Settings])}
      </div>
    </nav>
  );
}
