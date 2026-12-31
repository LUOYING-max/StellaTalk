import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { useWorkspaceStore } from "../src/stores/workspace";
import {
  createCustomTheme,
  parseThemeFile,
  serializeTheme,
  THEME_FILE_MAX_BYTES,
  type CustomTheme,
} from "../src/core/themes";
import * as backgrounds from "../src/core/media/background";
import { authState } from "../src/core/auth/session";
import CustomThemeEditor from "../src/components/CustomThemeEditor.vue";

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  exportFile: vi.fn(),
}));
vi.mock("../src/core/themes/runtime", () => ({
  setThemePreview: mocks.preview,
}));
vi.mock("../src/core/platform/files", () => ({
  exportTextFile: mocks.exportFile,
}));
vi.mock("../src/core/auth/session", async (original) => {
  const actual = await original<typeof import("../src/core/auth/session")>();
  const { reactive } = await import("vue");
  return {
    ...actual,
    authState: reactive({
      status: "anonymous",
      accessToken: null,
      user: null,
      bootstrapError: "",
    }),
  };
});

const picture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
let view: VueWrapper | undefined;
let store: ReturnType<typeof useWorkspaceStore>;

beforeEach(async () => {
  vi.clearAllMocks();
  mocks.exportFile.mockResolvedValue("downloaded");
  (authState as { accessToken: string | null }).accessToken = null;
  localStorage.clear();
  await db.delete();
  await db.open();
  setActivePinia(createPinia());
  store = useWorkspaceStore();
  await store.init();
});
afterEach(async () => {
  view?.unmount();
  view = undefined;
  vi.restoreAllMocks();
  await db.delete();
  document.body.innerHTML = "";
});

function opened() {
  view = mount(CustomThemeEditor, {
    attachTo: document.body,
    global: { stubs: { Teleport: true } },
  });
  return view;
}
function button(text: string) {
  return view!.findAll("button").find((item) => item.text() === text)!;
}
function importFile(
  content: string,
  read = vi.fn().mockResolvedValue(content),
) {
  const file = new File([content], "theme.json", { type: "application/json" });
  Object.defineProperty(file, "text", { value: read });
  return { file, read };
}
async function chooseFile(label: string, file: File) {
  const input = view!.get<HTMLInputElement>(`[aria-label="${label}"]`);
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: [file],
  });
  await input.trigger("change");
}
async function savedTheme(name = "夜色") {
  const theme = { ...createCustomTheme("dark"), name };
  await store.setSettings({
    theme: "dark",
    customThemes: [theme],
    activeCustomThemeId: theme.id,
  });
  return theme;
}

