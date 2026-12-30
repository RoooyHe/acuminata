import { expect, test } from "vitest";
import {
  defaultPreferences,
  shortcutFor,
  validSearchTemplate,
} from "../../shared/browser-preferences.ts";
import { loadPreferences, preferencesSchema } from "./preferences.ts";
import { gestureDirection } from "./gestures.ts";
import { eligibleForSleep } from "./tab-sleep.ts";

test("自定义搜索模板只能包含一个路径或查询占位符", () => {
  expect(validSearchTemplate("https://a.test/s/%s")).toBe(true);
  expect(validSearchTemplate("https://a.test/?q=%s&lang=zh")).toBe(true);
  for (const raw of [
    "javascript:alert('%s')",
    "http://example.com/?q=%s",
    "https://%s.example.org/path",
    "https://x.test/?q=%s&x=%s",
    "https://user@x.test/?q=%s",
    "https://site.test/#%s",
  ])
    expect(validSearchTemplate(raw)).toBe(false);
});
test("快捷键冲突、非浏览器操作和不可用的默认搜索引擎不会保存", () => {
  for (const keys of [{ t: "Ctrl+J" }, { w: "Ctrl+V" }, { reader: "K" }, { other: "Ctrl+G" }])
    expect(preferencesSchema.safeParse({ ...defaultPreferences, keys }).success).toBe(false);
  expect(preferencesSchema.safeParse({ ...defaultPreferences, engine: "missing" }).success).toBe(
    false,
  );
  const prefs = { ...defaultPreferences, keys: { reader: "Ctrl+Shift+K" } };
  expect(preferencesSchema.safeParse(prefs).success).toBe(true);
  expect(shortcutFor(prefs, "reader")).toBe("Ctrl+Shift+K");
  expect(shortcutFor(prefs, "w")).toBe("Ctrl+W");
});
test("新增快速查找保留旧版 Ctrl+K 绑定及其他设置，已配置的冲突仍拒绝", () => {
  const old = {
    ...defaultPreferences,
    gestures: true,
    sleepMinutes: 30,
    keys: { reader: "Ctrl+K", tabs: "Ctrl+Shift+K" },
  };
  const migrated = loadPreferences(old);
  expect(migrated).toMatchObject(old);
  expect(shortcutFor(migrated, "quick")).not.toBe("Ctrl+K");
  expect(preferencesSchema.safeParse(migrated).success).toBe(true);
  expect(shortcutFor(loadPreferences(defaultPreferences), "quick")).toBe("Ctrl+K");
  expect(
    preferencesSchema.safeParse({ ...old, keys: { ...old.keys, quick: "Ctrl+K" } }).success,
  ).toBe(false);
});
test("右键方向忽略点击、细微移动和斜线", () => {
  expect(gestureDirection(0, 0)).toBeNull();
  expect(gestureDirection(53, 20)).toBeNull();
  expect(gestureDirection(90, 90)).toBeNull();
  expect(gestureDirection(-75, 5)).toBe("left");
  expect(gestureDirection(54, 0)).toBe("right");
  expect(gestureDirection(14, 65)).toBe("down");
  expect(gestureDirection(2, -70)).toBe("up");
});
test("休眠排除正在使用的标签及设备授权来源", () => {
  const tab = {
    contents: {
      isDestroyed: () => false,
      isLoading: () => false,
      isCurrentlyAudible: () => false,
      isBeingCaptured: () => false,
      isDevToolsOpened: () => false,
      getURL: () => "https://a.test/",
    },
  };
  expect(eligibleForSleep(tab, null, [])).toBe(true);
  expect(eligibleForSleep(tab, tab, [])).toBe(false);
  for (const key of [
    "pinned",
    "deferredUrl",
    "playing",
    "downloading",
    "popup",
    "pdf",
    "pendingMedia",
    "reader",
  ])
    expect(eligibleForSleep({ ...tab, [key]: true }, null, [])).toBe(false);
  expect(
    eligibleForSleep(tab, null, [{ allowed: true, permission: "audio", origin: "https://a.test" }]),
  ).toBe(false);
  expect(
    eligibleForSleep(
      { ...tab, contents: { ...tab.contents, isBeingCaptured: () => true } },
      null,
      [],
    ),
  ).toBe(false);
});
