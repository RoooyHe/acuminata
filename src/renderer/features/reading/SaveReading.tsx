import { useState } from "react";
import { BookPlus, Check, RefreshCw } from "lucide-react";
import type { BrowserTabState } from "../../../shared/types";
import { canSavePage } from "../../../shared/tab-workspace";
import { Button } from "../../components/ui/button";
import { api, fire } from "../../api";
import { useBrowser, useUi } from "../../store";
import * as S from "../../styles";

export function SaveReading({
  tab,
  fail,
  close,
}: {
  tab: BrowserTabState;
  fail: (message: string) => void;
  close?: () => void;
}) {
  const profile = useBrowser((s) => s.profileId);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<{ id: string; created: boolean }>();
  const [updated, setUpdated] = useState(false);
  async function refresh() {
    if (
      !saved ||
      !confirm(
        "用当前网页原文更新离线副本？会保留笔记、标签和进度。若无法定位摘录，将取消本次更新。",
      )
    )
      return;
    setBusy(true);
    try {
      await api.refreshReadingArticle(profile, tab.id, tab.url, saved.id);
      setUpdated(true);
    } catch (e) {
      if (
        useBrowser.getState().profileId === profile &&
        useBrowser.getState().activeTabId === tab.id
      )
        fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  const available = canSavePage(tab.url) && !tab.pdf && !tab.error;
  async function save() {
    if (saved) {
      close?.();
      useUi.getState().openReading(saved.id);
      fire(api.setBrowserMode("settings"));
      return;
    }
    setBusy(true);
    try {
      const result = await api.saveReadingArticle(profile, tab.id, tab.url);
      setSaved(result);
    } catch (e) {
      if (useBrowser.getState().activeTabId === tab.id) fail(e.message);
    } finally {
      setBusy(false);
    }
  }
  let label = "加入稍后读";
  if (saved) label = saved.created ? "已保存 · 查看" : "已在稍后读 · 查看";
  if (updated) label = "已更新 · 查看";
  if (busy) label = "保存中…";
  return (
    <>
      <Button
        variant="outline"
        size={close ? "xs" : "sm"}
        className={close ? S.barAction : undefined}
        disabled={!available || busy}
        onClick={save}
        title={saved ? "打开本地副本" : "将当前网页原文保存到本机，供离线阅读"}
      >
        {saved ? <Check /> : <BookPlus />}
        {label}
      </Button>
      {saved && !saved.created && !updated && (
        <Button
          variant="outline"
          size={close ? "xs" : "sm"}
          className={close ? S.barAction : undefined}
          disabled={!available || busy}
          onClick={refresh}
        >
          <RefreshCw />
          更新副本
        </Button>
      )}
    </>
  );
}