describe("自定义主题编辑器", () => {
  it("客户端不展示管理员动效制作说明，仍保留新建和导入主题", () => {
    opened();
    expect(view!.find(".content-creation-guide").exists()).toBe(false);
    expect(view!.text()).not.toContain("动效制作说明");
    expect(button("新建主题").exists()).toBe(true);
    expect(button("导入主题").exists()).toBe(true);
  });

  it("新建和改色只更新预览，取消与关闭不会保存草稿", async () => {
    opened();
    const original = await repository.getSettings();
    await button("新建主题").trigger("click");
    await view!.get('[aria-label="主题名称"]').setValue("尚未保存");
    await view!.get('[aria-label="主题主色颜色"]').setValue("#aa33cc");
    expect(mocks.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({
        name: "尚未保存",
        colors: expect.objectContaining({ accent: "#aa33cc" }),
      }),
    );
    expect(await repository.getSettings()).toEqual(original);
    await button("取消").trigger("click");
    expect(view!.find('[role="dialog"]').exists()).toBe(false);
    expect(mocks.preview).toHaveBeenLastCalledWith(null);
    expect(await repository.getSettings()).toEqual(original);

    await button("新建主题").trigger("click");
    expect(
      view!.get<HTMLInputElement>('[aria-label="主题名称"]').element.value,
    ).toBe("我的主题");
    await view!.get('[aria-label="关闭弹窗"]').trigger("click");
    expect(mocks.preview).toHaveBeenLastCalledWith(null);
  });

  it("保存一次即可持久化、激活并关闭编辑器，模式和气泡设置一起保存", async () => {
    opened();
    const save = vi.spyOn(store, "setSettings");
    await button("新建主题").trigger("click");
    await view!.get('[aria-label="主题名称"]').setValue("  紫色夜空  ");
    await view!.get('[aria-label="主题作者"]').setValue("  星辰  ");
    await view!.get('[aria-label="主题基础模式"]').setValue("dark");
    await view!.get('[aria-label="主题我的气泡颜色"]').setValue("#553366");
    await view!.get('[aria-label="主题背景动效"]').setValue("stars");
    await view!.get('[aria-label="主题圆角"]').setValue("12");
    await view!.get("form").trigger("submit");
    await flushPromises();
    expect(save).toHaveBeenCalledOnce();
    const settings = await repository.getSettings();
    const theme = settings.customThemes![0]!;
    expect(theme).toMatchObject({
      name: "紫色夜空",
      author: "星辰",
      mode: "dark",
      colors: { userBubble: "#553366" },
      effect: "stars",
      radius: 12,
    });
    expect(settings.activeCustomThemeId).toBe(theme.id);
    expect(view!.find('[role="dialog"]').exists()).toBe(false);
    expect(
      view!
        .get(`[aria-label="应用主题 ${theme.name}"]`)
        .attributes("aria-pressed"),
    ).toBe("true");
    expect(mocks.preview).toHaveBeenLastCalledWith(null);
  });

  it("保存失败保留编辑内容和预览，允许重试", async () => {
    opened();
    const save = vi
      .spyOn(store, "setSettings")
      .mockRejectedValueOnce(new Error("存储空间不足"));
    await button("新建主题").trigger("click");
    await view!.get('[aria-label="主题名称"]').setValue("保留草稿");
    await view!.get("form").trigger("submit");
    await flushPromises();
    expect(view!.get('[role="alert"]').text()).toBe("存储空间不足");
    expect(
      view!.get<HTMLInputElement>('[aria-label="主题名称"]').element.value,
    ).toBe("保留草稿");
    expect((await repository.getSettings()).customThemes).toEqual([]);
    expect(mocks.preview).not.toHaveBeenLastCalledWith(null);
    await view!.get("form").trigger("submit");
    await flushPromises();
    expect(save).toHaveBeenCalledTimes(2);
    await vi.waitFor(() =>
      expect(view!.find('[role="dialog"]').exists()).toBe(false),
    );
    expect((await repository.getSettings()).customThemes![0]!.name).toBe(
      "保留草稿",
    );
  });

  it("导入重复主题保留当前主题并添加副本，明确应用后才切换", async () => {
    const original = await savedTheme();
    opened();
    const imported = {
      ...original,
      colors: { ...original.colors, accent: "#aa3377" },
    };
    const { file } = importFile(serializeTheme(imported));
    await chooseFile("导入主题文件", file);
    await flushPromises();
    const settings = await repository.getSettings();
    expect(settings.customThemes).toHaveLength(2);
    expect(settings.customThemes![0]).toEqual(original);
    const copy = settings.customThemes![1]!;
    expect(copy.id).not.toBe(original.id);
    expect(copy.colors.accent).toBe("#aa3377");
    expect(settings.activeCustomThemeId).toBe(original.id);
    expect(view!.get('[role="status"]').text()).toContain("副本");
    await view!
      .findAll(`[aria-label="应用主题 ${original.name}"]`)[1]!
      .trigger("click");
    await flushPromises();
    expect((await repository.getSettings()).activeCustomThemeId).toBe(copy.id);
  });

  it("拒绝无效与超大导入，原主题和选中状态保持完整", async () => {
    await savedTheme();
    opened();
    const original = await repository.getSettings();
    const invalid = importFile('{"name":"broken"}');
    await chooseFile("导入主题文件", invalid.file);
    await flushPromises();
    expect(store.toast.message).toContain("主题格式无效");
    expect(await repository.getSettings()).toEqual(original);
    const large = importFile("x");
    Object.defineProperty(large.file, "size", {
      value: THEME_FILE_MAX_BYTES + 1,
    });
    await chooseFile("导入主题文件", large.file);
    await flushPromises();
    expect(large.read).not.toHaveBeenCalled();
    expect(store.toast.message).toContain("2 MiB");
    expect(await repository.getSettings()).toEqual(original);
  });

  it("导出使用跨平台文件接口，得到可重新导入的主题配置", async () => {
    const theme = await savedTheme();
    opened();
    await view!.get(`[aria-label="导出主题 ${theme.name}"]`).trigger("click");
    await flushPromises();
    expect(mocks.exportFile).toHaveBeenCalledOnce();
    const options = mocks.exportFile.mock.calls[0]![0] as {
      content: string;
      filename: string;
      mimeType: string;
    };
    expect(parseThemeFile(options.content)).toEqual(theme);
    expect(options.filename).toBe(`樱绊-主题-${theme.id}.json`);
    expect(options.mimeType).toBe("application/json");
    expect(view!.get('[role="status"]').text()).toBe("主题已导出。");
  });

  it("聊天背景图先保存到草稿，关闭实时预览及取消均恢复原外观", async () => {
    const prepare = vi
      .spyOn(backgrounds, "prepareBackground")
      .mockResolvedValue(picture);
    opened();
    await button("新建主题").trigger("click");
    await chooseFile(
      "主题背景图片文件",
      new File(["png"], "background.png", { type: "image/png" }),
    );
    await flushPromises();
    expect(prepare).toHaveBeenCalledWith(expect.any(File), {
      maxLength: 1024 * 1024,
    });
    expect(view!.get('img[alt="主题聊天背景"]').attributes("src")).toBe(
      picture,
    );
    expect(mocks.preview).toHaveBeenLastCalledWith(
      expect.objectContaining({ background: picture }),
    );
    expect((await repository.getSettings()).customThemes).toEqual([]);
    await view!.get('input[type="checkbox"]').setValue(false);
    expect(mocks.preview).toHaveBeenLastCalledWith(null);
    await button("取消").trigger("click");
    expect((await repository.getSettings()).customThemes).toEqual([]);
  });

  it("删除当前主题回到内置主题，恢复默认保留其它主题供再次应用", async () => {
    const first = await savedTheme();
    const second: CustomTheme = { ...createCustomTheme(), name: "春日" };
    await store.setSettings({ customThemes: [first, second] });
    opened();
    await view!.get(`[aria-label="删除主题 ${first.name}"]`).trigger("click");
    await flushPromises();
    expect(await repository.getSettings()).toMatchObject({
      theme: "dark",
      activeCustomThemeId: "",
      customThemes: [second],
    });
    await button("恢复默认").trigger("click");
    await flushPromises();
    expect(await repository.getSettings()).toMatchObject({
      theme: "light",
      activeCustomThemeId: "",
      customThemes: [second],
    });
  });

  it("账号上下文变化时关闭编辑清除预览，并丢弃此前尚未完成的文件读取", async () => {
    opened();
    await button("新建主题").trigger("click");
    (authState as { accessToken: string | null }).accessToken = "new-session";
    await flushPromises();
    expect(view!.find('[role="dialog"]').exists()).toBe(false);
    expect(mocks.preview).toHaveBeenLastCalledWith(null);

    let complete: (text: string) => void = () => {};
    const read = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          complete = resolve;
        }),
    );
    await chooseFile("导入主题文件", importFile("waiting", read).file);
    (authState as { accessToken: string | null }).accessToken =
      "another-session";
    await flushPromises();
    complete(serializeTheme(createCustomTheme()));
    await flushPromises();
    expect((await repository.getSettings()).customThemes).toEqual([]);
    expect(view!.get(".custom-theme-section").attributes("aria-busy")).toBe(
      "false",
    );
  });
});
