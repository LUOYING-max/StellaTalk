import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  createCustomTheme,
  getThemeLabel,
  getThemeVariables,
  isCustomTheme,
  isCustomThemeList,
  MAX_CUSTOM_THEMES,
  parseThemeFile,
  serializeTheme,
  THEME_FILE_MAX_BYTES,
  type CustomTheme,
} from "../src/core/themes";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jE1kAAAAASUVORK5CYII=";
const exampleText = readFileSync("public/themes/lavender-night.json", "utf8");
const minimal = (): CustomTheme => ({
  schemaVersion: 1,
  id: "test-theme",
  name: "测试主题",
  mode: "light",
  colors: {
    background: "#ffffff",
    text: "#242424",
    accent: "#303030",
  },
  effect: "none",
});

describe("自定义主题文件", () => {
  it("公开示例可导入，导出往返保留所有配置与内嵌图片", () => {
    const theme = parseThemeFile(exampleText);
    theme.background = png;
    expect(parseThemeFile(serializeTheme(theme))).toEqual(theme);
    expect(parseThemeFile(`\uFEFF${exampleText}`)).toEqual(
      JSON.parse(exampleText),
    );
    expect(isCustomTheme(minimal())).toBe(true);
  });

  it.each([
    { schemaVersion: 2 },
    { id: "dark" },
    { id: "Theme" },
    { id: "../theme" },
    { id: "x".repeat(65) },
    { name: " " },
    { name: "长".repeat(41) },
    { author: "长".repeat(61) },
    { mode: "system" },
    { effect: "custom-script" },
    { radius: -1 },
    { radius: 29 },
    { radius: null },
    { script: "alert(1)" },
    { css: "body { display:none }" },
  ])("拒绝不受支持或无效字段 %j", (patch) => {
    expect(() =>
      parseThemeFile(JSON.stringify({ ...minimal(), ...patch })),
    ).toThrow("主题格式");
  });

  it("拒绝继承的必填值与原型字段", () => {
    expect(isCustomTheme(Object.create(minimal()))).toBe(false);
    expect(
      isCustomTheme(
        JSON.parse(
          JSON.stringify(minimal()).replace(
            '"schemaVersion":1',
            '"schemaVersion":1,"__proto__":{"polluted":true}',
          ),
        ),
      ),
    ).toBe(false);
  });

  it.each([
    { text: "#fff" },
    { background: "red" },
    { accent: "#ffffff;display:none" },
    { extra: "#ffffff" },
    { text: null },
  ])("只接受公开的颜色字段与六位十六进制色值 %j", (patch) => {
    const theme = minimal();
    expect(
      isCustomTheme({ ...theme, colors: { ...theme.colors, ...patch } }),
    ).toBe(false);
  });

  it("拒绝缺少必填颜色与错误 JSON", () => {
    expect(
      isCustomTheme({ ...minimal(), colors: { background: "#ffffff" } }),
    ).toBe(false);
    expect(() => parseThemeFile("{broken")).toThrow("有效的 JSON");
    expect(() => parseThemeFile("null")).toThrow("主题格式");
  });

  it.each([
    "https://example.com/wallpaper.png",
    "file:///C:/wallpaper.png",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    "data:image/png;base64,YWJjZA==",
    "data:image/gif;base64,R0lGODlh",
  ])("拒绝外部地址和伪装图片 %s", (background) => {
    expect(isCustomTheme({ ...minimal(), background })).toBe(false);
  });

  it("以 UTF-8 字节限制完整文件，包括空白和多字节字符", () => {
    expect(() => parseThemeFile(" ".repeat(THEME_FILE_MAX_BYTES + 1))).toThrow(
      "2 MiB",
    );
    expect(() =>
      parseThemeFile(`"${"樱".repeat(THEME_FILE_MAX_BYTES / 2)}"`),
    ).toThrow("2 MiB");
    const compact = JSON.stringify(minimal());
    expect(() =>
      parseThemeFile(`${compact}${" ".repeat(THEME_FILE_MAX_BYTES)}`),
    ).toThrow("2 MiB");
  });

  it("列表限制数量并拒绝重复 ID 或无效成员", () => {
    const list = Array.from({ length: MAX_CUSTOM_THEMES }, (_, index) => ({
      ...minimal(),
      id: `theme-${index}`,
    }));
    expect(isCustomThemeList(list)).toBe(true);
    expect(isCustomThemeList([...list, { ...minimal(), id: "extra" }])).toBe(
      false,
    );
    expect(isCustomThemeList([minimal(), minimal()])).toBe(false);
    expect(isCustomThemeList([null])).toBe(false);
  });
});

describe("主题参数应用", () => {
  it("创建有效且 ID 独立的浅色和深色主题", () => {
    const light = createCustomTheme();
    const dark = createCustomTheme("dark");
    expect(isCustomTheme(light)).toBe(true);
    expect(isCustomTheme(dark)).toBe(true);
    expect(light.id).not.toBe(dark.id);
    expect(dark.mode).toBe("dark");
  });

  it("自定义气泡、背景图和圆角映射到实际聊天变量", () => {
    const theme = minimal();
    theme.colors.userBubble = "#abc123";
    theme.colors.assistantBubble = "#def456";
    theme.radius = 0;
    theme.background = png;
    const variables = getThemeVariables(theme);
    expect(variables["--chat-canvas"]).toBe(theme.colors.background);
    expect(variables["--chat-self"]).toBe("#abc123");
    expect(variables["--chat-user"]).toBe("#abc123");
    expect(variables["--chat-message"]).toBe("#def456");
    expect(variables["--radius-card"]).toBe("0px");
    expect(variables["--radius-control"]).toBe("0px");
    expect(variables["--custom-theme-background"]).toBe(`url("${png}")`);
    expect(getThemeVariables(minimal())["--custom-theme-background"]).toBe(
      "none",
    );
  });

  it("根据主色自动提供可读按钮文字，允许显式覆盖", () => {
    const theme = minimal();
    theme.colors.accent = "#ffffff";
    expect(getThemeVariables(theme)["--on-accent"]).toBe("#171717");
    theme.colors.accent = "#000000";
    expect(getThemeVariables(theme)["--on-accent"]).toBe("#ffffff");
    theme.colors.onAccent = "#abcdef";
    expect(getThemeVariables(theme)["--on-accent"]).toBe("#abcdef");
  });

  it("缺失自定义引用回退内置名称，正常引用显示自定义名称", () => {
    const theme = minimal();
    expect(
      getThemeLabel({ theme: "starry", activeCustomThemeId: "missing" }),
    ).toBe("星空");
    expect(
      getThemeLabel({
        theme: "light",
        customThemes: [theme],
        activeCustomThemeId: theme.id,
      }),
    ).toBe("测试主题");
  });
});
