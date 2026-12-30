import { Button } from "../../components/ui/button";
import { type CatalogState } from "./useCatalogState";

export function CatalogInsights({ state }: { state: CatalogState }) {
  const { setPage, setAuthor, setTag, report, setReport, insights } = state;
  return (
    <>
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
    </>
  );
}
