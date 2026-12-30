export const tabActions = [
  "menu",
  "pin",
  "mute",
  "duplicate",
  "reopen",
  "closeOthers",
  "closeRight",
  "zoomIn",
  "zoomOut",
  "zoomReset",
  "sleep",
  "sleepOthers",
  "split",
  "swapSplit",
  "exitSplit",
  "openPdf",
  "print",
  "savePdf",
  "reader",
  "closeReader",
  "cancelTranslation",
] as const;

export type TabCommand =
  | { type: (typeof tabActions)[number] }
  | { type: "move"; target: number }
  | { type: "resizeSplit"; ratio: number }
  | { type: "translate"; language: "简体中文" | "English" | "日本語" | "한국어" }
  | { type: "find"; text: string; direction?: "next" | "previous" };
