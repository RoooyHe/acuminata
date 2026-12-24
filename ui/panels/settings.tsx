// 设置：追踪开关、监控站点、适配器包（.ata）、AI 配置、导出与清空。

import hsck from "../../docs/adapters/hsck.ata?raw";
import { useRef, useState } from "react";
import { Badge } from "../components/ui/badge";
import { Card } from "../components/ui/card";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import { Label } from "../components/ui/label";
import { cn } from "cn";
import { Switch } from "../components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Input } from "../components/ui/input";
import {
  api,
  useAdapterPackages,
  useAiConfig,
  useClashStatus,
  useGatewayAudit,
  useGatewayGrants,
  useGatewayTools,
  invalidateQueries,
  useStats,
  useWatchlist,
} from "../api";
import { useUi } from "../store";
import { escapeHtml } from "../view-models";

const sections = ["站点", "适配器", "AI 与授权", "网络", "数据"] as const;

export function SettingsPanel() {
  const [section, setSection] = useState<(typeof sections)[number]>("站点");
  const { data: watchlist = [] } = useWatchlist();
  const { data: stats } = useStats();
  const { data: adapters = [] } = useAdapterPackages();
  const packages = adapters.filter((pkg) => pkg.format === "ata");
  const scriptPackages = packages.filter((pkg) => pkg.enabled && pkg.script);
  const { data: aiConfig } = useAiConfig();
  const { data: clash } = useClashStatus();
  const { data: gatewayTools = [] } = useGatewayTools();
  const { data: grants = [] } = useGatewayGrants();
  const { data: audit = [] } = useGatewayAudit();
  const notify = useUi((s) => s.notify);

  const fileInput = useRef<HTMLInputElement>(null);

  const [enabledDraft, setEnabled] = useState<boolean>();
  const enabled = enabledDraft ?? stats?.enabled ?? true;
  const [domain, setDomain] = useState("");
  const [label, setLabel] = useState("");
  const [color, setColor] = useState("#5b8dee");
  const [regexFilter, setRegexFilter] = useState("");
  const [regexTarget, setRegexTarget] = useState("url");
  const [providerDraft, setProvider] = useState<string>();
  const [endpointDraft, setEndpoint] = useState<string>();
  const [keyDraft, setApiKey] = useState<string>();
  const [modelDraft, setModel] = useState<string>();
  const provider = providerDraft ?? aiConfig?.provider ?? "ollama";
  const endpoint = endpointDraft ?? aiConfig?.endpoint ?? "http://127.0.0.1:11434";
  const apiKey = keyDraft ?? aiConfig?.apiKey ?? "";
  const model = modelDraft ?? aiConfig?.model ?? "qwen2.5:7b";
  const [clashSource, setClashSource] = useState("");
  const [clashCorePath, setClashCorePath] = useState("");

  const counts = stats?.domainCounts || {};

  return (
    <>
      <h2 className={S.panelTitle}>设置</h2>
      <div className="flex flex-col gap-4 max-w-[900px]">
        <nav aria-label="设置分组" className="flex gap-2 flex-wrap mb-1">
          {sections.map((name) => (
            <Button
              key={name}
              variant="outline"
              size="sm"
              className={cn(section === name && "text-iris border-iris/50")}
              aria-pressed={section === name}
              onClick={() => setSection(name)}
            >
              {name}
            </Button>
          ))}
        </nav>
        <Card hidden={section !== "站点"} className="p-5 gap-4">
          <div className={S.sectionTitle}>访问追踪</div>
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <Label id="toggleLabel" htmlFor="enabledToggle">
              {enabled ? "追踪开启中" : "追踪已暂停"}
            </Label>
            <Switch
              id="enabledToggle"
              checked={enabled}
              onCheckedChange={async (next) => {
                setEnabled(next);
                try {
                  await api.setEnabled(next);
                  invalidateQueries([["stats"]]);
                } catch {
                  setEnabled(undefined);
                  notify("未能更改追踪设置", "error");
                }
              }}
            />
          </div>
        </Card>

        <Card hidden={section !== "站点"} className="p-5 gap-4">
          <div className={S.sectionTitle}>添加站点</div>
          <div className={S.formRow}>
            <input
              type="text"
              id="inputDomain"
              className={S.formInput}
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="域名 (e.g. 123.com)"
            />
            <input
              type="text"
              id="inputLabel"
              className={S.formInput}
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="备注分组 (伪装组)"
            />
            <input
              type="color"
              id="inputColor"
              value={color}
              onChange={(event) => setColor(event.target.value)}
              style={{
                width: 40,
                height: 38,
                border: "none",
                background: "none",
                cursor: "pointer",
              }}
            />
          </div>
          <div className={S.formRow}>
            <Select value={regexTarget} onValueChange={setRegexTarget}>
              <SelectTrigger id="inputRegexTarget" className={S.formInput} style={{ flex: 0.4 }}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="url">匹配 URL</SelectItem>
                <SelectItem value="title">匹配标题</SelectItem>
              </SelectContent>
            </Select>
            <input
              type="text"
              id="inputRegexFilter"
              className={S.formInput}
              value={regexFilter}
              onChange={(event) => setRegexFilter(event.target.value)}
              placeholder="正则过滤规则 (可选)"
            />
            <Button
              variant="default"
              id="btnAdd"
              onClick={async () => {
                const clean = domain
                  .trim()
                  .toLowerCase()
                  .replace(/^https?:\/\//, "")
                  .replace(/\/.*$/, "");
                if (!clean) return notify("请输入域名", "error");
                const ok = await api.addToWatchlist({
                  domain: clean,
                  label,
                  color,
                  regexFilter,
                  regexTarget,
                });
                if (!ok) return notify("这个域名已经在监控列表里了", "error");
                setDomain("");
                setLabel("");
                setRegexFilter("");
                invalidateQueries([["watchlist"], ["stats"]]);
                notify("监控已添加");
              }}
            >
              添加站点
            </Button>
          </div>
        </Card>

        <Card hidden={section !== "站点"} className="p-5 gap-4">
          <div className={S.sectionTitle}>已登记站点</div>
          <div id="watchlist" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {watchlist.length === 0 ? (
              <div style={{ color: "var(--muted-fg)", fontSize: 12 }}>暂无监控站点</div>
            ) : (
              watchlist.map((entry) => (
                <div
                  key={entry.domain}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "8px 12px",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    background: "#1a1a1a",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: "50%",
                        background: entry.color,
                      }}
                    />
                    <span style={{ fontFamily: "var(--font-mono)", fontWeight: 600 }}>
                      {escapeHtml(entry.domain)}
                    </span>
                    <Badge variant="outline" className={S.badge}>
                      {escapeHtml(entry.label || "未命名")}
                    </Badge>
                    {entry.regexFilter ? (
                      <span
                        style={{ color: "var(--warning)", fontSize: 10 }}
                        title={`正则: ${escapeHtml(entry.regexFilter)}`}
                      >
                        [.*]
                      </span>
                    ) : null}
                    {entry.managedBy ? (
                      <Badge variant="outline" className={S.badge} title="由 .ata 包托管：删包才停">
                        包 · {escapeHtml(entry.managedBy)}
                      </Badge>
                    ) : null}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span
                      style={{
                        fontFamily: "var(--font-mono)",
                        fontSize: 11,
                        color: "var(--muted-fg)",
                      }}
                    >
                      {counts[entry.label || entry.domain] || 0} hits
                    </span>
                    {entry.managedBy ? null : (
                      <Button
                        variant="outline"
                        data-action="remove-entry"
                        data-domain={escapeHtml(entry.domain)}
                        style={{ padding: "2px 6px" }}
                        onClick={async () => {
                          if (!confirm(`停止监控 ${entry.domain}？`)) return;
                          await api.removeFromWatchlist(entry.domain);
                          invalidateQueries([["watchlist"], ["stats"]]);
                        }}
                      >
                        ×
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>

        <Card hidden={section !== "适配器"} className="p-5 gap-4">
          <div className={S.sectionTitle}>适配器包（.ata）</div>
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
          {!packages.some(
            (pkg) => pkg.file === "1wck.ata" || pkg.sites.includes("666.1wck.cc"),
          ) && (
            <Button
              variant="outline"
              onClick={async () => {
                try {
                  await api.loadAdapterPackage(hsck, "hsck.ata");
                  invalidateQueries([["adapterPackages"], ["watchlist"], ["stats"]]);
                  notify("已登记 HSCK 镜像组，可在候选面板同步目录");
                } catch (e) {
                  notify(String(e), "error");
                }
              }}
            >
              登记 HSCK 的 13 个镜像域名，启用评分、观看标记、广告过滤和播放器接管
            </Button>
          )}
          <div className={S.formRow}>
            <Input type="file" id="inputAtaFile" accept=".ata" ref={fileInput} />
            <Button
              variant="default"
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
          <div style={{ color: "var(--muted-fg)", fontSize: 12 }}>
            包把能力（评分 / 广告过滤 / 播放器接管）绑到站点上，格式见 docs/ata.md。
          </div>
          <div id="ataList" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {packages.length === 0 ? (
              <div style={{ color: "var(--muted-fg)", fontSize: 12 }}>还没有加载 .ata 包</div>
            ) : (
              packages.map((pkg) => (
                <div
                  key={pkg.file}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    padding: "8px 12px",
                    border: "1px solid var(--border)",
                    borderRadius: 6,
                    background: "#1a1a1a",
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13 }}>{escapeHtml(pkg.name)}</div>
                    <div
                      style={{
                        color: "var(--muted-fg)",
                        fontSize: 11,
                        fontFamily: "var(--font-mono)",
                      }}
                    >
                      {escapeHtml(pkg.file)} · {pkg.origin === "user" ? "用户包" : "内置"}
                      {pkg.sites.length ? " · " + escapeHtml(pkg.sites.join(", ")) : ""}
                      {Object.entries(pkg.openDomains ?? {}).map(([group,host]) => (
                        <div key={group}>镜像组 {group} · 默认打开 {host}</div>
                      ))}
                    </div>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                      {pkg.capabilities.map((cap) => (
                        <Badge key={cap.id} variant="outline" className={S.badge}>
                          {escapeHtml(cap.label)}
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
                      <Button
                        variant="outline"
                        type="button"
                        aria-pressed={pkg.enabled}
                        onClick={async () => {
                          try {
                            await api.setAdapterPackageEnabled(pkg.file, !pkg.enabled);
                          } catch (error) {
                            notify(String((error as Error)?.message || error), "error");
                          }
                        }}
                      >
                        {pkg.enabled ? "停用" : "启用"}
                      </Button>
                    )}
                    {pkg.origin === "user" ? (
                      <Button
                        variant="outline"
                        data-action="remove-ata"
                        data-file={escapeHtml(pkg.file)}
                        style={{ padding: "2px 8px" }}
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
        </Card>

        <Card hidden={section !== "AI 与授权"} className="p-5 gap-4">
          <div className={S.sectionTitle}>AI 模型配置</div>
          <div className={S.formRow}>
            <Select value={provider} onValueChange={setProvider}>
              <SelectTrigger id="inputAiProvider" className={S.formInput} style={{ flex: 0.4 }}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ollama">Ollama</SelectItem>
                <SelectItem value="openai">OpenAI</SelectItem>
                <SelectItem value="anthropic">Anthropic</SelectItem>
              </SelectContent>
            </Select>
            <input
              type="text"
              id="inputAiEndpoint"
              className={S.formInput}
              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder="Endpoint (e.g. http://127.0.0.1:11434)"
            />
            <input
              type="password"
              id="inputAiApiKey"
              className={S.formInput}
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="API Key (可选)"
            />
            <input
              type="text"
              id="inputAiModel"
              className={S.formInput}
              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="Model (e.g. qwen2.5:7b)"
            />
            <Button
              variant="default"
              id="btnSaveAiConfig"
              onClick={async () => {
                await api.setAiConfig({ provider, endpoint, apiKey, model });
                setEndpoint(undefined);
                invalidateQueries([["aiConfig"], ["metadata"]]);
                notify("AI 配置已保存");
              }}
            >
              保存配置
            </Button>
          </div>
        </Card>

        <Card hidden={section !== "AI 与授权"} className="p-5 gap-4">
          <div className={S.sectionTitle}>Agent 能力授权</div>
          <div className={S.sectionDesc}>
            Agent 默认什么都不能做。下面每一项是一次授权：范围与有效期都写在授权里，撤销后立刻失效；
            每次调用都会记进审计。
          </div>
          <div className={S.dataList} id="gatewayGrants">
            {grants.length === 0 ? (
              <div style={{ padding: 12, color: "var(--muted-fg)" }}>还没有任何授权</div>
            ) : (
              grants.map((g) => (
                <div className={S.dataRow} key={g.id} data-grant-id={g.id}>
                  <span className={S.dataMain}>{g.subject}</span>
                  <span className={S.dataSub}>{g.capability}</span>
                  <span className={S.dataSub}>{g.scope || "全部范围"}</span>
                  <span className={S.dataSub}>
                    {g.expiresAt ? `到 ${new Date(g.expiresAt).toLocaleTimeString()}` : "长期"}
                  </span>
                  <Button
                    variant="outline"
                    data-action="revoke-grant"
                    onClick={async () => {
                      await api.revokeCapability(g.id);
                      invalidateQueries([["gateway", "grants"]]);
                      notify("授权已撤销");
                    }}
                  >
                    撤销
                  </Button>
                </div>
              ))
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 12 }}>
            {gatewayTools.map((t) => (
              <Button
                variant="outline"
                key={t.name}
                data-action="grant-capability"
                data-capability={t.capability}
                onClick={async () => {
                  await api.grantCapability("agent", t.capability, undefined, 30 * 60 * 1000);
                  invalidateQueries([["gateway", "grants"]]);
                  notify(`已授权 ${t.capability}（30 分钟）`);
                }}
              >
                授权 {t.capability}
              </Button>
            ))}
          </div>
          {scriptPackages.length > 0 ? (
            <>
              <div className={S.sectionDesc} style={{ marginTop: 12 }}>
                脚本包要用到的内核能力（脚本在沙箱里跑，每次调用照样过网关、留审计）：
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
                {scriptPackages.flatMap((pkg) =>
                  pkg.permissions.map((capability) => (
                    <Button
                      variant="outline"
                      key={`${pkg.id}:${capability}`}
                      data-action="grant-plugin-capability"
                      data-subject={`plugin:${pkg.id}`}
                      data-capability={capability}
                      onClick={async () => {
                        await api.grantCapability(
                          `plugin:${pkg.id}`,
                          capability,
                          undefined,
                          30 * 60 * 1000,
                        );
                        invalidateQueries([["gateway", "grants"]]);
                        notify(`已授权 plugin:${pkg.id} 用 ${capability}（30 分钟）`);
                      }}
                    >
                      授权 plugin:{pkg.id} → {capability}
                    </Button>
                  )),
                )}
              </div>
            </>
          ) : null}
          <div className={S.sectionDesc} style={{ marginTop: 12 }}>
            最近调用（被拒的也在）：
          </div>
          <div className={S.dataList} id="gatewayAudit">
            {audit.length === 0 ? (
              <div style={{ padding: 12, color: "var(--muted-fg)" }}>还没有调用记录</div>
            ) : (
              audit.map((a) => (
                <div className={S.dataRow} key={a.id}>
                  <span className={S.dataSub}>{new Date(a.timestamp).toLocaleTimeString()}</span>
                  <span className={S.dataMain}>{a.tool}</span>
                  <span className={S.dataSub}>{a.capability}</span>
                  <span className={S.dataSub}>{a.outcome}</span>
                  {a.resultHash ? (
                    <span className={S.dataSub}>
                      {a.resultHash.slice(0, 8)} · {a.resultBytes}B
                    </span>
                  ) : null}
                </div>
              ))
            )}
          </div>
        </Card>

        <Card hidden={section !== "网络"} className="p-5 gap-4">
          <div className={S.sectionTitle}>代理内核（Clash）</div>
          <div className={S.sectionDesc}>
            加载机场的 Clash
            订阅，站点页与视频流量都走内核；开始播放时自动测速并切到延迟最低的节点。
          </div>
          <div className={S.formRow}>
            <input
              type="text"
              id="inputClashSource"
              className={S.formInput}
              value={clashSource}
              onChange={(event) => setClashSource(event.target.value)}
              placeholder="机场订阅地址（Clash 格式），也可以直接粘贴 YAML"
            />
            <Button
              variant="outline"
              id="btnClashLoad"
              onClick={async () => {
                if (!clashSource.trim()) return notify("请先填订阅地址或粘贴配置", "error");
                try {
                  await api.loadClashConfig(clashSource);
                  invalidateQueries([["clash"]]);
                  notify("配置已加载，内核已启动");
                } catch (e: any) {
                  notify(`加载失败：${e?.message || e}`, "error");
                }
              }}
            >
              加载并启动
            </Button>
          </div>
          <div className={S.formRow}>
            <input
              type="text"
              id="inputClashCore"
              className={S.formInput}
              value={clashCorePath}
              onChange={(event) => setClashCorePath(event.target.value)}
              placeholder="内核可执行文件路径（留空则自动找本机的 mihomo / clash）"
            />
            <Button
              variant="outline"
              id="btnClashCore"
              onClick={async () => {
                try {
                  await api.setClashCorePath(clashCorePath);
                  invalidateQueries([["clash"]]);
                  notify("内核路径已保存");
                } catch (e: any) {
                  notify(`保存失败：${e?.message || e}`, "error");
                }
              }}
            >
              保存内核路径
            </Button>
          </div>
          <div className={S.dataSub}>
            {clash?.running
              ? `运行中 · ${clash.proxyUrl} · 当前节点 ${clash.current || "未选择"}`
              : "内核未运行"}
            {clash?.corePath ? ` · 内核 ${clash.corePath}` : " · 没找到内核（mihomo / clash）"}
            {clash?.error ? ` · ${clash.error}` : ""}
          </div>
          <div className={S.formRow}>
            <Button
              variant="outline"
              id="btnClashTest"
              disabled={!clash?.running}
              onClick={async () => {
                try {
                  await api.testClashDelays();
                  invalidateQueries([["clash"]]);
                } catch (e: any) {
                  notify(`测速失败：${e?.message || e}`, "error");
                }
              }}
            >
              测速
            </Button>
            <Button
              variant="outline"
              id="btnClashStart"
              disabled={clash?.running}
              onClick={async () => {
                try {
                  await api.startClash();
                  invalidateQueries([["clash"]]);
                } catch (e: any) {
                  notify(`启动失败：${e?.message || e}`, "error");
                }
              }}
            >
              启动
            </Button>
            <Button
              variant="outline"
              id="btnClashStop"
              disabled={!clash?.running}
              onClick={async () => {
                await api.stopClash();
                invalidateQueries([["clash"]]);
              }}
            >
              停止
            </Button>
          </div>
          <div className={S.dataList}>
            {(clash?.nodes || []).length === 0 ? (
              <div className={S.dataRow}>
                <span className={S.dataSub}>没有节点</span>
              </div>
            ) : (
              (clash?.nodes || []).map((node) => (
                <button
                  key={node.name}
                  type="button"
                  className={`${S.dataRow} w-full text-left`}
                  onClick={async () => {
                    try {
                      await api.selectClashNode(node.name);
                      invalidateQueries([["clash"]]);
                    } catch (e: any) {
                      notify(`切换失败：${e?.message || e}`, "error");
                    }
                  }}
                >
                  <span className={S.dataMain}>{node.name}</span>
                  <Badge variant="outline" className={S.badge}>
                    {node.type}
                  </Badge>
                  <span className={S.dataSub}>
                    {node.delay === null ? "—" : `${node.delay} ms`}
                  </span>
                  {node.name === clash?.current ? <Badge variant="outline">当前</Badge> : null}
                </button>
              ))
            )}
          </div>
        </Card>

        <div hidden={section !== "数据"} className="flex flex-wrap gap-3">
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
          <Button
            variant="destructive"
            id="btnClear"
            onClick={async () => {
              if (!confirm("警告：将永久清空所有浏览记录！")) return;
              await api.clearRecords();
              invalidateQueries([["records"], ["works"], ["stats"], ["health"]]);
              notify("记录已清空");
            }}
          >
            清空所有历史记录
          </Button>
        </div>
      </div>
    </>
  );
}
