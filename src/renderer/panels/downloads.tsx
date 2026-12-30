// 下载：站点页触发的下载任务。进行中的每秒轮询一次，完成后停。

import { api, invalidateQueries, useDownloads } from "../api";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import { useUi } from "../store";
import { Download, FileCheck2, FileX2, FolderOpen, X } from "lucide-react";
import { formatTime } from "../view-models";

function sizeText(bytes: number) {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const STATE_LABEL: Record<string, string> = {
  "in-progress": "下载中",
  completed: "已完成",
  failed: "下载失败",
  interrupted: "上次下载未确认完成",
  cancelled: "已取消",
};

export function DownloadsPanel({ active }: { active: boolean }) {
  const { data: downloads = [] } = useDownloads();
  const notify = useUi((s) => s.notify);
  if (!active) return null;

  return (
    <div>
      <div className={S.panelHeader}>
        <h2 className={S.panelTitle}>下载</h2>
        <Button
          variant="outline"
          id="btnClearDownloads"
          size="sm"
          disabled={!downloads.some((d) => d.state !== "in-progress")}
          title="保留正在下载的任务和已保存的文件"
          onClick={async () => {
            await api.clearDownloads();
            invalidateQueries([["downloads"]]);
            notify("已清除结束的下载记录，文件仍保留在本机");
          }}
        >
          清空记录
        </Button>
      </div>
      <div className={S.dataList} id="downloadsContainer">
        {downloads.length === 0 ? (
          <div className={S.emptyState}>
            <Download size={26} className="text-iris" />
            <p className="text-foreground">还没有下载</p>
            <p>下载完成后，可以在这里查看保存路径和打开所在文件夹。</p>
          </div>
        ) : (
          downloads.map((d) => {
            const pending = d.state === "in-progress";
            const done = d.state === "completed";
            const Icon = pending ? Download : done ? FileCheck2 : FileX2;
            return (
              <div className={S.dataRow} key={d.id} data-download-id={d.id}>
                <Icon
                  className={pending ? "text-iris" : done ? "text-[#95decb]" : "text-silver"}
                  size={20}
                />
                <div className="flex-1 min-w-0 space-y-1">
                  <p className="truncate" title={d.filename || d.url}>
                    {d.filename || d.url}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-silver">
                    <span>{d.paused ? "已暂停" : STATE_LABEL[d.state] || d.state}</span>
                    {d.receivedBytes > 0 && (
                      <span>
                        {sizeText(d.receivedBytes)}
                        {pending && d.totalBytes > 0 ? ` / ${sizeText(d.totalBytes)}` : ""}
                      </span>
                    )}
                    <span>{formatTime(d.startedAt)}</span>
                  </div>
                  {pending && (
                    <progress
                      className="block h-1 w-full accent-iris"
                      aria-label="下载进度"
                      value={d.totalBytes > 0 ? d.receivedBytes : undefined}
                      max={d.totalBytes || 1}
                    />
                  )}
                  {d.savePath && done && (
                    <p className="select-text break-all text-xs text-silver" title={d.savePath}>
                      {d.savePath}
                    </p>
                  )}
                </div>
                {(d.controllable || d.retryable) &&
                  (d.controllable
                    ? ([d.paused ? "resume" : "pause", "cancel"] as const)
                    : (["retry"] as const)
                  ).map((action) => (
                    <Button
                      key={action}
                      variant="outline"
                      size="sm"
                      onClick={async () => {
                        try {
                          await api.controlDownload(d.profileId, d.id, action);
                          if (action === "retry") notify("已请求重新下载，将由系统选择保存位置");
                        } catch {
                          notify("下载状态已变化或链接不可用", "error");
                        }
                      }}
                    >
                      {{ resume: "继续", pause: "暂停", cancel: "取消", retry: "重试" }[action]}
                    </Button>
                  ))}
                {done && (
                  <Button
                    variant="outline"
                    size="sm"
                    data-action="reveal-download"
                    disabled={!d.savePath}
                    onClick={async () => {
                      if (!(await api.revealDownload(d.id).catch(() => false)))
                        notify("找不到文件，可能已移动或删除", "error");
                    }}
                  >
                    <FolderOpen />
                    打开位置
                  </Button>
                )}
                {!pending && (
                  <Button
                    variant="outline"
                    size="icon-sm"
                    title="移除记录，保留文件"
                    aria-label="删除记录"
                    data-action="remove-download"
                    onClick={async () => {
                      await api.removeDownload(d.id);
                      invalidateQueries([["downloads"]]);
                    }}
                  >
                    <X />
                  </Button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
