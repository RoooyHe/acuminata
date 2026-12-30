import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { dataKinds, permissionNames, type BrowserDataKind } from "../../../shared/browser-privacy";
import { api, useProfiles } from "../../api";
import { Button } from "../../components/ui/button";
import { SettingsCard } from "./SettingsCard";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useBrowser, useUi } from "../../store";
import * as S from "../../styles";

const periods = { 1: "过去一小时", 24: "过去一天", 168: "过去七天", 0: "全部时间" } as const;
const labels = {
  history: ["网页历史", "按最近访问时间清理网址。保留打开的标签页、作品访问和播放进度。"],
  siteData: [
    "Cookie 和站点数据",
    "可能退出登录并丢失离线草稿。共享 Cookie 的关联子域也可能退出登录。",
  ],
  cache: ["网页缓存", "移除缓存的网页资源，保留已下载的文件。"],
};

export function PrivacySettings({ hidden }: { hidden: boolean }) {
  const profileId = useBrowser((state) => state.profileId);
  const { data: profiles } = useProfiles();
  const profile = profiles?.find((row) => row.id === profileId)?.name || profileId;
  const notify = useUi((state) => state.notify);
  const [hours, setHours] = useState<keyof typeof periods>(1);
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const tabs = useBrowser((s) => s.tabs);
  const { data: history = [] } = useQuery({
    queryKey: ["browserHistory", profileId, "privacy"],
    queryFn: () => api.getBrowserHistory(),
    enabled: !hidden,
  });
  const origins = new Set(
    [...tabs, ...history].flatMap(({ url }) => {
      try {
        return [new URL(url).origin];
      } catch {
        return [];
      }
    }),
  );
  const { data, isError } = useQuery({
    queryKey: ["sitePermissions", profileId],
    queryFn: () => api.getSitePermissions(profileId),
    enabled: !hidden,
  });

  async function clear(kind: BrowserDataKind) {
    const [title, detail] = labels[kind];
    const period = kind === "history" ? periods[hours] : "全部时间";
    let origin: string | undefined;
    if (address.trim()) {
      try {
        const url = new URL(address.trim());
        if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
          throw new Error();
        origin = url.origin;
      } catch {
        return notify("请输入含 http:// 或 https:// 的完整网址", "error");
      }
    }
    if (
      !confirm(
        `清除「${profile}」的${title}（${period}）？\n范围为 ${origin || "全部网站"}\n${detail}`,
      )
    )
      return;
    setBusy(true);
    try {
      await api.clearBrowserData(profileId, kind, kind === "history" ? hours : 0, origin);
      notify(`已清除「${profile}」的${title}`);
    } catch (error) {
      notify(`清除失败，${String(error)}`, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <SettingsCard
        topic="privacy"
        hidden={hidden}
        action={
          <span className="max-w-[60%] truncate text-xs text-silver">当前用户 · {profile}</span>
        }
      >
        <div className="flex items-center gap-2">
          <Input
            aria-label="清理范围"
            placeholder="全部网站，或输入完整网址限定到单个站点"
            list="knownOrigins"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
          <datalist id="knownOrigins">
            {Array.from(origins).map((url) => (
              <option key={url} value={url} />
            ))}
          </datalist>
          {address && (
            <Button variant="outline" size="sm" onClick={() => setAddress("")}>
              全部网站
            </Button>
          )}
        </div>
        {dataKinds.map((kind) => (
          <div key={kind} className="flex items-center flex-wrap gap-3 border-t pt-3">
            <div className="flex-1 min-w-44">
              <div className="text-sm">{labels[kind][0]}</div>
              <p className={S.sectionDesc}>{labels[kind][1]}</p>
            </div>
            {kind === "history" && (
              <Select
                value={String(hours)}
                onValueChange={(value) => setHours(Number(value) as keyof typeof periods)}
              >
                <SelectTrigger size="sm" aria-label="网页历史时间范围">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {([1, 24, 168, 0] as const).map((h) => (
                    <SelectItem value={String(h)} key={h}>
                      {periods[h]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <Button
              variant="destructive"
              size="sm"
              disabled={busy}
              aria-label={`清除${labels[kind][0]}`}
              onClick={() => clear(kind)}
            >
              清除
            </Button>
          </div>
        ))}
      </SettingsCard>
      <SettingsCard topic="permissions" hidden={hidden}>
        <p className={S.sectionDesc}>
          选择只在本次运行期间有效。重置后网站需重新请求权限。要结束正在使用的摄像头或麦克风，请关闭对应网页。
        </p>
        {isError && <p role="alert">无法读取站点权限</p>}
        {data?.length === 0 && (
          <p className="text-sm text-muted-foreground">当前用户还没有站点权限记录</p>
        )}
        {data?.map(({ origin, permission, allowed }) => (
          <div className="flex gap-3 items-center border-t pt-3 text-sm" key={origin + permission}>
            <span className="flex-1 break-all">{origin}</span>
            <span>{permissionNames[permission]}</span>
            <span className="text-silver">{allowed ? "已允许" : "已拒绝"}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                api
                  .resetSitePermission(profileId, origin, permission)
                  .catch(() => notify("重置权限失败", "error"))
              }
            >
              重置
            </Button>
          </div>
        ))}
      </SettingsCard>
      <SettingsCard topic="profiles" hidden={hidden}>
        <p className={S.sectionDesc}>
          通过工具栏切换用户。各用户的登录状态、书签、下载记录和作品库相互独立。
        </p>
        <div className="flex items-center gap-2">
          <Input
            aria-label="用户名称"
            placeholder="例如，工作"
            maxLength={48}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button
            variant="outline"
            disabled={!name.trim()}
            onClick={async () => {
              try {
                await api.createProfile(name.trim());
                setName("");
                notify("用户已创建");
              } catch {
                notify("创建用户失败", "error");
              }
            }}
          >
            新建用户
          </Button>
        </div>
      </SettingsCard>
    </>
  );
}
