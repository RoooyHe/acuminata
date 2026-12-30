export const permissionNames = {
  audio: "麦克风",
  video: "摄像头",
  geolocation: "位置",
  notifications: "通知",
} as const;
export type SitePermission = keyof typeof permissionNames;
export type PermissionDecision = { origin: string; permission: SitePermission; allowed: boolean };
export const dataKinds = ["history", "siteData", "cache"] as const;
export type BrowserDataKind = (typeof dataKinds)[number];
