import { shallowRef } from "vue";
import type { AppSettings } from "../../data/models";
import { getThemeVariables, isCustomTheme, type CustomTheme } from ".";
import { syncSystemBars } from "../platform/system-bars";

export const themePreview = shallowRef<CustomTheme | null>(null);

export function setThemePreview(theme: CustomTheme | null): void {
  if (theme && !isCustomTheme(theme))
    throw new Error("主题格式无效，无法预览。");
  themePreview.value = theme
    ? (JSON.parse(JSON.stringify(theme)) as CustomTheme)
    : null;
}

const appliedVariables = new Set<string>();
const builtinEffects = {
  light: "meteors",
  dark: "moonlight",
  starry: "stars",
  sakura: "petals",
} as const;

/** Apply a saved theme or temporary draft without persisting preview changes. */
export function applyAppTheme(
  settings: Pick<AppSettings, "theme" | "customThemes" | "activeCustomThemeId">,
  systemDark: boolean,
  authenticationPage = false,
): void {
  const root = document.documentElement;
  const selected = settings.customThemes?.find(
    (theme) => theme.id === settings.activeCustomThemeId,
  );
  const custom = authenticationPage
    ? undefined
    : (themePreview.value ?? selected);
  const builtin =
    settings.theme === "system"
      ? systemDark
        ? "dark"
        : "light"
      : settings.theme;
  for (const variable of appliedVariables) root.style.removeProperty(variable);
  appliedVariables.clear();
  root.dataset.theme = custom?.mode ?? builtin;
  root.dataset.themeEffect = custom?.effect ?? builtinEffects[builtin];
  if (custom) {
    root.dataset.customTheme = custom.id;
    root.dataset.themeWallpaper = custom.background ? "true" : "false";
    for (const [variable, value] of Object.entries(getThemeVariables(custom))) {
      root.style.setProperty(variable, value);
      appliedVariables.add(variable);
    }
  } else {
    delete root.dataset.customTheme;
    delete root.dataset.themeWallpaper;
  }
  syncSystemBars(custom?.mode ?? builtin, authenticationPage);
}
