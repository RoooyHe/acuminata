// 候选：抓来还没排序的条目（ADR-0005）。排序成推荐在 AI 助理面板。

import { useState } from "react";
import { cn } from "cn";
import { Badge } from "../components/ui/badge";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { Input } from "../components/ui/input";
import {
  type CatalogRow,
  type TagFacet,
  type CatalogPatch,
  useInsights,
  useCatalogSync,
  useMetadata,
  api,
  fire,
  useCatalog,
  useCandidates,
  invalidateQueries,
} from "../api";
import { useUi } from "../store";
import { escapeHtml } from "../view-models";

export function CandidatesPanel() {
  const { data: candidates = [] } = useCandidates();
  const notify = useUi((s) => s.notify);

  const [directory, setDirectory] = useState(false);
  const [busy, setBusy] = useState(false);
  // 按分组筛选：候选来自不同站点/列表页，条目多了以后只看一组。
  const [group, setGroup] = useState("all");
  const groups = Array.from(
    new Set(candidates.map((c: any) => c.groupLabel || c.domain).filter(Boolean)),
  ) as string[];
  const visible =
    group === "all"
      ? candidates
      : candidates.filter((c: any) => (c.groupLabel || c.domain) === group);

  const run = async (op: "agent" | "next" | "fetch" | "clear" | "rank") => {
    setBusy(true);
    try {
      if (op === "fetch" || op === "next") {
        const res = await api.fetchCandidates(op === "next");
        if (res.failures && res.failures.length) {
          notify(`抓取失败：${JSON.stringify(res.failures[0])}`, "error");
        } else {
          notify(
            res.fetched
              ? `同步 ${res.fetched} 页，新增候选 ${res.inserted} 条，更新 ${res.updated} 条，可续采 ${res.remaining} 个分类`
              : op === "next"
                ? "没有待续采的分类"
                : "请先在设置里登记带列表的站点",
          );
        }
      } else if (op === "clear") {
        if (!confirm("清空所有候选？")) return;
        await api.clearCandidates();
        notify("候选已清空");
      } else {
        if (op === "agent") {
          if (
            !confirm(
              "将最多 20 条候选的标题、本地分数和推荐理由（可能包含作者、标签与兴趣）发给已配置的模型重排？",
            )
          )
            return;
          const result = await api.rankWithAgent();
          notify(
            result.model
              ? `Agent 已重排 ${Math.min(result.count, 20)} 条候选`
              : result.count
                ? "模型未返回有效排序，已保留本地推荐"
                : "暂无可推荐作品",
          );
          invalidateQueries([["recommendations"]]);
          return;
        }
        const count = await api.rankCandidates();
        notify(count > 0 ? `排出 ${count} 条推荐` : "没有可推荐的候选（都看过了？）");
      }
      invalidateQueries([["catalog"], ["candidates"], ["recommendations"]]);
    } catch (e) {
      notify(String((e as Error)?.message || e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className={S.panelTitle} style={{ marginBottom: 4 }}>
            {directory ? "作品目录" : "候选"}
          </h2>
          <div style={{ color: "var(--muted-fg)", fontSize: 12 }} id="candidatesStatus">
            {directory
              ? "清空候选不会删除目录。每次每个分类同步一页。"
              : "从适配器声明的列表页抓来、还没排序的条目。"}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button id="btnCatalogToggle" variant="outline" onClick={() => setDirectory(!directory)}>
            {directory ? "返回候选" : "作品目录"}
          </Button>
          {directory ? (
            <Button variant="outline" disabled={busy} onClick={() => run("next")}>
              继续同步
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                id="btnCandidatesClear"
                disabled={busy}
                onClick={() => run("clear")}
              >
                清空
              </Button>
              <Button
                variant="outline"
                id="btnCandidatesRank"
                disabled={busy}
                onClick={() => run("rank")}
              >
                排序成推荐
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => run("agent")}>
                Agent 重排
              </Button>
            </>
          )}
          <Button
            variant="outline"
            id="btnCandidatesFetch"
            disabled={busy}
            onClick={() => run("fetch")}
          >
            {busy ? "处理中…" : directory ? "同步首页" : "抓取候选"}
          </Button>
        </div>
      </div>
      {directory ? (
        <CatalogPanel />
      ) : (
        <>
          <div className={S.toolbar}>
            <span className={S.dataSub} style={{ flex: 1 }}>
              显示最近 {candidates.length} 条候选
            </span>
            <Select value={group} onValueChange={setGroup}>
              <SelectTrigger id="candidatesGroupFilter" size="sm" className={S.filterSelect}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部分组</SelectItem>
                {groups.map((g) => (
                  <SelectItem key={g} value={g}>
                    {g}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className={S.dataList} id="candidatesContainer">
            {visible.length === 0 ? (
              <div style={{ padding: 40, textAlign: "center", color: "var(--muted-fg)" }}>
                暂无候选。点「抓取候选」从已登记站点的列表页抓一批。
              </div>
            ) : (
              visible.map((candidate: any) => {
                let cover = "";
                try {
                  cover = (JSON.parse(candidate.fields) || {}).cover || "";
                } catch (e) {
                  cover = "";
                }
                return (
                  <div key={candidate.id} className={S.dataItem} id={`cand-${candidate.id}`}>
                    {cover ? (
                      <img
                        src={cover}
                        loading="lazy"
                        style={{
                          width: 56,
                          height: 80,
                          objectFit: "cover",
                          borderRadius: 4,
                          flex: "0 0 auto",
                        }}
                      />
                    ) : null}
                    <div className={S.itemBody}>
                      <div className={S.itemTitle}>
                        {escapeHtml(candidate.title || candidate.url)}
                      </div>
                      <div className={S.itemMeta}>
                        <Badge variant="outline" className={S.badge}>
                          {escapeHtml(candidate.groupLabel || candidate.domain)}
                        </Badge>
                        <span className={S.itemUrl}>
                          {escapeHtml(
                            `${candidate.listName ? candidate.listName + " · " : ""}${candidate.domain}`,
                          )}
                        </span>
                      </div>
                    </div>
                    <div className={S.itemActions}>
                      <button
                        className={S.pinBtn}

                        data-action="candidate-open"
                        data-url={escapeHtml(candidate.url)}
                        onClick={() => fire(api.openUrl(candidate.url))}
                      >
                        打开
                      </button>
                      <button
                        className={S.pinBtn}

                        style={{ color: "var(--muted-fg)" }}
                        data-action="candidate-remove"
                        data-id={candidate.id}
                        onClick={async () => {
                          fire(api.removeCandidate(candidate.id));
                          invalidateQueries([["candidates"]]);
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </>
      )}
    </>
  );
}

export function CatalogPanel({
  rated = false,
  center = false,
  clean = false,
  initialCategory = "",
}: { rated?: boolean; center?: boolean; clean?: boolean; initialCategory?: string } = {}) {
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState(initialCategory);
  const [facets, setFacets] = useState<TagFacet[]>([]);
  const [group, setGroup] = useState("场景");
  const [filterTerm, setFilterTerm] = useState("");
  function toggleFacet(t: TagFacet) {
    const next = facets.filter((v) => v.group !== t.group || v.label !== t.label);
    if (next.length === facets.length) {
      if (next.length >= 12) {
        notify("最多同时筛选 12 个标签", "error");
        return;
      }
      next.push({ group: t.group, label: t.label });
    }
    setFacets(next);
    setPage(1);
  }
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [rating, setRating] = useState(rated ? -1 : 0);
  const [author, setAuthor] = useState("");
  const [tag, setTag] = useState("");
  const [quality, setQuality] = useState("");
  const [report, setReport] = useState(false);
  const insights = useInsights(report);
  const [editing, setEditing] = useState("");
  const notify = useUi((s) => s.notify);
  async function save(row: CatalogRow, patch: CatalogPatch) {
    try {
      await api.editCatalog(row.url, patch);
      invalidateQueries([["catalog"], ["records"], ["catalog-insights"]]);
      setEditing("");
      if (data?.rows.length === 1 && page > 1) setPage(1);
    } catch (err) {
      notify(String(err), "error");
    }
  }
  const { data, error } = useCatalog({
    clean,
    facets,
    page,
    category,
    search,
    status,
    rating,
    author,
    tag,
    quality,
  });
  if (error) return <p role="alert">{error.message}</p>;
  return (
    <>
      {clean && (
        <section className="mb-5 space-y-3 rounded-lg border p-4 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <strong>本地分词 · {category || "全部分类"}</strong>
            {data?.labels
              ?.filter((t) => t.group === "状态")
              .map((t) => (
                <Button
                  key={t.label}
                  variant="outline"
                  size="sm"
                  aria-pressed={facets.some((v) => v.group === t.group && v.label === t.label)}
                  onClick={() => toggleFacet(t)}
                >
                  {t.label} · {t.total.toLocaleString()}
                </Button>
              ))}
          </div>
          <p className="text-xs text-muted-foreground">
            自动分词并合并同义词，无需密钥。新增覆盖指通过本地标题规则补上内容标签的作品。结果用于筛选和推荐，保留原始标签，手动编辑优先。多选时只显示同时符合的作品。
          </p>
          <div className="flex flex-wrap gap-2">
            {[
              "场景",
              "角色",
              "关系",
              "造型",
              "活动",
              "形式",
              "视角",
              "时长",
              "版本",
              "来源",
              "其他",
            ].map((g) => (
              <Button
                variant="outline"
                size="sm"
                key={g}
                aria-pressed={group === g}
                className={group === g ? "border-foreground text-foreground" : ""}
                onClick={() => {
                  setGroup(g);
                  setFilterTerm("");
                }}
              >
                {g}
              </Button>
            ))}
          </div>
          <div className="flex max-h-40 flex-wrap gap-2 overflow-auto">
            {group === "来源" && (
              <Input
                className="max-w-44"
                placeholder="搜索平台、厂牌或编号"
                value={filterTerm}
                onChange={(e) => setFilterTerm(e.target.value)}
              />
            )}
            {data?.labels
              ?.filter(
                (t) =>
                  t.group === group && t.label.toLowerCase().includes(filterTerm.toLowerCase()),
              )
              .map((t) => (
                <Button
                  key={t.label}
                  variant="outline"
                  size="sm"
                  aria-pressed={facets.some((v) => v.group === group && v.label === t.label)}
                  onClick={() => toggleFacet(t)}
                >
                  {t.label} · {t.total.toLocaleString()}
                </Button>
              ))}
            {data && !data.labels?.some((t) => t.group === group) && (
              <span className="text-xs text-muted-foreground">这个分组暂无标签</span>
            )}
          </div>
          {!!facets.length && (
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              {facets.map((t) => (
                <Button
                  variant="outline"
                  size="sm"
                  key={JSON.stringify(t)}
                  onClick={() => toggleFacet(t)}
                >
                  {t.group} · {t.label} ×
                </Button>
              ))}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFacets([]);
                  setPage(1);
                }}
              >
                清空标签筛选
              </Button>
            </div>
          )}
        </section>
      )}
      {!rated && !clean && <SyncControls />}
      {!rated && <MetadataControls key={String(clean)} tags={clean} />}
      <details
        className="mb-4 rounded-lg border p-3 text-sm"
        onToggle={(e) => setReport(e.currentTarget.open)}
      >
        <summary className="cursor-pointer">作者、标签与兴趣统计</summary>
        {insights.data && report && (
          <>
            <div className="my-3 text-xs text-muted-foreground">
              共 {insights.data.total} 部 · 已识别或手动填写作者{" "}
              {insights.data.total - insights.data.missingAuthors - insights.data.review} 部 ·
              待确认 {insights.data.review} 部 · 缺作者 {insights.data.missingAuthors} 部
              <br />
              已识别或手动填写标签{" "}
              {insights.data.total - insights.data.missingTags - insights.data.inferredTags} 部 ·
              推测标签 {insights.data.inferredTags} 部（其中 {insights.data.markersOnly}{" "}
              部仅有平台、厂牌或编号系列） · 缺标签 {insights.data.missingTags} 部
            </div>
            {(["authors", "tags"] as const).map((kind) => (
              <div className="mt-2 flex flex-wrap items-center gap-2" key={kind}>
                <span>{kind === "authors" ? "作者" : "标签"}</span>
                {insights.data?.[kind].map((term) => (
                  <Button
                    key={term.name}
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      (kind === "authors" ? setAuthor : setTag)(term.name);
                      setPage(1);
                    }}
                  >
                    {term.name} · {term.total} 部{" "}
                    {term.rated ? ` · ${term.rated} 部平均 ${term.stars} 星` : ""}
                  </Button>
                ))}
              </div>
            ))}
            <Button variant="outline" className="mt-3" onClick={() => insights.refetch()}>
              刷新统计
            </Button>
          </>
        )}
        {insights.error && <p role="alert">{insights.error.message}</p>}
      </details>
      <div className={cn(S.toolbar, "flex-wrap")}>
        <Input
          className="max-w-64"
          aria-label="搜索作品标题"
          placeholder="搜索标题、作者、标签"
          maxLength={256}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <Select
          value={category || "__all"}
          onValueChange={(v) => {
            setCategory(v === "__all" ? "" : v);
            setFacets([]);
            setPage(1);
          }}
        >
          <SelectTrigger className={S.filterSelect}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all">全部分类</SelectItem>
            {data?.categories.map((c) => (
              <SelectItem key={c} value={c}>
                {c}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className={S.dataSub}>
          {data
            ? `共 ${data.total} 部 · ${page} / ${Math.max(1, Math.ceil(data.total / 50))} 页`
            : "读取中…"}
        </span>
        <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
          上一页
        </Button>
        <Button
          variant="outline"
          disabled={!data || page * 50 >= data.total}
          onClick={() => setPage(page + 1)}
        >
          下一页
        </Button>
        {data && data.total > 100 && (
          <form
            className="flex items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const number = Number(new FormData(e.currentTarget).get("page"));
              if (Number.isInteger(number) && number >= 1 && number <= Math.ceil(data.total / 50)) {
                setPage(number);
                e.currentTarget.reset();
              }
            }}
          >
            <Input
              name="page"
              aria-label="跳转至页码"
              type="number"
              min={1}
              max={Math.ceil(data.total / 50)}
              required
              placeholder="页码"
              className="w-24"
            />
            <Button variant="outline" type="submit">
              跳转
            </Button>
          </form>
        )}
      </div>
      <div className="mb-4 flex flex-wrap gap-2">
        <Choice
          label="资料筛选"
          value={quality || "全部资料"}
          items={[
            "全部资料",
            "缺作者",
            "待确认作者",
            "缺标签",
            "推测标签",
            "仅来源标签",
            "Agent 补全",
          ]}
          change={(v) => {
            setQuality(v === "全部资料" ? "" : v);
            setPage(1);
          }}
        />
        <Choice
          label="观看筛选"
          value={status || "全部状态"}
          items={["全部状态", ...states]}
          change={(v) => {
            setStatus(v === "全部状态" ? "" : v);
            setPage(1);
          }}
        />
        <Choice
          label="评分筛选"
          value={rating === -1 ? "已评分" : rating ? rating + " 星" : "全部评分"}
          items={["全部评分", "已评分", ...stars]}
          change={(v) => {
            setRating(v === "已评分" ? -1 : parseInt(v) || 0);
            setPage(1);
          }}
        />
        {author && (
          <Button
            variant="outline"
            onClick={() => {
              setAuthor("");
              setPage(1);
            }}
          >
            作者 {author} ×
          </Button>
        )}
        {tag && (
          <Button
            variant="outline"
            onClick={() => {
              setTag("");
              setPage(1);
            }}
          >
            标签 {tag} ×
          </Button>
        )}
      </div>
      <div
        id={rated ? "ratedCatalog" : center ? "centerCatalog" : "catalogContainer"}
        className={S.dataList}
      >
        {data?.total === 0 && (
          <p className="p-8 text-center text-muted-foreground">
            {category || search || status || rating || tag || author || quality || facets.length
              ? "没有匹配的作品"
              : "暂无作品，请先登记站点并同步首页。"}
          </p>
        )}
        {data?.rows.map((row) => (
          <div key={row.url}>
            <div className={cn(S.dataItem, "max-lg:flex-col max-lg:items-stretch")}>
              <div className={S.itemBody}>
                <div title={row.title} className={S.itemTitle}>
                  {row.title || row.url}
                </div>
                <div className={cn(S.itemMeta, "flex-wrap")}>
                  <Badge variant="outline" className={S.badge}>
                    {row.status}
                  </Badge>
                  {row.manual && <span>手动</span>}
                  <span>{row.categories.join(" · ")}</span>
                  <span>{row.duration}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
                  <span>作者 · {row.authorSource || "未知"}</span>
                  {row.authors.map((a) => (
                    <Button
                      variant="outline"
                      size="sm"
                      key={a}
                      onClick={() => {
                        setAuthor(a);
                        setPage(1);
                      }}
                    >
                      {a}
                    </Button>
                  ))}
                  {row.authorSource.endsWith("待确认") && (
                    <>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => save(row, { authors: row.authors })}
                      >
                        确认作者
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => save(row, { authors: [] })}
                      >
                        排除此署名
                      </Button>
                    </>
                  )}
                  <span className="ml-2">
                    {clean ? "原标签" : "标签"} · {row.tagSource || "未知"}
                  </span>
                  {row.tags.map((t) => (
                    <Button
                      variant="outline"
                      size="sm"
                      key={t}
                      onClick={() => {
                        setTag(t);
                        setPage(1);
                      }}
                    >
                      {t}
                    </Button>
                  ))}
                </div>
                {clean && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                    {row.cleanTags?.map((t) => (
                      <Button
                        key={JSON.stringify(t)}
                        variant="outline"
                        size="sm"
                        onClick={() => toggleFacet(t)}
                      >
                        {t.group} · {t.label}
                        {t.inferred ? " · 标题推测" : ""}
                      </Button>
                    ))}
                    {!row.cleanTags?.some(
                      (t) => !["时长", "版本", "来源", "其他"].includes(t.group),
                    ) && <span className="text-muted-foreground">待补标签</span>}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Choice
                  label="观看状态"
                  value={row.manual ? row.status : "自动"}
                  items={["自动", ...states]}
                  change={(status) => save(row, { status })}
                />
                <Choice
                  label="个人评分"
                  value={row.rating ? row.rating + " 星" : "未评分"}
                  items={["未评分", ...stars]}
                  change={(v) => save(row, { rating: parseInt(v) || 0 })}
                />
                <Button
                  variant="outline"
                  onClick={() => setEditing(editing === row.url ? "" : row.url)}
                >
                  编辑
                </Button>
                <Button variant="outline" onClick={() => fire(api.openUrl(row.openUrl))}>
                  打开
                </Button>
              </div>
            </div>
            {editing === row.url && <MetadataEditor row={row} save={(patch) => save(row, patch)} />}
          </div>
        ))}
      </div>
    </>
  );
}

const states = ["未看", "已打开", "观看中", "已看完"];
const stars = ["5 星", "4 星", "3 星", "2 星", "1 星"];
function Choice({
  label,
  value,
  items,
  change,
}: {
  label: string;
  value: string;
  items: string[];
  change: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger size="sm" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((v) => (
          <SelectItem key={v} value={v}>
            {v}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function MetadataEditor({ row, save }: { row: CatalogRow; save: (patch: CatalogPatch) => void }) {
  const [authors, setAuthors] = useState(row.authors.join("、"));
  const [tags, setTags] = useState(row.tags.join("、"));
  const split = (s: string) =>
    s
      .split(/[,，、;；|]/)
      .map((s) => s.trim())
      .filter(Boolean);
  return (
    <form
      className="flex flex-wrap gap-3 rounded-lg border p-3"
      onSubmit={(e) => {
        e.preventDefault();
        const patch: CatalogPatch = {};
        if (authors !== row.authors.join("、")) patch.authors = split(authors);
        if (tags !== row.tags.join("、")) patch.tags = split(tags);
        save(patch);
      }}
    >
      <Input
        className="max-w-52"
        aria-label="作者"
        placeholder="作者，多个用逗号分隔"
        value={authors}
        onChange={(e) => setAuthors(e.target.value)}
      />
      <Input
        className="max-w-72"
        aria-label="标签"
        placeholder="标签，多个用逗号分隔"
        value={tags}
        onChange={(e) => setTags(e.target.value)}
      />
      {row.cleanTags?.some((t) => t.group !== "时长") ? (
        <Button
          variant="outline"
          type="button"
          onClick={() =>
            setTags(
              [
                ...new Set(row.cleanTags?.filter((t) => t.group !== "时长").map((t) => t.label)),
              ].join("、"),
            )
          }
        >
          填入整理结果
        </Button>
      ) : null}
      <Button variant="outline" type="submit">
        保存
      </Button>
      <Button variant="outline" type="button" onClick={() => save({ authors: null, tags: null })}>
        恢复识别结果
      </Button>
    </form>
  );
}

export function SyncScope({ disabled = false }: { disabled?: boolean }) {
  const { data, refetch } = useCatalogSync();
  const [saving, setSaving] = useState(false);
  const notify = useUi((s) => s.notify);
  if (!data?.choices?.length) return null;
  const missing = data.scope !== "all" && !data.lists.length;
  const choose = async (value: string) => {
    if (!value || value === data.scope) return;
    setSaving(true);
    try {
      await api.catalogControl("scope", value);
      await refetch();
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>同步范围</span>
      <Select value={data.scope} disabled={saving || disabled} onValueChange={choose}>
        <SelectTrigger aria-label="同步范围" size="sm" className="min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">全部分类</SelectItem>
          {missing && (
            <SelectItem value={data.scope} disabled>
              分类已失效
            </SelectItem>
          )}
          {data.choices.map((c) => (
            <SelectItem key={c.path} value={c.path}>
              {c.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-xs text-muted-foreground">
        {missing
          ? "请重新选择分类"
          : saving
            ? "正在保存…"
            : data.scope === "all"
              ? "轮流同步所有分类"
              : "仅同步所选分类，其他分类保留进度"}
      </span>
    </div>
  );
}

export function SyncControls({ showScope = true }: { showScope?: boolean } = {}) {
  const { data, refetch } = useCatalogSync();
  const [address, setAddress] = useState("");
  const [pending, setPending] = useState(false);
  const notify = useUi((s) => s.notify);
  if (!data?.lists.length) return showScope ? <SyncScope /> : null;
  const failed = data.lists.filter((l) => l.error);
  const domain = (address || data.redirect)
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, "")
    .replace(/\/$/, "");
  async function change(action: "start" | "pause" | "switch") {
    setPending(true);
    try {
      if (action === "switch") {
        if (
          !confirm(
            "将核对 " +
              domain +
              " 的作品列表。若首页无法匹配，会向该域名请求最多 6 个本地作品路径，仅读取网页标题。不会发送评分或观看状态。如果至少两部路径与标题匹配，将此域名加入 1wck 站点包，启用相同能力并切换同步入口。继续吗？",
          )
        )
          return;
        await api.catalogControl("switch", domain);
        invalidateQueries([["watchlist"], ["adapterPackages"], ["catalog"]]);
        setAddress("");
        notify("已验证并切换地址");
      } else await api.catalogControl(action);
      await refetch();
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setPending(false);
    }
  }
  return (
    <details className="mb-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer">
        {data.domain || "1wck"} · {data.scope === "all" ? "全部分类" : data.lists[0].name} ·{" "}
        {data.enabled ? "自动同步已开" : "自动同步已关"} ·{" "}
        {data.current || "已同步 " + data.lists.reduce((n, l) => n + l.page, 0) + " 页"} ·{" "}
        {failed.length} 个分类异常 {data.redirect && " · 发现新地址 " + data.redirect}
      </summary>
      {showScope && (
        <div className="mt-3">
          <SyncScope disabled={pending} />
        </div>
      )}
      <div className="my-3 flex flex-wrap items-center gap-2">
        <Button
          variant="outline"
          disabled={pending}
          onClick={() => change(data.enabled ? "pause" : "start")}
        >
          {data.enabled ? "暂停自动同步" : "开启自动同步"}
        </Button>
        <span className="text-xs text-muted-foreground">
          应用运行时逐页同步，失败自动重试，每 30 分钟检查首页，每 6 小时增量更新，30 天后全量复查。
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2 text-xs">
        {data.lists.map((l) => (
          <div key={l.name}>
            {l.name} · {l.page} 页 · {l.error || (!l.next ? "已到末页" : "下一页 " + l.next)}
          </div>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <Input
          aria-label="候选域名"
          className="max-w-64"
          value={address}
          placeholder={data.redirect || "输入新域名"}
          onChange={(e) => setAddress(e.target.value)}
        />
        <Button
          variant="outline"
          disabled={pending || data.busy || data.enabled || !domain || domain === data.domain}
          onClick={() => change("switch")}
        >
          验证并切换地址
        </Button>
      </div>
      {data.history.map((h) => (
        <p className="mt-2 text-xs" key={h.at}>
          {new Date(h.at).toLocaleString()} · {h.from} → {h.domain} · 核对 {h.matches} 部
        </p>
      ))}
    </details>
  );
}

function MetadataControls({ tags = false }: { tags?: boolean }) {
  const { data, refetch } = useMetadata(tags);
  const [waiting, setWaiting] = useState(false);
  const notify = useUi((s) => s.notify);
  if (!data?.active) return null;
  const size = tags ? 20 : 8;
  const target = [data.provider, data.model, data.origin].join(" · ");
  const change = async (action: "pause" | "once" | "start") => {
    if (
      action !== "pause" &&
      !confirm(
        `${action === "once" ? "试补最多 ${size} 部作品" : `开启持续自动补全，重启后仍有效。当前待处理 ${data.pending} 部，预计至少 ${Math.ceil(data.pending / size)} 次请求，后续新作品也会自动处理`}。将向 ${target} 发送${tags ? "全站待补标签作品的标题、分类及同类人工修正提炼的词表提示" : "缺少资料的作品标题和分类"}，可能产生模型费用。不会发送网址、评分或观看历史。继续吗？`,
      )
    )
      return;
    setWaiting(true);
    try {
      const result = tags
        ? await api.metadataControl(
            action === "pause" ? "tagsPause" : action === "once" ? "tagsOnce" : "tagsStart",
          )
        : action === "pause"
          ? await api.metadataControl("pause")
          : await api.metadataControl(action, data.fingerprint);
      if (action === "once")
        notify(
          result.error || `检查 ${result.last} 部，补充 ${result.last ? result.filled : 0} 部`,
          result.error ? "error" : undefined,
        );
      invalidateQueries([["catalog"], ["catalog-insights"]]);
    } catch (e) {
      notify(String(e), "error");
    } finally {
      setWaiting(false);
      await refetch();
    }
  };
  return (
    <details className="mb-4 rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer">
        {tags ? "可选 · MiniMax-M4 全站标签清洗" : "Agent 资料补全"} ·{" "}
        {data.busy ? "处理中" : data.enabled ? "自动补全已开" : "自动补全已关"} · 待检查{" "}
        {data.pending} 部 · 已检查 {data.completed} 部{tags && ` · 已补 ${data.accepted} 部`}
        {data.error ? " · 出错" : ""}
      </summary>
      <p className="mt-3 text-xs text-muted-foreground">{target}</p>
      <p className="my-2 text-xs text-muted-foreground">
        {tags
          ? "仅处理本地整理后仍缺标签的作品。每批最多 20 部，跨全部分类。跳过手动编辑，证据不足会留空。评分仅用于本地推荐。暂停会丢弃在途结果，已发请求可能计费。"
          : "本地规则自动运行。模型每批最多处理 8 部，仅填缺失项。账号与作者建议需确认，人工填写的值会保留。"}
        {tags && data.configIssue && ` ${data.configIssue}`}
      </p>
      {data.last > 0 && (
        <p className="mb-2 text-xs">
          上批检查 {data.last} 部，补充 {data.filled} 部
        </p>
      )}
      {data.error && (
        <p className="mb-2 text-xs" role="alert">
          {data.error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={waiting || data.busy || data.enabled || !data.pending}
          onClick={() => change("once")}
        >
          试补一批
        </Button>
        <Button
          variant="outline"
          disabled={waiting}
          onClick={() => change(data.enabled ? "pause" : "start")}
        >
          {data.enabled ? "暂停自动补全" : "开启自动补全"}
        </Button>
      </div>
    </details>
  );
}
