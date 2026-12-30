import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { type CatalogState } from "./useCatalogState";

export function TagFilters({ state }: { state: CatalogState }) {
  const {
    setPage,
    category,
    facets,
    setFacets,
    group,
    setGroup,
    filterTerm,
    setFilterTerm,
    toggleFacet,
    data,
  } = state;
  return (
    <>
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
              (t) => t.group === group && t.label.toLowerCase().includes(filterTerm.toLowerCase()),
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
    </>
  );
}
