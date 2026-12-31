import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SharedThemeGallery from "../src/components/SharedThemeGallery.vue";
import { publishedThemes } from "../src/core/catalog";
import { createCustomTheme, type CustomTheme } from "../src/core/themes";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  save: vi.fn(),
  settings: { customThemes: [] as CustomTheme[], activeCustomThemeId: "" },
}));
vi.mock("../src/core/catalog", async (original) => ({
  ...(await original<typeof import("../src/core/catalog")>()),
  refreshPublishedCatalog: mocks.refresh,
}));
vi.mock("../src/core/auth/session", async (original) => {
  const actual = await original<typeof import("../src/core/auth/session")>();
  const { reactive } = await import("vue");
  return {
    ...actual,
    authState: reactive({ status: "anonymous", user: null, accessToken: null }),
  };
});
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => ({
    settings: mocks.settings,
    setSettings: mocks.save,
  }),
}));
let view: VueWrapper | undefined;
const theme = {
  ...createCustomTheme(),
  id: "theme-public-test",
  name: "公共海风",
};
async function open() {
  view = mount(SharedThemeGallery);
  (view.get("details").element as HTMLDetailsElement).open = true;
  await view.get("details").trigger("toggle");
  await flushPromises();
  return view;
}
beforeEach(() => {
  vi.clearAllMocks();
  publishedThemes.value = [theme];
  mocks.settings = reactive({ customThemes: [], activeCustomThemeId: "" });
  mocks.refresh.mockResolvedValue(undefined);
  mocks.save.mockResolvedValue(undefined);
});
afterEach(() => {
  view?.unmount();
  publishedThemes.value = [];
});
describe("公共主题本地副本", () => {
  it("首次展开才读取，再次展开复用目录，刷新时才请求", async () => {
    view = mount(SharedThemeGallery);
    expect(mocks.refresh).not.toHaveBeenCalled();
    (view.get("details").element as HTMLDetailsElement).open = true;
    await view.get("details").trigger("toggle");
    await flushPromises();
    await view.get("details").trigger("toggle");
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    await view.get(".shared-theme-toolbar button").trigger("click");
    await flushPromises();
    expect(mocks.refresh).toHaveBeenCalledTimes(2);
  });
  it("保存应用独立副本，保留原有本机主题", async () => {
    const personal = createCustomTheme();
    mocks.settings.customThemes = [personal];
    await open();
    await view!.get(".shared-theme-info button").trigger("click");
    await flushPromises();
    expect(mocks.save).toHaveBeenCalledWith({
      customThemes: [personal, { ...theme, id: `shared-${theme.id}` }],
      activeCustomThemeId: `shared-${theme.id}`,
    });
    expect(publishedThemes.value[0]!.id).toBe(theme.id);
  });
  it("超过容量时保留原设置", async () => {
    await open();
    mocks.settings.customThemes = Array.from({ length: 20 }, () =>
      createCustomTheme(),
    );
    await view!.get(".shared-theme-info button").trigger("click");
    await flushPromises();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(view!.text()).toContain("最多保存 20");
  });
});
