import type { WebContents } from "electron";

// 在独立的页面世界判断能否释放文档，只返回布尔值，不取出表单数据。
function canReleaseDocument() {
  if (
    document.querySelector(
      "iframe,object,embed,[contenteditable]:not([contenteditable=false]),input[type=password],input[type=file]",
    )
  )
    return false;
  if (
    Array.from(document.querySelectorAll("video,audio")).some(
      (el) => !(el as HTMLMediaElement).paused,
    )
  )
    return false;
  if (
    Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input,textarea"),
    ).some(
      (el) =>
        el.value !== el.defaultValue ||
        (el instanceof HTMLInputElement && el.checked !== el.defaultChecked),
    )
  )
    return false;
  return !Array.from(document.querySelectorAll("select")).some((select) => {
    const options = Array.from(select.options);
    const implicit = !select.multiple && !options.some((el) => el.defaultSelected);
    return options.some(
      (el, index) => el.selected !== (implicit ? index === 0 : el.defaultSelected),
    );
  });
}
export async function canRelease(contents: WebContents) {
  try {
    return (
      (await contents.executeJavaScriptInIsolatedWorld(107, [
        { code: "(" + canReleaseDocument.toString() + ")()" },
      ])) === true
    );
  } catch {
    return false;
  }
}
export function eligibleForSleep(tab, active, permissions) {
  if (
    !tab ||
    tab === active ||
    tab.pinned ||
    tab.closing ||
    tab.deferredUrl ||
    tab.sleeping ||
    tab.reader ||
    tab.pdf ||
    tab.popup ||
    tab.pendingMedia ||
    tab.loadError ||
    tab.playing ||
    tab.downloading ||
    tab.contents.isDestroyed()
  )
    return false;
  const wc: WebContents = tab.contents;
  if (wc.isLoading() || wc.isCurrentlyAudible() || wc.isBeingCaptured() || wc.isDevToolsOpened())
    return false;
  const url = wc.getURL();
  if (!/^https?:\/\//.test(url)) return false;
  const origin = new URL(url).origin;
  return !permissions.some(
    (row) => row.origin === origin && row.allowed && ["audio", "video"].includes(row.permission),
  );
}
