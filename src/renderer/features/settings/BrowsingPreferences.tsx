import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { SettingsCard } from "./SettingsCard";
import { Trash2 } from "lucide-react";
import {
  builtInEngines,
  checkPreferences,
  shortcutNames,
  shortcuts,
  shortcutFor,
  gestureActions,
  directions,
  type BrowserPreferences,
  type Direction,
  type Shortcut,
} from "../../../shared/browser-preferences";
import { api } from "../../api";
import { selectedEngine } from "../../components/newtab-model";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectValue,
  SelectItem,
} from "../../components/ui/select";
import { useBrowser, useUi } from "../../store";
import * as S from "../../styles";

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (key: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label} size="sm" className="w-40 max-w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function BrowsingPreferences({ hidden }: { hidden: boolean }) {
  const { preferences: prefs, profileId, tabs, activeTabId } = useBrowser();
  const mode = useBrowser((s) => s.mode);
  const panel = useUi((s) => s.panel);
  const showMemory = !hidden && mode === "settings" && panel === "settings";
  const { data: memory = [] } = useQuery({
    queryKey: ["tabMemory", profileId, tabs.map((t) => t.id).join(",")],
    enabled: showMemory,
    queryFn: () => api.getTabMemory(profileId),
    refetchInterval: showMemory ? 5000 : false,
    gcTime: 0,
  });
  const totalMb = Math.round(
    [...new Map(memory.map((row) => [row.pid, row.workingSetKb])).values()].reduce(
      (sum, size) => sum + size,
      0,
    ) / 1024,
  );
  const notify = useUi((s) => s.notify);
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [action, setAction] = useState<Shortcut>("reader");
  const [key, setKey] = useState("");
  const engines = [...builtInEngines, ...prefs.engines];
  const sleeping = tabs.filter((t) => t.sleeping).length;
  async function save(changes: Partial<BrowserPreferences>) {
    const next = { ...prefs, ...changes };
    const error = checkPreferences(next);
    if (error) {
      notify(error, "error");
      return false;
    }
    try {
      await api.setBrowserPreferences(profileId, next);
      return true;
    } catch {
      notify("设置保存失败，请检查格式或重新选择用户", "error");
      return false;
    }
  }
  return (
    <>
      <SettingsCard
        topic="search"
        hidden={hidden}
        action={
          <Choice
            label="默认搜索引擎"
            value={selectedEngine(prefs, profileId)}
            options={Object.fromEntries(engines.map((e) => [e.id, e.name]))}
            onChange={(engine) => save({ engine })}
          />
        }
      >
        <p className={S.sectionDesc}>
          地址栏和新标签页共用。用 %s 表示要搜索的词，自定义引擎需要 HTTPS。
        </p>
        {prefs.engines.map((e) => (
          <div key={e.id} className="flex items-center gap-2 text-sm">
            <span className="max-w-32 truncate">{e.name}</span>
            <span
              className="min-w-0 flex-1 truncate text-xs text-muted-foreground"
              title={e.template}
            >
              {e.template}
            </span>
            <Button
              variant="outline"
              size="icon-sm"
              aria-label={"移除 " + e.name}
              onClick={() =>
                save({
                  engines: prefs.engines.filter((x) => x.id !== e.id),
                  engine: prefs.engine === e.id ? builtInEngines[0].id : prefs.engine,
                })
              }
            >
              <Trash2 />
            </Button>
          </div>
        ))}
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const engine = { id: crypto.randomUUID(), name: name.trim(), template: url.trim() };
            if (await save({ engines: [...prefs.engines, engine], engine: engine.id })) {
              setName("");
              setUrl("");
              notify("已添加并设为默认搜索引擎");
            }
          }}
        >
          <Input
            aria-label="引擎名称"
            placeholder="引擎名称"
            className="w-28"
            maxLength={36}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Input
            aria-label="搜索网址模板"
            placeholder="https://example.org/?q=%s"
            className="min-w-48 flex-1"
            maxLength={2048}
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={!name.trim() || !url.trim() || prefs.engines.length >= 16}
          >
            添加并使用
          </Button>
        </form>
      </SettingsCard>
      <SettingsCard
        topic="sleep"
        hidden={hidden}
        action={
          <Choice
            label="后台自动休眠"
            value={String(prefs.sleepMinutes)}
            options={{
              0: "不自动休眠",
              5: "空闲 5 分钟",
              15: "空闲 15 分钟",
              30: "空闲 30 分钟",
              60: "空闲 1 小时",
              120: "空闲 2 小时",
            }}
            onChange={(m) => save({ sleepMinutes: Number(m) })}
          />
        }
      >
        <p className={S.sectionDesc}>
          休眠后切回会重新加载，临时状态可能丢失。跳过固定、播放、下载和检测到未保存表单的页面。
        </p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="text-silver">
            共 {tabs.length} 个标签，{sleeping} 个未加载
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={tabs.length < 2}
            onClick={async () => {
              await api.browserTabCommand(activeTabId, { type: "sleepOthers" });
              const current = await api.getBrowserState();
              notify(
                "已休眠 " +
                  Math.max(0, current.tabs.filter((t) => t.sleeping).length - sleeping) +
                  " 个空闲标签",
              );
            }}
          >
            休眠空闲后台标签页
          </Button>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-silver">查看标签进程 · 约 {totalMb} MB</summary>
          <p className={S.sectionDesc}>
            显示各标签主框架所在渲染进程的工作集。共享同一进程的标签在合计中只计算一次。
          </p>
          <div className="mt-2 max-h-60 overflow-y-auto">
            {tabs.map((tab) => {
              const row = memory.find((m) => m.id === tab.id);
              return (
                <div key={tab.id} className="flex items-center gap-3 border-t py-2 text-xs">
                  <span className="min-w-0 flex-1 truncate" title={tab.title}>
                    {tab.url ? tab.title : "新标签页"}
                  </span>
                  <span className="font-mono text-muted-foreground">
                    {row?.workingSetKb ? Math.round(row.workingSetKb / 1024) + " MB" : "—"}
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    disabled={!row?.canSleep}
                    onClick={() =>
                      api
                        .browserTabCommand(tab.id, { type: "sleep" })
                        .catch((e) => notify(e.message, "error"))
                    }
                  >
                    {tab.sleeping
                      ? "未加载"
                      : tab.id === activeTabId
                        ? "当前页"
                        : tab.pinned
                          ? "已固定"
                          : "休眠"}
                  </Button>
                </div>
              );
            })}
          </div>
        </details>
      </SettingsCard>
      <SettingsCard
        topic="gestures"
        hidden={hidden}
        action={
          <Switch
            checked={prefs.gestures}
            aria-label="启用鼠标手势"
            onCheckedChange={(gestures) => save({ gestures })}
          />
        }
      >
        <p className={S.sectionDesc}>在网页按住鼠标右键，向一个方向拖动至少 54 像素再松开。</p>
        {prefs.gestures && (
          <div className="grid grid-cols-2 gap-3">
            {(Object.keys(directions) as Direction[]).map((dir) => (
              <div key={dir} className="flex items-center justify-between gap-2 text-sm">
                {directions[dir]}
                <Choice
                  label={directions[dir] + "手势"}
                  value={prefs.directions[dir]}
                  options={gestureActions}
                  onChange={(v) => save({ directions: { ...prefs.directions, [dir]: v } })}
                />
              </div>
            ))}
          </div>
        )}
      </SettingsCard>
      <SettingsCard
        topic="shortcuts"
        hidden={hidden}
        action={
          <Button
            variant="outline"
            size="sm"
            disabled={!Object.keys(prefs.keys).length}
            onClick={() => {
              setKey("");
              save({ keys: {} });
            }}
          >
            恢复默认快捷键
          </Button>
        }
      >
        <p className={S.sectionDesc}>
          选择操作后输入组合键名称，例如 Ctrl+Shift+K。常用编辑快捷键保留。
        </p>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const chord = key
              .trim()
              .toUpperCase()
              .replaceAll(" ", "")
              .replace("CTRL+", "Ctrl+")
              .replace("SHIFT+", "Shift+");
            if (await save({ keys: { ...prefs.keys, [action]: chord } })) {
              setKey("");
              notify("已保存快捷键");
            }
          }}
        >
          <Choice
            label="快捷键操作"
            value={action}
            options={Object.fromEntries(shortcutNames.map((k) => [k, shortcuts[k][0]]))}
            onChange={(v) => {
              setAction(v as Shortcut);
              setKey("");
            }}
          />
          <Input
            aria-label="快捷键组合"
            className="min-w-32 flex-1"
            maxLength={12}
            value={key}
            placeholder={shortcutFor(prefs, action)}
            onChange={(e) => setKey(e.target.value)}
          />
          <Button variant="outline" type="submit" disabled={!key.trim()}>
            保存快捷键
          </Button>
          <Button
            variant="outline"
            type="button"
            onClick={() => {
              const keys = { ...prefs.keys };
              delete keys[action];
              save({ keys });
              setKey("");
            }}
          >
            重置此项
          </Button>
        </form>
      </SettingsCard>
    </>
  );
}
