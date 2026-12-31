import { validateBackground as validateCover, isVideoBackground } from "../media/background";

export const THEME_FILE_MAX_BYTES = 2 * 1024 * 1024;
export const MAX_CUSTOM_THEMES = 20;

export interface CustomTheme {
  schemaVersion: 1;
  id: string;
  name: string;
  author?: string;
  mode: "light" | "dark";
  colors: {
    background: string;
    text: string;
    accent: string;
    panel?: string;
    muted?: string;
    onAccent?: string;
    border?: string;
    userBubble?: string;
    assistantBubble?: string;
    sidebar?: string;
  };
  effect: "none" | "stars" | "petals" | "moonlight";
  radius?: number;
  background?: string;
}

export const BUILTIN_THEME_OPTIONS = [
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
  { value: "starry", label: "星空" },
  { value: "sakura", label: "樱花" },
  { value: "system", label: "跟随系统" },
] as const;

const THEME_KEYS = new Set([
  "schemaVersion",
  "id",
  "name",
  "author",
  "mode",
  "colors",
  "effect",
  "radius",
  "background",
]);
const COLOR_KEYS = new Set([
  "background",
  "text",
  "accent",
  "panel",
  "muted",
  "onAccent",
  "border",
  "userBubble",
  "assistantBubble",
  "sidebar",
]);
const EFFECTS = ["none", "stars", "petals", "moonlight"];
const REQUIRED_KEYS = [
  "schemaVersion",
  "id",
  "name",
  "mode",
  "colors",
  "effect",
];

function plain(value: unknown): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  );
}

function textBytes(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Theme packages contain data only; internal selectors and CSS are not public API. */
export function isCustomTheme(value: unknown): value is CustomTheme {
  if (
    !plain(value) ||
    Object.keys(value).some((key) => !THEME_KEYS.has(key)) ||
    REQUIRED_KEYS.some((key) => !Object.hasOwn(value, key)) ||
    value.schemaVersion !== 1 ||
    typeof value.id !== "string" ||
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(value.id) ||
    BUILTIN_THEME_OPTIONS.some((theme) => theme.value === value.id) ||
    typeof value.name !== "string" ||
    !value.name.trim() ||
    value.name.length > 40 ||
    (value.author !== undefined &&
      (typeof value.author !== "string" || value.author.length > 60)) ||
    (value.mode !== "light" && value.mode !== "dark") ||
    typeof value.effect !== "string" ||
    !EFFECTS.includes(value.effect) ||
    (value.radius !== undefined &&
      (typeof value.radius !== "number" ||
        !Number.isFinite(value.radius) ||
        value.radius < 0 ||
        value.radius > 28)) ||
    (value.background !== undefined && !validateCover(value.background)) ||
    !plain(value.colors) ||
    ["background", "text", "accent"].some(
      (key) => !Object.hasOwn(value.colors as object, key),
    ) ||
    Object.entries(value.colors).some(
      ([key, color]) =>
        !COLOR_KEYS.has(key) ||
        typeof color !== "string" ||
        !/^#[0-9a-f]{6}$/i.test(color),
    )
  )
    return false;

  return textBytes(JSON.stringify(value)) <= THEME_FILE_MAX_BYTES;
}

export function isCustomThemeList(value: unknown): value is CustomTheme[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_CUSTOM_THEMES &&
    value.every(isCustomTheme) &&
    new Set(value.map((theme) => theme.id)).size === value.length
  );
}

export function parseThemeFile(text: string): CustomTheme {
  if (!text.trim() || textBytes(text) > THEME_FILE_MAX_BYTES)
    throw new Error("主题文件不能为空，且不能超过 2 MiB。");
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("主题文件不是有效的 JSON，请重新选择文件。");
  }
  if (!isCustomTheme(value))
    throw new Error("主题格式无效或版本不支持，请检查主题名称、颜色和图片。");
  return value;
}

export function serializeTheme(theme: CustomTheme): string {
  if (!isCustomTheme(theme)) throw new Error("主题格式无效，无法导出。");
  const text = `${JSON.stringify(theme, null, 2)}\n`;
  if (textBytes(text) > THEME_FILE_MAX_BYTES)
    throw new Error("主题文件超过 2 MiB，请缩小背景图片后重试。");
  return text;
}

