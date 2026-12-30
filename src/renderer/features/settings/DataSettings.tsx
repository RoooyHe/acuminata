import { SettingsCard } from "./SettingsCard";
import * as S from "../../styles";
import { Button } from "../../components/ui/button";
import { api, invalidateQueries } from "../../api";
import { useUi } from "../../store";

export function DataSettings({ hidden }: { hidden: boolean }) {
  const notify = useUi((s) => s.notify);
  return (
    <>
      <SettingsCard topic="backup" hidden={hidden}>
        <div className="flex flex-wrap gap-3">
          <Button
            variant="outline"
            id="btnExport"
            onClick={async () => {
              const data = await api.exportData();
              const blob = new Blob([JSON.stringify(data, null, 2)], {
                type: "application/json",
              });
              const a = document.createElement("a");
              a.href = URL.createObjectURL(blob);
              a.download = `site-history-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              notify("数据已导出");
            }}
          >
            导出 JSON 数据
          </Button>
          <Button
            variant="outline"
            id="btnBackup"
            onClick={async () => {
              try {
                const file = await api.backupDatabase();
                notify(`已备份到 ${file}`);
              } catch (e: any) {
                notify(`备份失败：${e?.message || e}`, "error");
              }
            }}
          >
            备份数据库
          </Button>
        </div>
      </SettingsCard>
      <SettingsCard topic="clear" hidden={hidden}>
        <p className={S.sectionDesc}>
          永久清空所有登记站点的作品访问记录，并影响作品归属和计分。网页历史会保留。
        </p>
        <Button
          className="self-start"
          variant="destructive"
          id="btnClear"
          onClick={async () => {
            if (
              !confirm(
                "永久清空所有登记站点的作品访问记录？此操作影响作品归属和计分，网页历史会保留。",
              )
            )
              return;
            await api.clearRecords();
            invalidateQueries([["records"], ["works"], ["stats"], ["health"]]);
            notify("记录已清空");
          }}
        >
          清空作品访问记录
        </Button>
      </SettingsCard>
    </>
  );
}
