import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { watchFirstPaint } from "./first-paint.ts";

const mocks = vi.hoisted(() => ({
  app: { isPackaged: true, commandLine: { hasSwitch: vi.fn() }, relaunch: vi.fn(), exit: vi.fn() },
  dialog: { showErrorBox: vi.fn() },
}));
vi.mock("electron", () => mocks);
vi.mock("../logger.ts", () => ({ log: { warn: vi.fn() } }));

function fixture() {
  const window = Object.assign(new EventEmitter(), {
    webContents: new EventEmitter(),
    isDestroyed: () => false,
    isVisible: () => false,
    isMinimized: () => false,
  });
  watchFirstPaint(window as unknown as BrowserWindow);
  return window;
}
describe.runIf(process.platform === "win32")("Windows 首帧保护", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.app.commandLine.hasSwitch.mockReturnValue(false);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });
  test("只在外壳加载后等待首帧，超时重启一次并保留启动参数", () => {
    const window = fixture();
    vi.advanceTimersByTime(30000);
    expect(mocks.app.exit).not.toHaveBeenCalled();
    window.webContents.emit("dom-ready");
    vi.advanceTimersByTime(6000);
    expect(mocks.app.relaunch).toHaveBeenCalledWith({
      args: ["--disable-gpu", ...process.argv.slice(1)],
    });
    expect(mocks.app.exit).toHaveBeenCalledWith(0);
    vi.advanceTimersByTime(30000);
    expect(mocks.app.relaunch).toHaveBeenCalledTimes(1);
  });
  test("已关闭硬件加速时只报错退出，避免重启循环", () => {
    mocks.app.commandLine.hasSwitch.mockReturnValue(true);
    fixture().webContents.emit("dom-ready");
    vi.advanceTimersByTime(20000);
    expect(mocks.app.relaunch).not.toHaveBeenCalled();
    expect(mocks.dialog.showErrorBox).toHaveBeenCalledTimes(1);
    expect(mocks.app.exit).toHaveBeenCalledWith(1);
  });
  test.each(["ready-to-show", "closed"])("收到 %s 后不会重启", (event) => {
    const w = fixture();
    w.webContents.emit("dom-ready");
    w.emit(event);
    const early = fixture();
    early.emit(event);
    early.webContents.emit("dom-ready");
    vi.advanceTimersByTime(30000);
    expect(mocks.app.exit).not.toHaveBeenCalled();
  });
});
