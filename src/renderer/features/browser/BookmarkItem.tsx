import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Bookmark, Folder, Globe, Pencil, Trash2 } from "lucide-react";
import { cn } from "cn";
import { api, fire, type BookmarkRow } from "../../api";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useUi } from "../../store";
import * as S from "../../styles";

export type BookmarkAction = { id: string; kind: "edit" | "delete" };

export function BookmarkItem({
  item,
  action,
  setAction,
  filtered,
  filterFolder,
}: {
  item: BookmarkRow;
  action?: BookmarkAction["kind"];
  setAction: Dispatch<SetStateAction<BookmarkAction | null>>;
  filtered: boolean;
  filterFolder: (folder: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const notify = useUi((s) => s.notify);
  const editButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const folder = item.folder || "书签栏";
  const Icon = item.folder ? Folder : Bookmark;

  function cancel() {
    const trigger = action === "delete" ? deleteButton : editButton;
    setAction(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  async function submit(action: "delete" | FormData) {
    setBusy(true);
    try {
      if (action !== "delete") {
        await api.updateBookmark(
          item.id,
          String(action.get("title")),
          String(action.get("folder")),
        );
        notify("书签已更新");
      } else {
        await api.removeBookmark(item.id);
        notify("书签已删除");
      }
      setAction((current) => (current?.id === item.id ? null : current));
    } catch (error) {
      notify(error.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      data-bookmark-id={item.id}
      className="flex min-w-0 items-center gap-3 border-b py-2.5 hover:bg-chrome"
      onKeyDown={(e) => {
        if (action && !busy && e.key === "Escape" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          cancel();
        }
      }}
    >
      {action === "edit" ? (
        <form
          className="min-w-0 flex-1 py-1"
          onFocus={(e) => e.currentTarget.scrollIntoView({ block: "nearest" })}
          onSubmit={(e) => {
            e.preventDefault();
            void submit(new FormData(e.currentTarget));
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <label className={S.settingsField}>
              标题
              <Input
                autoFocus
                aria-label="书签标题"
                name="title"
                defaultValue={item.title}
                placeholder={item.url}
                maxLength={1024}
                className="h-8 text-sm"
              />
            </label>
            <label className={S.settingsField}>
              文件夹
              <Input
                aria-label="书签文件夹"
                name="folder"
                list="bookmark-folders"
                defaultValue={item.folder}
                maxLength={512}
                placeholder="书签栏"
                className="h-8 text-sm"
              />
            </label>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <span className="mr-auto text-xs text-silver">用 / 分层，留空放入书签栏</span>
            <Button variant="outline" size="sm" type="button" disabled={busy} onClick={cancel}>
              取消
            </Button>
            <Button variant="outline" size="sm" type="submit" disabled={busy}>
              保存
            </Button>
          </div>
        </form>
      ) : (
        <>
          <Globe className="ml-1 size-4 shrink-0 text-muted-foreground" />
          <button
            type="button"
            className={cn(S.dataMain, "focus-visible:outline-iris")}
            data-action="open-bookmark"
            title={item.title ? item.title + "\n" + item.url : item.url}
            onClick={() => fire(api.openUrl(item.url))}
          >
            <span className="block truncate text-sm">{item.title || item.url}</span>
            <span className="block truncate text-xs text-silver">{item.url}</span>
          </button>
          {action === "delete" ? (
            <div role="group" aria-label="删除书签" className="flex items-center gap-2">
              <span className="text-xs text-silver">删除此书签？</span>
              <Button
                variant="destructive"
                size="sm"
                disabled={busy}
                onClick={() => submit("delete")}
              >
                确认删除
              </Button>
              <Button autoFocus variant="outline" size="sm" disabled={busy} onClick={cancel}>
                取消
              </Button>
            </div>
          ) : (
            <>
              <Button
                variant="outline"
                size="xs"
                className={cn(S.barAction, "w-[23%] min-w-0 justify-start text-silver")}
                aria-pressed={filtered}
                title={(filtered ? "取消筛选 · " : "筛选文件夹 · ") + folder}
                onClick={() => filterFolder(item.folder)}
              >
                <Icon className="text-muted-foreground" />
                <span className="truncate">{folder}</span>
              </Button>
              <div className="flex items-center gap-1">
                <Button
                  ref={editButton}
                  variant="outline"
                  size="xs"
                  className={cn(S.barAction, "h-7")}
                  onClick={() => setAction({ id: item.id, kind: "edit" })}
                >
                  <Pencil />
                  编辑
                </Button>
                <Button
                  ref={deleteButton}
                  variant="outline"
                  size="icon-sm"
                  aria-label="删除"
                  title="删除书签"
                  data-action="remove-bookmark"
                  className="size-7 border-transparent text-muted-foreground hover:border-destructive/40 hover:text-destructive [&_svg]:size-3.5"
                  onClick={() => setAction({ id: item.id, kind: "delete" })}
                >
                  <Trash2 />
                </Button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
