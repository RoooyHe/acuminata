import { useQuery } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { api } from "../../api";
import { useBrowser, useUi } from "../../store";
import { Button } from "../../components/ui/button";
import { SettingsCard } from "./SettingsCard";
import { Input } from "../../components/ui/input";
import * as S from "../../styles";
import { BrowsingPreferences } from "./BrowsingPreferences";

const statuses = {
  disabled: "当前构建未启用签名更新",
  ready: "可检查更新",
  checking: "正在检查更新…",
  current: "已是最新版本",
  downloading: "正在下载更新…",
  downloaded: "更新已就绪，退出应用时安装",
  failed: "更新检查或下载失败，可稍后重试",
};

export function BrowserSettings({ hidden }: { hidden: boolean }) {
  const { data, refetch } = useQuery({
    queryKey: ["desktop"],
    queryFn: () => api.desktopStatus(),
    enabled: !hidden,
  });
  const notify = useUi((s) => s.notify);
  return (
    <>
      <BrowsingPreferences hidden={hidden} />
      <SettingsCard topic="defaults" hidden={hidden}>
        <p className={S.sectionDesc}>
          {!data?.windows || !data.installed
            ? "请先安装 Windows 版 Acuminata。"
            : data.isDefault
              ? "Acuminata 已接收 HTTP 和 HTTPS 链接。"
              : "在系统的默认应用中选择 Acuminata，将 HTTP 和 HTTPS 关联到它。"}
        </p>
        <div className="flex gap-2">
          <Button
            variant="outline"
            disabled={!data?.windows || !data.installed}
            onClick={() =>
              api.desktopAction("defaults").catch(() => notify("无法打开系统设置", "error"))
            }
          >
            打开默认应用设置
          </Button>
          <Button variant="outline" onClick={() => refetch()}>
            刷新状态
          </Button>
        </div>
      </SettingsCard>
      <SettingsCard topic="updates" hidden={hidden}>
        {data && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-sm">{data.version}</span>
            <span className={S.sectionDesc}>{statuses[data.update]}</span>
            <Button
              variant="outline"
              disabled={!["ready", "failed", "current"].includes(data.update)}
              onClick={() =>
                api.desktopAction("check").catch(() => notify("检查更新失败", "error"))
              }
            >
              检查更新
            </Button>
          </div>
        )}
      </SettingsCard>
    </>
  );
}

export function PasswordSettings({ hidden }: { hidden: boolean }) {
  const { profileId, tabs, activeTabId } = useBrowser();
  const notify = useUi((s) => s.notify);
  const { data, isError } = useQuery({
    queryKey: ["logins", profileId],
    queryFn: () => api.listLogins(profileId),
    enabled: !hidden,
  });
  const page = tabs.find((t) => t.id === activeTabId)?.url;
  const origin = page?.startsWith("https://") ? new URL(page).origin : "";
  const [address, setAddress] = useState("");
  const [username, setUsername] = useState("");
  const password = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!password.current?.value || !username.trim() || !address.trim()) return;
    try {
      const site = new URL(address.trim());
      if (site.protocol !== "https:" || site.username || site.password) throw new Error();
      if (!confirm(`保存 ${site.origin} 的账号 ${username.trim()}？同名账号的密码将被更新。`))
        return;
      setBusy(true);
      await api.saveLogin(profileId, site.origin, username.trim(), password.current.value);
      setUsername("");
      setAddress("");
      notify("登录信息已保存");
    } catch {
      notify("保存失败，请检查 HTTPS 网址和系统安全存储", "error");
    } finally {
      if (password.current) password.current.value = "";
      setBusy(false);
    }
  }
  return (
    <SettingsCard topic="passwords" hidden={hidden}>
      <p className={S.sectionDesc}>
        手动保存账号，密码由系统安全存储加密。在对应的 HTTPS
        登录页选择填入，核对网址后确认。不会自动提交。
      </p>
      {(isError || data?.available === false) && (
        <p role="alert">系统安全存储不可用，已停用保存和填入。</p>
      )}
      <div className="flex gap-2 items-end">
        <label className={S.settingsField + " flex-1"}>
          登录网址
          <Input
            aria-label="登录网址"
            placeholder="https://example.com"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
          />
        </label>
        <Button variant="outline" disabled={!origin} onClick={() => setAddress(origin)}>
          使用当前站点
        </Button>
      </div>
      <div className="flex flex-wrap gap-2 items-end">
        <label className={S.settingsField + " flex-1"}>
          登录账号
          <Input
            aria-label="登录账号"
            autoComplete="off"
            placeholder="账号"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label className={S.settingsField + " flex-1"}>
          登录密码
          <Input
            aria-label="登录密码"
            autoComplete="new-password"
            placeholder="密码"
            type="password"
            ref={password}
          />
        </label>
        <Button
          variant="outline"
          disabled={!data?.available || busy || !username.trim() || !address.trim()}
          onClick={save}
        >
          保存账号
        </Button>
      </div>
      {data?.entries.map((row) => (
        <div key={row.id} className="flex items-center gap-3 border-t pt-3 text-sm">
          <div className="min-w-0 flex-1 break-all">
            {row.origin}
            <div className="text-muted-foreground">{row.username}</div>
          </div>
          <Button
            variant="outline"
            disabled={!data.available || row.origin !== origin}
            onClick={async () => {
              try {
                if (await api.fillLogin(profileId, row.id, activeTabId))
                  await api.setBrowserMode("browser");
              } catch {
                notify("请打开同一站点的标准 HTTPS 登录表单后重试", "error");
              }
            }}
          >
            填入当前页
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (confirm(`删除 ${row.origin} 的账号 ${row.username}？`))
                api.removeLogin(profileId, row.id).catch(() => notify("删除失败", "error"));
            }}
          >
            删除
          </Button>
        </div>
      ))}
    </SettingsCard>
  );
}
