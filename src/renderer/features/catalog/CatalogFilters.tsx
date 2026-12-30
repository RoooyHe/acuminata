import { cn } from "cn";
import * as S from "../../styles";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Input } from "../../components/ui/input";
import { Choice, states, stars } from "./Choice";
import { type CatalogState } from "./useCatalogState";

export function CatalogFilters({ state }: { state: CatalogState }) {
  const {
    page,
    setPage,
    category,
    setCategory,
    setFacets,
    search,
    setSearch,
    status,
    setStatus,
    rating,
    setRating,
    author,
    setAuthor,
    tag,
    setTag,
    quality,
    setQuality,
    data,
  } = state;
  return (
    <>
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
    </>
  );
}
