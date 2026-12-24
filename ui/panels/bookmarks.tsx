// 书签管理：书签栏（folder 为空）与其余文件夹。

import { api, invalidateQueries, useBookmarks } from "../api";
import * as S from "../styles";
import { Button } from "../components/ui/button";
import { useUi } from "../store";
import { fire } from "../api";
import { Bookmark, Globe } from "lucide-react";
import { useState } from "react";
import { Input } from "../components/ui/input";

export function BookmarksPanel({ active }: { active: boolean }) {
  const { data: bookmarks = [] } = useBookmarks();
  const notify = useUi((s) => s.notify);
  const [term, setTerm] = useState("");
  const matches = bookmarks.filter((b) =>
    (b.title + " " + b.url).toLowerCase().includes(term.trim().toLowerCase()),
  );
  if (!active) return null;

  return (
    <div>
      <div className={S.panelHeader}>
        <h2 className={S.panelTitle}>书签</h2>
      </div>
      {bookmarks.length > 0 && (
        <Input
          className="mb-4"
          aria-label="搜索书签"
          placeholder="搜索标题或网址"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
        />
      )}
      <div className={S.dataList} id="bookmarksContainer">
        {matches.length === 0 ? (
          <div className={S.emptyState}>
            <Bookmark className="text-iris" />
            {bookmarks.length ? "没有找到匹配的书签" : "点击地址栏右侧的星标，收藏当前网页"}
          </div>
        ) : (
          matches.map((b) => (
            <div className={S.dataRow} key={b.id} data-bookmark-id={b.id}>
              <Globe size={16} className="text-iris" />
              <button
                className={S.dataMain}
                data-action="open-bookmark"
                onClick={() => fire(api.openUrl(b.url))}
              >
                <span className="block truncate">{b.title || b.url}</span>
                <span className="block text-xs text-silver truncate">{b.url}</span>
              </button>

              <Button
                variant="outline"
                data-action="remove-bookmark"
                onClick={async () => {
                  await api.removeBookmark(b.id);
                  invalidateQueries([["bookmarks"]]);
                  notify("书签已删除");
                }}
              >
                删除
              </Button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
