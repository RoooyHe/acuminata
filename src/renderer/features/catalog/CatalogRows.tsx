import { cn } from "cn";
import { Badge } from "../../components/ui/badge";
import * as S from "../../styles";
import { Button } from "../../components/ui/button";
import { api, fire } from "../../api";
import { Choice, states, stars } from "./Choice";
import { type CatalogState } from "./useCatalogState";
import { MetadataEditor } from "./MetadataEditor";

export function CatalogRows({ state }: { state: CatalogState }) {
  const {
    setPage,
    category,
    facets,
    toggleFacet,
    search,
    status,
    rating,
    author,
    setAuthor,
    tag,
    setTag,
    quality,
    editing,
    setEditing,
    save,
    data,
    rated,
    clean,
    center,
  } = state;
  return (
    <>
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
