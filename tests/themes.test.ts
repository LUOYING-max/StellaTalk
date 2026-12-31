import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import {
  APP_THEMES,
  isAppTheme,
  type AppSettings,
  type CustomTheme,
} from "../src/data/models";
import { repository } from "../src/data/repositories";
import { migrateLegacy } from "../src/data/repositories/migration";
import {
  DEFAULT_SETTINGS,
  parseBackup,
} from "../src/data/repositories/validation";

function customTheme(id = "lavender-night"): CustomTheme {
  return {
    schemaVersion: 1,
    id,
    name: "薰衣草之夜",
    author: "主题作者",
    mode: "dark",
    colors: {
      background: "#171321",
      text: "#F4EFFA",
      accent: "#BBA0EF",
    },
    effect: "stars",
    radius: 16,
  };
}

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
});
afterAll(async () => {
  await db.delete();
});

describe("主题设置与数据兼容", () => {
  it("默认浅色，支持四种视觉主题与跟随系统", async () => {
    expect(APP_THEMES).toEqual(["light", "dark", "starry", "sakura", "system"]);
    expect(DEFAULT_SETTINGS.theme).toBe("light");
    expect((await repository.getSettings()).theme).toBe("light");
    expect(isAppTheme("starry")).toBe(true);
    expect(isAppTheme("sakura")).toBe(true);
    for (const invalid of ["unknown", "Starry", "", 1, null, {}])
      expect(isAppTheme(invalid)).toBe(false);
  });

  it.each(APP_THEMES)(
    "%s 保存后重新初始化不变，备份导入后保留",
    async (theme) => {
      await repository.initialize();
      await repository.setSettings({ theme });
      await repository.initialize();
      expect((await repository.getSettings()).theme).toBe(theme);
      const backup = await repository.exportData();
      expect(parseBackup(backup).settings.theme).toBe(theme);
      await repository.setSettings({
        theme: theme === "dark" ? "light" : "dark",
      });
      await repository.importData(backup);
      expect((await repository.getSettings()).theme).toBe(theme);
    },
  );

  it.each(APP_THEMES)("旧 localStorage 的 %s 主题迁移后保留", async (theme) => {
    const source = JSON.stringify({ settings: { theme, enterToSend: false } });
    expect(migrateLegacy(source).settings.theme).toBe(theme);
    localStorage.setItem("stellatalk:mvp:v1", source);
    await repository.initialize();
    expect((await repository.getSettings()).theme).toBe(theme);
    expect((await repository.getSettings()).enterToSend).toBe(false);
  });

  it("旧版未知主题回退浅色，当前设置与备份拒绝未知值且不覆盖原值", async () => {
    expect(
      migrateLegacy(JSON.stringify({ settings: { theme: "old-neon" } }))
        .settings.theme,
    ).toBe("light");
    await repository.initialize();
    await repository.setSettings({ theme: "sakura" });
    await expect(
      repository.setSettings({ theme: "unknown" as AppSettings["theme"] }),
    ).rejects.toThrow("settings.theme");
    const backup = JSON.parse(await repository.exportData());
    backup.data.settings.theme = "unknown";
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "settings.theme",
    );
    expect((await repository.getSettings()).theme).toBe("sakura");
  });

  it("旧 v2 备份的三种原有主题继续可导入，无需提升备份版本", async () => {
    await repository.initialize();
    const backup = JSON.parse(await repository.exportData());
    for (const theme of ["light", "dark", "system"] as const) {
      backup.data.settings.theme = theme;
      await repository.importData(JSON.stringify(backup));
      expect((await repository.getSettings()).theme).toBe(theme);
    }
    expect(backup.version).toBe(3);
  });

  it("自定义主题与当前选择在重新初始化和完整备份恢复后保留", async () => {
    const themes = [customTheme(), customTheme("lavender-quiet")];
    await repository.initialize();
    await repository.setSettings({
      theme: "sakura",
      customThemes: themes,
      activeCustomThemeId: themes[0].id,
    });
    await repository.initialize();
    expect(await repository.getSettings()).toMatchObject({
      theme: "sakura",
      customThemes: themes,
      activeCustomThemeId: themes[0].id,
    });

    const backup = await repository.exportData();
    expect(parseBackup(backup).settings.customThemes).toEqual(themes);
    await repository.setSettings({ customThemes: [], activeCustomThemeId: "" });
    await repository.importData(backup);
    expect(await repository.getSettings()).toMatchObject({
      customThemes: themes,
      activeCustomThemeId: themes[0].id,
    });

    await repository.setSettings({ theme: "light", activeCustomThemeId: "" });
    expect((await repository.getSettings()).customThemes).toEqual(themes);
  });

  it("旧本机设置缺少自定义主题字段时补齐默认值，后续偏好写入保留内置主题", async () => {
    const legacy: AppSettings = { ...DEFAULT_SETTINGS, theme: "starry" };
    delete legacy.customThemes;
    delete legacy.activeCustomThemeId;
    await db.settings.put({ key: "preferences", value: legacy });
    expect(await repository.getSettings()).toMatchObject({
      theme: "starry",
      customThemes: [],
      activeCustomThemeId: "",
    });
    await repository.setSettings({ enterToSend: false });
    expect(await repository.getSettings()).toMatchObject({
      theme: "starry",
      customThemes: [],
      activeCustomThemeId: "",
      enterToSend: false,
    });
  });

  it.each([2, 3])("旧 v%s 备份缺少自定义主题字段时仍可恢复", async (version) => {
    await repository.initialize();
    const backup = JSON.parse(await repository.exportData());
    backup.version = version;
    backup.data.settings.theme = "dark";
    delete backup.data.settings.customThemes;
    delete backup.data.settings.activeCustomThemeId;
    if (version === 2) {
      delete backup.data.media;
      delete backup.data.stickers;
    }
    await repository.setSettings({
      customThemes: [customTheme()],
      activeCustomThemeId: "lavender-night",
    });
    await repository.importData(JSON.stringify(backup));
    expect(await repository.getSettings()).toMatchObject({
      theme: "dark",
      customThemes: [],
      activeCustomThemeId: "",
    });
  });

  it("拒绝重复主题、畸形配色和不存在的选中引用，并保留原设置", async () => {
    await repository.initialize();
    await repository.setSettings({
      customThemes: [customTheme()],
      activeCustomThemeId: "lavender-night",
    });
    const original = await repository.getSettings();
    await expect(
      repository.setSettings({ activeCustomThemeId: "missing-theme" }),
    ).rejects.toThrow("settings.activeCustomThemeId");
    await expect(
      repository.setSettings({ customThemes: [] }),
    ).rejects.toThrow("settings.activeCustomThemeId");
    await expect(
      repository.setSettings({ customThemes: [customTheme(), customTheme()] }),
    ).rejects.toThrow("settings.customThemes");
    const malformed = customTheme();
    malformed.colors.background = "url(https://example.com/tracker.png)";
    await expect(
      repository.setSettings({ customThemes: [malformed] }),
    ).rejects.toThrow("settings.customThemes");
    expect(await repository.getSettings()).toEqual(original);
  });

  it("主题校验失败的完整备份不会覆盖现有主题或其它偏好", async () => {
    await repository.initialize();
    await repository.setSettings({
      userName: "原来的名字",
      customThemes: [customTheme()],
      activeCustomThemeId: "lavender-night",
    });
    const original = await repository.getSettings();
    const backup = JSON.parse(await repository.exportData());
    backup.data.settings.userName = "不应写入";
    backup.data.settings.activeCustomThemeId = "missing-theme";
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "settings.activeCustomThemeId",
    );
    expect(await repository.getSettings()).toEqual(original);

    backup.data.settings.activeCustomThemeId = "lavender-night";
    backup.data.settings.customThemes[0].script = "alert('unexpected')";
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "settings.customThemes",
    );
    expect(await repository.getSettings()).toEqual(original);
  });
});
