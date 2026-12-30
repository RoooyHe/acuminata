import { shortcutFor } from "../../../shared/browser-preferences";
import { Fragment, useEffect, useRef, useState } from "react";
import { splitSide } from "../../../shared/tab-workspace";
import { cn } from "cn";
import {
  ChevronDown,
  ChevronRight,
  Globe,
  LoaderCircle,
  PanelsTopLeft,
  Pin,
  Moon,
  Plus,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import logoUrl from "../../../../build/icon.png";
import { useBrowser } from "../../store";
import { api, fire } from "../../api";
import { Button } from "../../components/ui/button";
import * as S from "../../styles";

export function TabStrip({ onSearch }: { onSearch: () => void }) {
  const prefs = useBrowser((s) => s.preferences);
  const tabs = useBrowser((s) => s.tabs);
  const active = useBrowser((s) => s.activeTabId);
  const split = useBrowser((s) => s.split);
  const splits = useBrowser((s) => s.splits);
  const pairLabels = new Map<number, string>();
  splits.forEach(({ left, right }, index) => {
    const prefix = splits.length > 1 ? String(index + 1) : "";
    pairLabels.set(left, prefix + "左");
    pairLabels.set(right, prefix + "右");
  });
  const profile = useBrowser((s) => s.profileId);
  const sizes = new Map<string, number>();
  for (const tab of tabs) if (tab.group) sizes.set(tab.group, (sizes.get(tab.group) || 0) + 1);
  const dragged = useRef<number | null>(null);
  const [target, setTarget] = useState<number | string | null>(null);
  const index = tabs.findIndex((t) => t.id === active);
  useEffect(() => {
    document
      .querySelector(`[data-tab-id="${active}"]`)
      ?.parentElement?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [active, tabs.length, index]);
  function endDrag() {
    dragged.current = null;
    setTarget(null);
  }
  return (
    <div id="browserTabStrip" className={S.tabStrip}>
      <Button
        variant="outline"
        id="browserTabSearch"
        size="icon"
        className={cn(S.iconButton, "w-12 gap-1")}
        onClick={onSearch}
        aria-label="搜索标签页"
        title={`搜索标签页 (${shortcutFor(prefs, "tabs")})`}
      >
        <img id="browserLogo" src={logoUrl} alt="Acuminata" className="size-5 object-contain" />
        <ChevronDown className="size-3" />
      </Button>
      <div
        id="browserTabs"
        role="tablist"
        aria-label="标签页"
        className={S.tabList}
        onWheel={(event) => {
          if (!event.deltaX) event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {tabs.map((tab, i) => {
          const group = tab.group;
          const side = splitSide(split, tab.id);
          return (
            <Fragment key={tab.id}>
              {group && group !== tabs[i - 1]?.group && (
                <Button
                  variant="outline"
                  size="xs"
                  className={cn(
                    "self-center max-w-36 text-iris",
                    target === group && "border-iris",
                  )}
                  aria-expanded={!tab.folded}
                  title={group}
                  onDragOver={(event) => {
                    if (
                      dragged.current === null ||
                      tabs.find((t) => t.id === dragged.current)?.pinned
                    )
                      return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setTarget(group);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragged.current !== null)
                      fire(
                        api.organizeTabs(profile, {
                          type: "group",
                          name: group,
                          ids: [dragged.current],
                        }),
                      );
                    endDrag();
                  }}
                  onClick={() => fire(api.organizeTabs(profile, { type: "fold", group }))}
                >
                  {tab.folded ? <ChevronRight /> : <ChevronDown />}
                  <span className="truncate">{group}</span>
                  <span className="font-mono text-silver">{sizes.get(group)}</span>
                </Button>
              )}
              {(!tab.folded || tab.id === active || side) && (
                <div
                  draggable
                  onDragStart={(event) => {
                    dragged.current = tab.id;
                    event.dataTransfer.effectAllowed = "move";
                    event.dataTransfer.setData("application/x-acuminata-tab", String(tab.id));
                  }}
                  onDragOver={(event) => {
                    if (dragged.current === null) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setTarget(tab.id);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (dragged.current !== null && dragged.current !== tab.id)
                      fire(
                        api.browserTabCommand(dragged.current, { type: "move", target: tab.id }),
                      );
                    endDrag();
                  }}
                  onDragEnd={endDrag}
                  onAuxClick={(event) => {
                    if (event.button === 1) fire(api.closeBrowserTab(tab.id));
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    fire(api.browserTabCommand(tab.id, { type: "menu" }));
                  }}
                  className={cn(
                    S.tab,
                    tab.pinned && "w-36 min-w-24",
                    (tab.muted || tab.audible) &&
                      (pairLabels.has(tab.id) ? "min-w-44" : "min-w-36"),
                    pairLabels.has(tab.id) && !tab.muted && !tab.audible && "min-w-36",
                    tab.id === active && S.tabActive,
                    target === tab.id && "border-iris",
                  )}
                >
                  <button
                    type="button"
                    className={S.tabButton}
                    data-tab-id={tab.id}
                    role="tab"
                    aria-selected={tab.id === active}
                    title={tab.url ? tab.title : "新标签页"}
                    onClick={() => fire(api.activateBrowserTab(tab.id))}
                  >
                    {pairLabels.has(tab.id) && (
                      <span className={cn("shrink-0", side ? "text-iris" : "text-silver")}>
                        {pairLabels.get(tab.id)}
                      </span>
                    )}
                    {tab.isLoading ? (
                      <LoaderCircle className="size-3.5 shrink-0 animate-spin text-iris" />
                    ) : tab.sleeping ? (
                      <Moon className="size-3.5 shrink-0 text-silver" aria-label="休眠中" />
                    ) : tab.pinned ? (
                      <Pin className="size-3.5 shrink-0 text-iris" aria-label="已固定" />
                    ) : tab.url ? (
                      <Globe className="size-3.5 shrink-0" />
                    ) : (
                      <PanelsTopLeft className="size-3.5 shrink-0 text-iris" />
                    )}
                    <span className="truncate">{tab.url ? tab.title : "新标签页"}</span>
                  </button>
                  {(tab.audible || tab.muted) && (
                    <button
                      type="button"
                      className={S.tabClose}
                      aria-label={tab.muted ? "取消静音" : "标签页静音"}
                      onClick={() => fire(api.browserTabCommand(tab.id, { type: "mute" }))}
                    >
                      {tab.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    </button>
                  )}
                  <button
                    type="button"
                    className={cn(
                      S.tabClose,
                      tab.id !== active &&
                        "[@media(hover:hover)]:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100",
                    )}
                    data-close-tab-id={tab.id}
                    title={`关闭标签页 (${shortcutFor(prefs, "w")})`}
                    aria-label={`关闭 ${tab.title}`}
                    onClick={() => fire(api.closeBrowserTab(tab.id))}
                  >
                    <X size={14} />
                  </button>
                </div>
              )}
            </Fragment>
          );
        })}
      </div>
      <Button
        variant="outline"
        size="icon"
        className={S.iconButton}
        type="button"
        id="browserNewTab"
        aria-label={`新建标签页 (${shortcutFor(prefs, "t")})`}
        title={`新建标签页 (${shortcutFor(prefs, "t")})`}
        onClick={() => fire(api.newBrowserTab())}
      >
        <Plus />
      </Button>
    </div>
  );
}
