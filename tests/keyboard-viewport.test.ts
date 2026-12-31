import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installKeyboardViewport } from "../src/core/platform/viewport";

const keyboard = vi.hoisted(() => ({
  native: false,
  listeners: new Map<string, () => void>(),
  remove: vi.fn(async () => {}),
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => keyboard.native },
}));
vi.mock("@capacitor/keyboard", () => ({
  Keyboard: {
    addListener: vi.fn(async (name: string, callback: () => void) => {
      keyboard.listeners.set(name, callback);
      return { remove: keyboard.remove };
    }),
  },
}));

let stop: (() => void) | undefined;
let visual: EventTarget & { height: number };
beforeEach(() => {
  keyboard.native = false;
  keyboard.listeners.clear();
  visual = Object.assign(new EventTarget(), { height: 844 });
  vi.stubGlobal("visualViewport", visual);
  vi.stubGlobal("innerHeight", 844);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 0;
  });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => {
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("uses the visible viewport so the composer rises above an overlay keyboard", () => {
  stop = installKeyboardViewport();
  expect(document.documentElement.style.getPropertyValue("--app-height")).toBe(
    "844px",
  );
  const input = document.createElement("textarea");
  document.body.append(input);
  input.focus();
  visual.height = 510;
  visual.dispatchEvent(new Event("resize"));
  expect(document.documentElement.style.getPropertyValue("--app-height")).toBe(
    "510px",
  );
  expect(document.documentElement.dataset.keyboard).toBe("open");
  visual.height = 844;
  visual.dispatchEvent(new Event("resize"));
  expect(document.documentElement.dataset.keyboard).toBe("closed");
});

it("keeps navigation available when a search field is focused without a keyboard", () => {
  stop = installKeyboardViewport();
  const search = document.createElement("input");
  search.type = "search";
  document.body.append(search);
  search.focus();
  expect(document.documentElement.dataset.keyboard).toBe("closed");
  visual.height = 530;
  visual.dispatchEvent(new Event("resize"));
  expect(document.documentElement.dataset.keyboard).toBe("open");
  visual.height = 844;
  visual.dispatchEvent(new Event("resize"));
  expect(document.activeElement).toBe(search);
  expect(document.documentElement.dataset.keyboard).toBe("closed");
});

it("does not subtract the keyboard twice when Android already resized the WebView", () => {
  keyboard.native = true;
  stop = installKeyboardViewport();
  vi.stubGlobal("innerHeight", 510);
  visual.height = 510;
  keyboard.listeners.get("keyboardDidShow")?.();
  expect(document.documentElement.style.getPropertyValue("--app-height")).toBe(
    "510px",
  );
  expect(document.documentElement.dataset.keyboard).toBe("open");
  vi.stubGlobal("innerHeight", 844);
  visual.height = 844;
  keyboard.listeners.get("keyboardDidHide")?.();
  expect(document.documentElement.style.getPropertyValue("--app-height")).toBe(
    "844px",
  );
  expect(document.documentElement.dataset.keyboard).toBe("closed");
});

it("clears document panning even when a viewport scroll does not change its height", () => {
  const scrollTo = vi.fn();
  vi.stubGlobal("scrollTo", scrollTo);
  stop = installKeyboardViewport();
  document.documentElement.scrollTop = 310;
  document.body.scrollTop = 310;
  document.body.scrollLeft = 12;
  vi.stubGlobal("scrollY", 310);
  visual.dispatchEvent(new Event("scroll"));
  expect(scrollTo).toHaveBeenCalledWith(0, 0);
  expect(document.documentElement.scrollTop).toBe(0);
  expect(document.body.scrollTop).toBe(0);
  expect(document.body.scrollLeft).toBe(0);
});

it("restores the app after repeated keyboard closures and page restoration", () => {
  stop = installKeyboardViewport();
  for (const height of [510, 844, 470, 844]) {
    visual.height = height;
    document.documentElement.scrollTop = 280;
    window.dispatchEvent(new Event("resize"));
    expect(document.documentElement.scrollTop).toBe(0);
    expect(
      document.documentElement.style.getPropertyValue("--app-height"),
    ).toBe(`${height}px`);
  }
  document.body.scrollTop = 200;
  window.dispatchEvent(new Event("pageshow"));
  expect(document.body.scrollTop).toBe(0);
});

it("removes viewport overrides and native listeners when disposed", async () => {
  keyboard.native = true;
  stop = installKeyboardViewport();
  stop();
  stop = undefined;
  await Promise.resolve();
  await Promise.resolve();
  expect(keyboard.remove).toHaveBeenCalledTimes(2);
  expect(document.documentElement.style.getPropertyValue("--app-height")).toBe(
    "",
  );
  visual.height = 300;
  visual.dispatchEvent(new Event("resize"));
  document.body.scrollTop = 120;
  visual.dispatchEvent(new Event("scroll"));
  window.dispatchEvent(new Event("pageshow"));
  expect(document.body.scrollTop).toBe(120);
  expect(document.documentElement.style.getPropertyValue("--app-height")).toBe(
    "",
  );
});
