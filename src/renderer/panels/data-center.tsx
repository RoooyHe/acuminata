import { useState } from "react";
import { hsck, HSCK_FILE, isHsckInstalled, mirrorCount } from "../hsck";
import { api, useAdapterPackages, useCatalogSync, useMetadata, invalidateQueries } from "../api";
import { Button } from "../components/ui/button";
import { useUi } from "../store";
import * as S from "../styles";
import { CatalogPanel } from "../features/catalog/CatalogPanel";
import { SyncControls, SyncScope } from "../features/catalog/SyncControls";

const fmt = (n: number) => n.toLocaleString("zh-CN");
export function DataCenter() {
  const { data, refetch, error } = useCatalogSync();
  const packages = useAdapterPackages();
  const [category, setCategory] = useState("");
  const { data: metadata } = useMetadata();
  const { notify, setPanel } = useUi();
  const [pending, setPending] = useState(false);
  const [clean, setClean] = useState(false);
  const [browse, setBrowse] = useState(false);
  const [report, setReport] = useState("");
  async function run(action: "start" | "pause" | "retry" | "check" | "install" | "register") {
    setPending(true);
    setReport("");
    try {
      if (action === "install" || action === "register") {
        if (action === "register") await api.catalogControl("pause");
        await api.loadAdapterPackage(hsck, HSCK_FILE);
        invalidateQueries([["watchlist"], ["adapterPackages"]]);
        if (action === "register") {
          await refetch();
          return;
        }
        if (!(await api.catalogControl("status")).lists.length)
          throw new Error("请在设置中启用站点包");
      }
      await api.catalogControl(action === "install" ? "start" : action);
      if (action === "check") setReport("已安排增量检查，完成后继续自动同步");
      await refetch();
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setPending(false);
    }
  }
  if (error || packages.error) return <p role="alert">{String(error || packages.error)}</p>;
  if (!data || !packages.data) return <p>读取同步进度…</p>;
  const lists = data.lists;
  const installed = packages.data.some(isHsckInstalled);
  const sum = (field: "page" | "pages" | "total" | "added" | "changed" | "unchanged") =>
    lists.reduce((n, l) => n + l[field], 0);
  const known = lists.every((l) => l.pages > 0);
  const remaining = lists.reduce((n, l) => n + (l.next ? Math.max(0, l.pages - l.page) : 0), 0);
  const mins = Math.ceil(
    lists.reduce(
      (n, l) => n + (l.next ? Math.max(0, l.pages - l.page) * (4000 + l.elapsed) : 0),
      0,
    ) / 60000,
  );
  const failed = lists.filter((l) => l.error);
  return (
    <>
      <div className={S.panelHeader}>
        <h2 className={S.panelTitle}>{browse && clean ? "标签整理" : "全站数据中心"}</h2>
        {!browse && (
          <Button
            variant="outline"
            onClick={() => {
              setCategory("");
              setClean(true);
              setBrowse(true);
            }}
          >
            标签整理
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => {
            setCategory("");
            setClean(false);
            setBrowse(!browse);
          }}
        >
          {browse ? "同步进度" : "浏览作品库 · " + fmt(data.size)}
        </Button>
      </div>
      {browse ? (
        <CatalogPanel center clean={clean} initialCategory={category} />
      ) : !lists.length && data.choices?.length ? (
        <SyncScope disabled={pending} />
      ) : !lists.length ? (
        <div className="space-y-4 rounded-lg border p-5 text-sm">
          <h3>HSCK · 全站目录</h3>
          <p className="text-muted-foreground">
            {installed
              ? "请在设置中检查站点包是否启用，并确认包含分页规则。"
              : "登记 HSCK 的 " + mirrorCount + " 个镜像域名，启用评分、观看标记、广告过滤和播放器接管。应用运行时分批读取列表，不下载视频，不调用 AI。"}
          </p>
          <Button
            variant="outline"
            disabled={pending}
            onClick={() => (installed ? setPanel("settings") : run("install"))}
          >
            {installed ? "查看站点包" : "登记站点并开始建库"}
          </Button>
          {!installed && (
            <Button
              variant="outline"
              className="ml-2"
              disabled={pending}
              onClick={() => run("register")}
            >
              登记后先选分类
            </Button>
          )}
        </div>
      ) : (
        <>
          <p className="mb-3 text-sm">
            当前同步地址 <span className="font-mono">{data.domain}</span>
            {data.redirect && data.redirect !== data.domain && (
              <>
                {" "}
                · 检测到跳转至 <span className="font-mono">{data.redirect}</span>。
                {data.enabled
                  ? "请先暂停同步，再展开下方地址栏核对新域名。"
                  : "请展开下方地址栏，核对域名后选择「验证并切换地址」。"}
              </>
            )}
          </p>
          <div className="mb-3">
            <SyncScope disabled={pending} />
          </div>
          <div className="mb-5 flex flex-wrap items-center gap-2 text-sm">
            <Button
              variant="outline"
              disabled={pending}
              onClick={() => run(data.enabled ? "pause" : "start")}
            >
              {data.enabled
                ? "暂停同步"
                : data.scope !== "all"
                  ? (sum("page") ? "继续同步" : "开始同步") + " · " + lists[0].name
                  : sum("page")
                    ? "继续自动同步"
                    : "开始全站建库"}
            </Button>
            <Button
              variant="outline"
              disabled={pending || data.busy || !sum("page")}
              onClick={() => run("check")}
            >
              检查增量并保持同步
            </Button>
            {!!failed.length && (
              <Button
                variant="outline"
                disabled={pending || data.busy}
                onClick={() => run("retry")}
              >
                重试并继续 · {failed.length}
              </Button>
            )}
            <span role="status">
              {data.current ||
                (!data.enabled
                  ? "同步已关闭"
                  : lists.some((l) => l.delta)
                    ? "增量检查中"
                    : lists.some((l) => l.next)
                      ? "等待下一页"
                      : "已完成本轮建库")}
            </span>
          </div>
          {report && <p className="mb-3 text-xs">{report}</p>}
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              ["本地作品库 · 去重", fmt(data.size)],
              [
                data.scope === "all" ? "站点分类条目" : "所选分类条目",
                lists.every((l) => l.total) ? fmt(sum("total")) : "待统计",
              ],
              ["建库页数", fmt(sum("page")) + " / " + (known ? fmt(sum("pages")) : "—")],
              [
                "预计剩余",
                known && remaining
                  ? (mins >= 60 ? Math.floor(mins / 60) + " 小时 " : "") + (mins % 60) + " 分钟"
                  : remaining || !known
                    ? "估算中"
                    : "已完成",
              ],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg border p-4">
                <div className="text-xs text-muted-foreground">{label}</div>
                <div className="mt-2 font-mono text-lg">{value}</div>
              </div>
            ))}
          </div>
          {known && (
            <div
              role="progressbar"
              aria-label="建库进度"
              aria-valuenow={Math.round(100 * (1 - remaining / sum("pages")))}
              className="mb-3 h-1 overflow-hidden rounded-sm bg-muted"
            >
              <div
                className="h-full bg-foreground"
                style={{ width: 100 * (1 - remaining / sum("pages")) + "%" }}
              />
            </div>
          )}
          <p className="mb-4 text-xs text-muted-foreground">
            HSCK · 累计新增 {fmt(sum("added"))} · 变更 {fmt(sum("changed"))} · 跳过未变化{" "}
            {fmt(sum("unchanged"))} 条。分类条目可能重复，耗时估算不含暂停和重试。
          </p>
          <div className="mb-4 overflow-auto rounded-lg border">
            <table className="w-full whitespace-nowrap text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr>
                  {["分类", "页数", "条目", "新增", "变更", "上次检查首页", "任务"].map((x) => (
                    <th className="p-3 font-normal" key={x}>
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {lists.map((l) => (
                  <tr className="border-t" key={l.name}>
                    <td className="p-3">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={!l.page}
                        onClick={() => {
                          setCategory(l.name);
                          setBrowse(true);
                        }}
                      >
                        {l.name}
                      </Button>
                    </td>
                    {[
                      l.page + " / " + (l.pages || "—"),
                      l.total ? fmt(l.total) : "—",
                      fmt(l.added),
                      fmt(l.changed),
                      l.refresh ? new Date(l.refresh).toLocaleString("zh-CN") : "—",
                    ].map((x, i) => (
                      <td key={i} className="p-3 font-mono text-xs">
                        {x}
                      </td>
                    ))}
                    <td className="p-3 text-xs">
                      {l.error
                        ? "失败 " + l.tries + " 次"
                        : l.delta
                          ? "增量第 " + l.delta + " 页"
                          : l.next
                            ? "待采第 " + l.next + " 页"
                            : "已到末页"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {failed.map((l) => (
            <p key={l.name} className="mb-2 text-sm">
              {l.name} · {l.error}
            </p>
          ))}
          <p className="mb-4 text-xs leading-snug text-muted-foreground">
            应用运行时逐页读取，每页间隔至少 4 秒。每 30 分钟检查首页，每 6 小时查新，连续 3
            页无变化即停止查新。每日抽查历史，完成 30 天后重新扫描。仅同步目录，AI 补全需单独启用。
          </p>
          {metadata?.active && (
            <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm">
              <span>作者与标签补全 · {metadata.enabled ? "自动处理已开启" : "自动处理已关闭"}</span>
              <span className="text-xs text-muted-foreground">
                待处理 {fmt(metadata.pending)} 部 · 已处理 {fmt(metadata.completed)} 部
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setCategory("");
                  setBrowse(true);
                }}
              >
                查看识别结果与设置
              </Button>
            </div>
          )}
          <SyncControls showScope={false} />
        </>
      )}
    </>
  );
}
