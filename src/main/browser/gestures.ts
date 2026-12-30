import type { WebContents } from "electron";
import type { BrowserPreferences, Direction } from "../../shared/browser-preferences.ts";

export function gestureDirection(dx: number, dy: number): Direction | null {
  const x = Math.abs(dx),
    y = Math.abs(dy);
  if (Math.max(x, y) < 54 || Math.max(x, y) < Math.min(x, y) * 1.5) return null;
  return x > y ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
}

// 只处理浏览器收到的真实鼠标事件。普通右击和短距离抖动保留上下文菜单。
export function bindGestures(
  contents: WebContents,
  getPreferences: () => BrowserPreferences | null,
  send: (action: string) => void,
) {
  let down: { x: number; y: number; time: number } | undefined;
  let suppressUntil = 0;
  contents.on("before-mouse-event", (event, mouse) => {
    const prefs = getPreferences();
    if (!prefs?.gestures) {
      down = undefined;
      return;
    }
    if (mouse.type === "mouseDown") {
      suppressUntil = 0;
      down = mouse.button === "right" ? { x: mouse.x, y: mouse.y, time: Date.now() } : undefined;
    } else if (mouse.type === "mouseLeave") down = undefined;
    else if (mouse.type === "mouseUp" && down) {
      const start = down;
      down = undefined;
      if (mouse.button !== "right" || Date.now() - start.time > 2500) return;
      const direction = gestureDirection(mouse.x - start.x, mouse.y - start.y);
      if (!direction || prefs.directions[direction] === "none") return;
      suppressUntil = Date.now() + 450;
      event.preventDefault();
      send(prefs.directions[direction]);
    } else if (mouse.type === "contextMenu" && Date.now() < suppressUntil) event.preventDefault();
  });
  contents.on("blur", () => {
    down = undefined;
  });
  contents.on("did-start-navigation", () => {
    down = undefined;
  });
  return () => Date.now() < suppressUntil;
}
