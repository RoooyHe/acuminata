export const downloadPageSize = 30;
export const resultTargets = ["current", "new", "split"] as const;
export type ResultTarget = (typeof resultTargets)[number];
