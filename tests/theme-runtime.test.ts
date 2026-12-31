import { afterEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { createCustomTheme } from "../src/core/themes";
import {
  applyAppTheme,
  setThemePreview,
  themePreview,
} from "../src/core/themes/runtime";
import { syncSystemBars } from "../src/core/platform/system-bars";

vi.mock("../src/core/platform/system-bars", () => ({
  syncSystemBars: vi.fn(),
}));

afterEach(() => {
  setThemePreview(null);
  applyAppTheme({ theme: "light" }, false);
  vi.clearAllMocks();
});

describe("主题应用与临时预览", () => {
  it("自定义明暗与动效独立，应用聊天配色并同步系统栏", () => {
    const theme = createCustomTheme("dark");
    theme.effect = "petals";
    theme.colors.accent = "#aabbcc";
    const settings = {
      theme: "starry" as const,
      customThemes: [theme],
      activeCustomThemeId: theme.id,
    };
    applyAppTheme(settings, false);
    const root = document.documentElement;
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.themeEffect).toBe("petals");
    expect(root.dataset.customTheme).toBe(theme.id);
    expect(root.style.getPropertyValue("--accent")).toBe("#aabbcc");
    expect(root.style.getPropertyValue("--custom-chat-self")).toBe(
      theme.colors.userBubble,
    );
    expect(syncSystemBars).toHaveBeenLastCalledWith("dark", false);
  });

  it("接受响应式草稿，预览快照不会改变保存值，取消后恢复原主题", () => {
    const saved = createCustomTheme("light");
    const draft = reactive(createCustomTheme("dark"));
    const settings = {
      theme: "sakura" as const,
      customThemes: [saved],
      activeCustomThemeId: saved.id,
    };
    const original = JSON.stringify(settings);
    setThemePreview(draft);
    draft.colors.background = "#112233";
    applyAppTheme(settings, false);
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(themePreview.value?.colors.background).not.toBe(
      draft.colors.background,
    );
    expect(JSON.stringify(settings)).toBe(original);
    setThemePreview(null);
    applyAppTheme(settings, false);
    expect(document.documentElement.dataset.customTheme).toBe(saved.id);
    expect(document.documentElement.style.getPropertyValue("--bg")).toBe(
      saved.colors.background,
    );
  });

  it("切回内置主题清理所有自定义变量，保留其它根样式", () => {
    const root = document.documentElement;
    root.style.setProperty("--app-height", "700px");
    const theme = createCustomTheme();
    applyAppTheme(
      { theme: "light", customThemes: [theme], activeCustomThemeId: theme.id },
      false,
    );
    applyAppTheme({ theme: "system" }, true);
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.themeEffect).toBe("moonlight");
    expect(root.dataset.customTheme).toBeUndefined();
    expect(root.style.getPropertyValue("--bg")).toBe("");
    expect(root.style.getPropertyValue("--custom-theme-background")).toBe("");
    expect(root.style.getPropertyValue("--app-height")).toBe("700px");
    root.style.removeProperty("--app-height");
  });

  it("认证页面不应用主题草稿，缺失的主题引用回退到内置主题", () => {
    setThemePreview(createCustomTheme("dark"));
    applyAppTheme({ theme: "light" }, false, true);
    expect(document.documentElement.dataset.customTheme).toBeUndefined();
    expect(syncSystemBars).toHaveBeenLastCalledWith("light", true);
    setThemePreview(null);
    applyAppTheme({ theme: "sakura", activeCustomThemeId: "missing" }, true);
    expect(document.documentElement.dataset.theme).toBe("sakura");
    expect(document.documentElement.dataset.themeEffect).toBe("petals");
  });
});
