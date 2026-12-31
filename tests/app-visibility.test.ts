import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import {
  backgroundNotificationGuard,
  installApplicationVisibility,
  isApplicationVisible,
} from "../src/core/platform/app-visibility";

const native = vi.hoisted(() => ({
  enabled: false,
  state: vi.fn(),
  listener: vi.fn(),
  changed: undefined as ((state: { isActive: boolean }) => void) | undefined,
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => native.enabled },
}));
vi.mock("@capacitor/app", () => ({
  App: { getState: native.state, addListener: native.listener },
}));
let stop: (() => void) | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  native.enabled = false;
  native.changed = undefined;
  native.state.mockResolvedValue({ isActive: true });
  native.listener.mockImplementation(async (_event, callback) => {
    native.changed = callback;
    return { remove: vi.fn(async () => {}) };
  });
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.restoreAllMocks();
});

describe("系统消息与应用可见状态", () => {
  it("网页前台静默，切后台才允许新通知；回前台后旧投递不会恢复", () => {
    stop = installApplicationVisibility();
    expect(isApplicationVisible()).toBe(true);
    expect(backgroundNotificationGuard()()).toBe(false);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    const pending = backgroundNotificationGuard();
    expect(pending()).toBe(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(pending()).toBe(false);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(pending()).toBe(false);
    expect(backgroundNotificationGuard()()).toBe(true);
  });
  it("原生生命周期覆盖未更新的WebView可见性，迟到启动状态不覆盖更新事件", async () => {
    native.enabled = true;
    let resolve!: (state: { isActive: boolean }) => void;
    native.state.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    stop = installApplicationVisibility();
    expect(isApplicationVisible()).toBe(true);
    native.changed?.({ isActive: false });
    expect(document.hidden).toBe(false);
    expect(isApplicationVisible()).toBe(false);
    const pending = backgroundNotificationGuard();
    resolve({ isActive: true });
    await flushPromises();
    expect(isApplicationVisible()).toBe(false);
    expect(pending()).toBe(true);
    native.changed?.({ isActive: true });
    native.changed?.({ isActive: false });
    expect(pending()).toBe(false);
    stop();
    stop = undefined;
    native.changed?.({ isActive: false });
    expect(isApplicationVisible()).toBe(true);
  });
  it("原生已在后台时迟到的WebView隐藏事件和重复后台状态不取消新提醒", async () => {
    native.enabled = true;
    stop = installApplicationVisibility();
    await flushPromises();
    native.changed?.({ isActive: false });
    const pending = backgroundNotificationGuard();
    expect(pending()).toBe(true);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    native.changed?.({ isActive: false });
    expect(pending()).toBe(true);
    native.changed?.({ isActive: true });
    native.changed?.({ isActive: false });
    expect(pending()).toBe(false);
  });
});