export function createCustomTheme(
  mode: CustomTheme["mode"] = "light",
): CustomTheme {
  return {
    schemaVersion: 1,
    id: `theme-${crypto.randomUUID()}`,
    name: "我的主题",
    mode,
    colors:
      mode === "dark"
        ? {
            background: "#151d2c",
            text: "#edf0f9",
            accent: "#d0d9f2",
            panel: "#1e293b",
            muted: "#adb9cc",
            onAccent: "#202d46",
            border: "#3b4960",
            userBubble: "#2a3850",
            assistantBubble: "#1e293b",
            sidebar: "#182132",
          }
        : {
            background: "#ffffff",
            text: "#242424",
            accent: "#303030",
            panel: "#ffffff",
            muted: "#747474",
            onAccent: "#ffffff",
            border: "#e8e8e8",
            userBubble: "#f0f0f0",
            assistantBubble: "#ffffff",
            sidebar: "#ffffff",
          },
    effect: "none",
    radius: 20,
  };
}

function mix(first: string, second: string, amount: number): string {
  const channel = (color: string, offset: number) =>
    Number.parseInt(color.slice(offset, offset + 2), 16);
  return `#${[1, 3, 5]
    .map((offset) =>
      Math.round(
        channel(first, offset) * (1 - amount) +
          channel(second, offset) * amount,
      )
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function accentText(accent: string): string {
  const channels = [1, 3, 5].map((offset) => {
    const channel = Number.parseInt(accent.slice(offset, offset + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const luminance =
    channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
  return luminance > 0.179 ? "#171717" : "#ffffff";
}

export function getThemeVariables(theme: CustomTheme): Record<string, string> {
  if (!isCustomTheme(theme)) throw new Error("主题格式无效，无法预览。");
  const colors = theme.colors;
  const dark = theme.mode === "dark";
  const panel =
    colors.panel ?? mix(colors.background, colors.text, dark ? 0.055 : 0.015);
  const soft = mix(colors.background, colors.text, dark ? 0.1 : 0.045);
  const userBubble =
    colors.userBubble ?? mix(colors.background, colors.accent, 0.15);
  const radius = theme.radius ?? 20;
  return {
    "--bg": colors.background,
    "--panel": panel,
    "--ink": colors.text,
    "--muted": colors.muted ?? mix(colors.text, colors.background, 0.45),
    "--accent": colors.accent,
    "--accent-hover": mix(colors.accent, dark ? "#ffffff" : "#000000", 0.16),
    "--on-accent": colors.onAccent ?? accentText(colors.accent),
    "--soft": soft,
    "--line": colors.border ?? mix(colors.background, colors.text, 0.16),
    "--danger": dark ? "#f29292" : "#bd4848",
    "--sidebar": colors.sidebar ?? panel,
    "--list-bg": colors.background,
    "--surface-hover": mix(colors.background, colors.text, dark ? 0.13 : 0.07),
    "--surface-float": `color-mix(in srgb, ${panel} 94%, transparent)`,
    "--gold": colors.accent,
    "--sakura": colors.accent,
    "--hero": soft,
    "--shadow": dark ? "0 8px 28px #00000018" : "none",
    "--chat-canvas": colors.background,
    "--chat-message": colors.assistantBubble ?? panel,
    "--chat-self": userBubble,
    "--custom-chat-canvas": colors.background,
    "--custom-chat-message": colors.assistantBubble ?? panel,
    "--custom-chat-self": userBubble,
    "--chat-user": userBubble,
    "--radius-card": `${radius}px`,
    "--radius-control": `${Math.round(radius * 0.7)}px`,
    "--radius-message": `${radius}px`,
    "--el-border-radius-base": `${Math.round(radius * 0.7)}px`,
    "--custom-theme-background": theme.background && !isVideoBackground(theme.background)
      ? `url("${theme.background}")`
      : "none",
  };
}

export function getThemeLabel(settings: {
  theme: string;
  customThemes?: CustomTheme[];
  activeCustomThemeId?: string;
}): string {
  const custom = settings.customThemes?.find(
    (theme) => theme.id === settings.activeCustomThemeId,
  );
  return (
    custom?.name ??
    BUILTIN_THEME_OPTIONS.find((theme) => theme.value === settings.theme)
      ?.label ??
    "浅色"
  );
}
