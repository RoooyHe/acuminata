import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, fire } from "../api";
import { useBrowser } from "../store";
import * as S from "../styles";
import { History, Globe } from "lucide-react";
import { Input } from "../components/ui/input";

export function BrowserHistoryPanel({ active }: { active: boolean }) {
  const profileId = useBrowser((state) => state.profileId);
  const [search, setSearch] = useState("");
  const {
    data = [],
    isPending,
    isError,
  } = useQuery({
    queryKey: ["browserHistoryPanel", profileId],
    queryFn: () => api.getBrowserHistory(),
    enabled: active,
  });
  const term = search.trim().toLocaleLowerCase();
  const entries = data.filter(({ title, url }) =>
    `${title} ${url}`.toLocaleLowerCase().includes(term),
  );
  return (
    <section className="space-y-3">
      <h2 className={S.panelTitle}>网页历史</h2>
      <Input
        aria-label="搜索网页历史"
        placeholder="搜索标题或网址"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {isPending && <p role="status">正在加载网页历史…</p>}
      {isError && <p role="alert">无法加载网页历史</p>}
      {!isPending && !isError && entries.length === 0 && (
        <div className={S.emptyState}>
          <History className="text-iris" />
          {term ? "没有找到匹配的网页" : "浏览过的网页会显示在这里"}
        </div>
      )}
      <ul className={entries.length ? S.dataList : undefined}>
        {entries.map((entry) => (
          <li key={entry.url} className="border-b">
            <button
              type="button"
              className="flex w-full items-center gap-3 px-5 py-3.5 text-left cursor-pointer hover:text-iris"
              onClick={() => fire(api.openUrl(entry.url))}
            >
              <Globe size={16} className="text-iris shrink-0" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{entry.title}</span>
                <span className="block truncate text-xs text-silver">{entry.url}</span>
              </span>
              <time className="shrink-0 font-mono text-xs text-silver">
                {new Date(entry.timestamp).toLocaleString()}
              </time>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
