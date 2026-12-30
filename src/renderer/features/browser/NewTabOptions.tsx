import { useState } from "react";
import { Eye, EyeOff, SlidersHorizontal, X } from "lucide-react";
import { Popover } from "radix-ui";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { Switch } from "../../components/ui/switch";
import * as S from "../../styles";

const options = [
  ["clock", "时钟和日期"],
  ["shortcuts", "快捷访问"],
  ["sites", "常用站点"],
  ["video", "视频和继续观看"],
  ["waves", "背景波纹"],
] as const;

type Option = (typeof options)[number][0] | "minimal";

// NewTabPage 随用户切换重新挂载。未设置过时沿用旧版极简模式，避免升级后突然显示浏览记录。
export function useNewTabOptions(profileId: string) {
  const prefix = "newtab." + profileId + ".";
  const [layout, setLayout] = useState(() => {
    const shown = (key: Option) => localStorage.getItem(prefix + key) !== "0";
    return {
      minimal:
        (localStorage.getItem(prefix + "minimal") ?? localStorage.getItem("newtab.minimal")) ===
        "1",
      clock: shown("clock"),
      shortcuts: shown("shortcuts"),
      sites: shown("sites"),
      video: shown("video"),
      waves: shown("waves"),
    };
  });
  function change(key: Option, enabled: boolean) {
    localStorage.setItem(prefix + key, enabled ? "1" : "0");
    setLayout((old) => ({ ...old, [key]: enabled }));
  }
  return { layout, change };
}

export function NewTabOptions({ layout, change }: ReturnType<typeof useNewTabOptions>) {
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="outline"
        size="sm"
        className="border-transparent text-xs font-normal"
        aria-label="极简模式"
        aria-pressed={layout.minimal}
        title={layout.minimal ? "恢复新标签页布局" : "只显示时钟和搜索"}
        onClick={() => change("minimal", !layout.minimal)}
      >
        {layout.minimal ? <Eye /> : <EyeOff />}
        {layout.minimal ? "退出极简" : "极简模式"}
      </Button>
      {!layout.minimal && (
        <Popover.Root>
          <Popover.Trigger asChild>
            <Button
              variant="outline"
              size="sm"
              className="border-transparent text-xs font-normal aria-expanded:border-border aria-expanded:text-iris"
              aria-label="自定义新标签页"
            >
              <SlidersHorizontal /> 自定义
            </Button>
          </Popover.Trigger>
          <Popover.Content
            asChild
            side="top"
            sideOffset={8}
            align="end"
            aria-label="自定义新标签页"
          >
            <Card className="w-60 rounded-lg gap-1 p-3">
              <div className="flex items-center justify-between border-b pb-2 mb-1 pl-1">
                <h2 className="text-sm font-medium">新标签页显示</h2>
                <Popover.Close asChild>
                  <Button
                    variant="outline"
                    size="icon-xs"
                    className={S.barAction}
                    aria-label="关闭自定义"
                  >
                    <X />
                  </Button>
                </Popover.Close>
              </div>
              {options.map(([key, label]) => (
                <label
                  key={key}
                  className="flex cursor-pointer items-center justify-between gap-4 h-8 px-1 text-[13px] text-silver hover:text-foreground"
                >
                  {label}
                  <Switch
                    aria-label={label}
                    checked={layout[key]}
                    onCheckedChange={(value) => change(key, value)}
                  />
                </label>
              ))}
            </Card>
          </Popover.Content>
        </Popover.Root>
      )}
    </div>
  );
}
