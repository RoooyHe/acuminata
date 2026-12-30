export interface DesktopStatus {
  windows: boolean;
  installed: boolean;
  isDefault: boolean;
  version: string;
  update: "disabled" | "ready" | "checking" | "current" | "downloading" | "downloaded" | "failed";
}
