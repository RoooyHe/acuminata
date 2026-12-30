import { expect, test, vi } from "vitest";
import { createReader, stopReading } from "./reader.ts";
import type { BrowserWindow, Dialog } from "electron";

test("同一文档加载完成的采集保留阅读请求，导航和分屏焦点变化丢弃旧请求", async () => {
  const article = { text: "正文" };
  const tab = {
    captureGeneration: 1,
    reader: null,
    contents: {
      getURL: () => "https://fixture.test/",
      isDestroyed: () => false,
      executeJavaScriptInIsolatedWorld: async () => article,
    },
  };
  let current: typeof tab | null = tab;
  const focus = vi.fn();
  const reader = createReader(
    { webContents: { focus } } as unknown as BrowserWindow,
    {} as Dialog,
    null,
    () => current,
    vi.fn(),
  );
  const initial = reader(tab, { type: "reader" });
  tab.captureGeneration++;
  await initial;
  expect(tab.reader).toEqual(article);
  stopReading(tab);
  const navigating = reader(tab, { type: "reader" });
  stopReading(tab);
  await navigating;
  expect(tab.reader).toBeNull();
  const switching = reader(tab, { type: "reader" });
  current = null;
  await switching;
  expect(tab.reader).toBeNull();
  expect(focus).toHaveBeenCalledTimes(1);
});
