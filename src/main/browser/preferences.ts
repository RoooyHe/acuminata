import { z } from "zod";
import {
  gestureActions,
  shortcuts,
  checkPreferences,
  defaultPreferences,
} from "../../shared/browser-preferences.ts";

const gesture = z.enum(Object.keys(gestureActions));
export const preferencesSchema = z
  .strictObject({
    engines: z
      .array(
        z.strictObject({
          id: z.uuid(),
          name: z.string().trim().min(1).max(36),
          template: z.string().trim().max(2048),
        }),
      )
      .max(16),
    engine: z.string().max(48),
    sleepMinutes: z.literal([0, 5, 15, 30, 60, 120]),
    gestures: z.boolean(),
    directions: z.strictObject({ left: gesture, right: gesture, up: gesture, down: gesture }),
    keys: z.partialRecord(z.enum(Object.keys(shortcuts)), z.string().max(12)),
  })
  .refine((prefs) => !checkPreferences(prefs as typeof defaultPreferences));

export function loadPreferences(data: unknown) {
  // 旧版允许用户把 Ctrl+K 绑定给其他操作。保留这些设置，为新增入口选择空闲组合。
  if (
    data &&
    typeof data === "object" &&
    "keys" in data &&
    data.keys &&
    typeof data.keys === "object" &&
    !("quick" in data.keys)
  ) {
    const taken = Object.values(data.keys);
    if (taken.includes(shortcuts.quick[1])) {
      const defaults = Object.values(shortcuts).map(([, key]) => key as string);
      const available = [
        "Ctrl+Shift+K",
        ...Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ", (c) => "Ctrl+Shift+" + c),
      ].find((chord) => !defaults.includes(chord) && !taken.includes(chord));
      if (available) data = { ...data, keys: { ...data.keys, quick: available } };
    }
  }
  const result = preferencesSchema.safeParse(data);
  return result.success ? (result.data as typeof defaultPreferences) : defaultPreferences;
}
