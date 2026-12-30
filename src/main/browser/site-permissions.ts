import type { Session, WebContents } from "electron";
import {
  permissionNames,
  type PermissionDecision,
  type SitePermission,
} from "../../shared/browser-privacy.ts";

function topOrigin(contents: WebContents | null, url: string, mainFrame: boolean) {
  if (!contents || contents.isDestroyed() || !mainFrame) return null;
  try {
    const request = new URL(url);
    if (request.protocol === "https:" && request.origin === new URL(contents.getURL()).origin)
      return request.origin;
  } catch {
    return null;
  }
  return null;
}

function requested(permission: string, media: string[] = []): SitePermission[] {
  if (permission === "geolocation" || permission === "notifications") return [permission];
  if (permission !== "media" || !media.every((kind) => kind === "audio" || kind === "video"))
    return [];
  return [...new Set(media)] as SitePermission[];
}

// 一个 partition 一份。仅在内存中保存本次运行期间的选择，摄像头和麦克风分别授权。
export function installSitePermissions(
  session: Session,
  active: () => WebContents | undefined,
  ask: (message: string) => Promise<boolean>,
  changed: () => void,
) {
  const decisions = new Map<string, PermissionDecision>();
  const key = (origin: string, permission: SitePermission) => JSON.stringify([origin, permission]);
  let revision = 0;
  session.setPermissionCheckHandler((contents, permission, url, details) => {
    if (permission === "fullscreen") return !!contents && contents === active();
    const origin = topOrigin(contents, url, details.isMainFrame);
    if (!origin) return false;
    const kinds = requested(permission, details.mediaType ? [details.mediaType] : []);
    return kinds.length > 0 && kinds.every((kind) => decisions.get(key(origin, kind))?.allowed);
  });
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission === "fullscreen") return callback(contents === active());
    const current = () =>
      contents === active()
        ? topOrigin(contents, details.requestingUrl, details.isMainFrame)
        : null;
    const origin = current();
    const kinds = requested(permission, "mediaTypes" in details ? details.mediaTypes : []);
    if (!origin || !kinds.length) return callback(false);
    if (kinds.some((kind) => decisions.get(key(origin, kind))?.allowed === false))
      return callback(false);
    const pending = kinds.filter((kind) => !decisions.has(key(origin, kind)));
    if (!pending.length) return callback(true);
    const version = revision;
    const frame = contents.mainFrame;
    ask(`${origin} 请求使用${pending.map((kind) => permissionNames[kind]).join("、")}`).then(
      (allowed) => {
        if (version !== revision || origin !== current() || frame !== contents.mainFrame)
          return callback(false);
        for (const permission of pending)
          decisions.set(key(origin, permission), { origin, permission, allowed });
        revision++;
        changed();
        callback(allowed);
      },
      () => callback(false),
    );
  });
  return {
    list: () => Array.from(decisions.values()),
    reset(origin: string, permission: SitePermission) {
      revision++;
      if (decisions.delete(key(origin, permission))) changed();
    },
  };
}
