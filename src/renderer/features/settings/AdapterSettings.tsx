import { hsck, HSCK_FILE, isHsckInstalled, mirrorCount } from "../../hsck";
import { useRef, useState } from "react";
import { Badge } from "../../components/ui/badge";
import { SettingsCard } from "./SettingsCard";
import * as S from "../../styles";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { AtaJsonEditor, getJsonError, formatJson } from "../../components/AtaJsonEditor";
import { type AdapterPackage, api, invalidateQueries } from "../../api";
import { useUi } from "../../store";

export function AdapterSettings({
  hidden,
  packages,
}: {
  hidden: boolean;
  packages: AdapterPackage[];
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const notify = useUi((s) => s.notify);
  const [editor, setEditor] = useState<{ file: string; name: string; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [editorError, setEditorError] = useState<string | null>(null);

  async function editPackage(pkg: AdapterPackage) {
    try {
      const text = await api.readAdapterPackage(pkg.file);
      setEditor({ file: pkg.file, name: pkg.name, text });
      setEditorError(null);
    } catch (e) {
      const message = String((e as Error)?.message || e);
      setEditorError(message);
      notify(message, "error");
    }
  }

  async function savePackage() {
    if (!editor) return;
    const syntaxError = getJsonError(editor.text);
    if (syntaxError) {
      setEditorError(`第 ${syntaxError.line} 行：${syntaxError.message}`);
      return;
    }
    setSaving(true);
    try {
      await api.saveAdapterPackage(editor.file, editor.text);
      invalidateQueries([["adapterPackages"], ["watchlist"], ["stats"], ["health"]]);
      notify(`已保存 ${editor.file}`);
      setEditor(null);
      setEditorError(null);
    } catch (e) {
      const message = String((e as Error)?.message || e);
      setEditorError(message);
      notify(message, "error");
    } finally {
      setSaving(false);
    }
  }

  function formatPackage() {
    if (!editor) return;
    const syntaxError = getJsonError(editor.text);
    if (syntaxError) {
      setEditorError(`第 ${syntaxError.line} 行：${syntaxError.message}`);
      return;
    }
    setEditor({ ...editor, text: formatJson(editor.text) });
    setEditorError(null);
  }

  return (
    <>
      <SettingsCard topic="adapters" hidden={hidden}>
        {packages.some((pkg) => pkg.enabled && pkg.needsMetadataRules) && (
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await api.catalogControl("upgrade", hsck);
                invalidateQueries([["adapterPackages"], ["catalog"]]);
                notify("已补充作者与标签识别规则，后续同步与访问会采集新字段");
              } catch (e) {
                notify(String(e), "error");
              }
            }}
          >
            更新 HSCK 作者与标签识别规则
          </Button>
        )}
        {!packages.some(isHsckInstalled) && (
          <div className="flex items-center justify-between gap-4 border-b pb-3">
            <p className={S.sectionDesc}>
              登记 HSCK 的 {mirrorCount} 个镜像域名，同时启用评分、观看标记、广告过滤和播放器接管。
            </p>
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await api.loadAdapterPackage(hsck, HSCK_FILE);
                  invalidateQueries([["adapterPackages"], ["watchlist"], ["stats"]]);
                  notify("已登记 HSCK 镜像组，可在候选面板同步目录");
                } catch (e) {
                  notify(String(e), "error");
                }
              }}
            >
              登记镜像组
            </Button>
          </div>
        )}
        <div className={S.formRow}>
          <Input
            className="min-w-40 flex-1"
            aria-label="适配器文件"
            type="file"
            id="inputAtaFile"
            accept=".ata"
            ref={fileInput}
          />
          <Button
            variant="outline"
            id="btnLoadAta"
            onClick={async () => {
              const file = fileInput.current?.files?.[0];
              if (!file) return notify("先选一个 .ata 文件", "error");
              try {
                const text = await file.text();
                await api.loadAdapterPackage(text, file.name);
                invalidateQueries([["adapterPackages"], ["watchlist"], ["stats"]]);
                notify(`已加载 ${file.name}`);
              } catch (e) {
                notify(String((e as Error)?.message || e), "error");
              } finally {
                if (fileInput.current) fileInput.current.value = "";
              }
            }}
          >
            加载 .ata
          </Button>
          <Button
            variant="outline"
            id="btnReloadAdapters"
            onClick={async () => {
              try {
                await api.reloadAdapters();
                invalidateQueries([["adapterPackages"], ["watchlist"], ["stats"], ["health"]]);
                notify("适配器已重新加载");
              } catch (e) {
                notify(String((e as Error)?.message || e), "error");
              }
            }}
          >
            重新加载
          </Button>
        </div>
        <div className="text-xs text-muted-foreground">
          包把能力（评分 / 广告过滤 / 播放器接管）绑到站点上，格式见
          docs/ata.md。用户包正文保存在应用用户数据目录的 adapters/，不是数据库；内置包只读。
        </div>
        <div id="ataList" className="divide-y">
          {packages.length === 0 ? (
            <div className="text-xs text-muted-foreground">还没有加载 .ata 包</div>
          ) : (
            packages.map((pkg) => (
              <div key={pkg.file} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0 break-all">
                  <div className="text-[13px]">{pkg.name}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {pkg.file} · {pkg.origin === "user" ? "用户包" : "内置"}
                    {pkg.sites.length ? " · " + pkg.sites.join(", ") : ""}
                    {Object.entries(pkg.openDomains ?? {}).map(([group, host]) => (
                      <div key={group}>
                        镜像组 {group} · 默认打开 {host}
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5 mt-1.5">
                    {pkg.capabilities.map((cap) => (
                      <Badge key={cap.id} variant="outline" className={S.badge}>
                        {cap.label}
                      </Badge>
                    ))}
                    {pkg.script ? (
                      <Badge variant="outline" className={S.badge} data-script-package={pkg.id}>
                        脚本 · {pkg.tools.length} 个工具
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 gap-2">
                  {pkg.format === "ata" && (
                    <>
                      {pkg.origin === "user" ? (
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          data-action="edit-ata"
                          data-file={pkg.file}
                          onClick={() => void editPackage(pkg)}
                        >
                          编辑
                        </Button>
                      ) : null}
                      <Button
                        variant="outline"
                        size="sm"
                        type="button"
                        aria-pressed={pkg.enabled}
                        onClick={async () => {
                          try {
                            await api.setAdapterPackageEnabled(pkg.file, !pkg.enabled);
                            invalidateQueries([["adapterPackages"], ["watchlist"], ["stats"]]);
                          } catch (error) {
                            notify(String((error as Error)?.message || error), "error");
                          }
                        }}
                      >
                        {pkg.enabled ? "停用" : "启用"}
                      </Button>
                    </>
                  )}
                  {pkg.origin === "user" ? (
                    <Button
                      variant="outline"
                      data-action="remove-ata"
                      data-file={pkg.file}
                      size="sm"
                      onClick={async () => {
                        await api.removeAdapterPackage(pkg.file);
                        invalidateQueries([["adapterPackages"], ["watchlist"], ["stats"]]);
                        notify("包已删除");
                      }}
                    >
                      删除
                    </Button>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </div>
        {editor ? (
          <div className="mt-4 border-t border-border pt-4" data-ata-editor={editor.file}>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-[13px]">编辑 {editor.name}</div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {editor.file}
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={formatPackage}
                  disabled={saving}
                >
                  格式化
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => {
                    setEditor(null);
                    setEditorError(null);
                  }}
                  disabled={saving}
                >
                  取消
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => void savePackage()}
                  disabled={saving}
                >
                  {saving ? "保存中…" : "保存并重载"}
                </Button>
              </div>
            </div>
            <AtaJsonEditor
              value={editor.text}
              onChange={(text) => {
                setEditor((current) => (current ? { ...current, text } : current));
                setEditorError(null);
              }}
              disabled={saving}
            />
            {editorError ? (
              <p className="mt-2 text-[11px] text-destructive" role="alert">
                {editorError}
              </p>
            ) : (
              <p className="mt-2 text-[11px] text-muted-foreground">
                保存前会重新校验 .ata 格式。校验失败时不会覆盖原文件。
              </p>
            )}
          </div>
        ) : null}
      </SettingsCard>
    </>
  );
}
