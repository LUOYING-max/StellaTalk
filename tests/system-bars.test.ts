import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { syncSystemBars } from "../src/core/platform/system-bars";

const native = vi.hoisted(() => {
  const setStyle = vi.fn();
  return {
    isNativePlatform: vi.fn(),
    getPlatform: vi.fn(),
    setStyle,
    registerPlugin: vi.fn(() => ({ setStyle })),
  };
});

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: native.isNativePlatform,
    getPlatform: native.getPlatform,
  },
  registerPlugin: native.registerPlugin,
}));

let themeColor: HTMLMetaElement;
let previousBackground: string;
let previousBackgroundPriority: string;

beforeEach(() => {
  vi.clearAllMocks();
  native.isNativePlatform.mockReturnValue(false);
  native.getPlatform.mockReturnValue("web");
  native.setStyle.mockReset().mockResolvedValue(undefined);
  previousBackground = document.documentElement.style.getPropertyValue("--bg");
  previousBackgroundPriority =
    document.documentElement.style.getPropertyPriority("--bg");
  document.documentElement.style.removeProperty("--bg");
  themeColor = document.createElement("meta");
  themeColor.name = "theme-color";
  themeColor.content = "#ffffff";
  document.head.append(themeColor);
});

afterEach(() => {
  themeColor.remove();
  if (previousBackground) {
    document.documentElement.style.setProperty(
      "--bg",
      previousBackground,
      previousBackgroundPriority,
    );
  } else {
    document.documentElement.style.removeProperty("--bg");
  }
});

describe("system bar appearance", () => {
  it("updates the browser theme color from the current CSS background", () => {
    document.documentElement.style.setProperty("--bg", "  #f4f5f6  ");
    syncSystemBars("light");
    expect(themeColor.content).toBe("#f4f5f6");

    document.documentElement.style.setProperty("--bg", "#101724");
    syncSystemBars("dark");
    expect(themeColor.content).toBe("#101724");
    expect(native.setStyle).not.toHaveBeenCalled();
  });

  it("falls back to a white browser theme color when CSS has no background", () => {
    syncSystemBars("light");
    expect(themeColor.content).toBe("#ffffff");
  });

  it.each([
    { isNative: false, platform: "web" },
    { isNative: false, platform: "android" },
    { isNative: true, platform: "ios" },
  ])(
    "does not call the Android bridge on $platform with native=$isNative",
    ({ isNative, platform }) => {
      native.isNativePlatform.mockReturnValue(isNative);
      native.getPlatform.mockReturnValue(platform);
      document.documentElement.style.setProperty("--bg", "#101724");

      syncSystemBars("dark");

      expect(themeColor.content).toBe("#101724");
      expect(native.setStyle).not.toHaveBeenCalled();
    },
  );

  it.each([
    { theme: "dark" as const, backgroundColor: "#101724", darkIcons: false },
    { theme: "starry" as const, backgroundColor: "#0c1025", darkIcons: false },
    { theme: "light" as const, backgroundColor: "#ffffff", darkIcons: true },
    { theme: "sakura" as const, backgroundColor: "#fff4f7", darkIcons: true },
  ])(
    "uses matching Android status bar colors for the $theme theme",
    ({ theme, backgroundColor, darkIcons }) => {
      native.isNativePlatform.mockReturnValue(true);
      native.getPlatform.mockReturnValue("android");
      document.documentElement.style.setProperty("--bg", backgroundColor);

      syncSystemBars(theme);

      expect(themeColor.content).toBe(backgroundColor);
      expect(native.setStyle).toHaveBeenCalledExactlyOnceWith({
        backgroundColor,
        darkIcons,
      });
    },
  );

  it.each(["dark", "starry"] as const)(
    "keeps authentication white with dark icons over a %s workspace theme",
    (theme) => {
      native.isNativePlatform.mockReturnValue(true);
      native.getPlatform.mockReturnValue("android");
      document.documentElement.style.setProperty("--bg", "#101724");

      syncSystemBars(theme, true);

      expect(themeColor.content).toBe("#ffffff");
      expect(native.setStyle).toHaveBeenCalledExactlyOnceWith({
        backgroundColor: "#ffffff",
        darkIcons: true,
      });
    },
  );

  it("updates native colors even when the page has no theme-color meta tag", () => {
    native.isNativePlatform.mockReturnValue(true);
    native.getPlatform.mockReturnValue("android");
    document.documentElement.style.setProperty("--bg", "#101724");
    themeColor.remove();

    expect(() => syncSystemBars("dark")).not.toThrow();
    expect(native.setStyle).toHaveBeenCalledExactlyOnceWith({
      backgroundColor: "#101724",
      darkIcons: false,
    });
  });

  it("handles a missing plugin in an older Android shell without an unhandled rejection", async () => {
    native.isNativePlatform.mockReturnValue(true);
    native.getPlatform.mockReturnValue("android");
    native.setStyle.mockRejectedValueOnce(new Error("SystemBars unavailable"));
    document.documentElement.style.setProperty("--bg", "#101724");
    const unhandledRejection = vi.fn();
    window.addEventListener("unhandledrejection", unhandledRejection);

    try {
      expect(syncSystemBars("dark")).toBeUndefined();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      expect(themeColor.content).toBe("#101724");
      expect(native.setStyle).toHaveBeenCalledTimes(1);
      expect(unhandledRejection).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("unhandledrejection", unhandledRejection);
    }
  });
});
