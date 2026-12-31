import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import {
  APP_LAYOUT_SIZES,
  isAppLayoutSize,
  type AppSettings,
} from "../src/data/models";
import { repository } from "../src/data/repositories";
import { migrateLegacy } from "../src/data/repositories/migration";
import {
  DEFAULT_SETTINGS,
  parseBackup,
} from "../src/data/repositories/validation";
import { useWorkspaceStore } from "../src/stores/workspace";
import DataView from "../src/views/settings/DataView.vue";

let wrapper: VueWrapper | undefined;

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  setActivePinia(createPinia());
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await db.delete();
});

async function openLayoutSettings() {
  const store = useWorkspaceStore();
  await store.init();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/settings/data",
      "/settings/connections",
      "/settings/computer",
      "/settings/personas",
      "/tasks",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  await router.push("/settings/data?section=appearance");
  wrapper = mount(DataView, {
    global: {
      plugins: [router],
      provide: { "stellatalk:swipe-preview": true },
      stubs: { BackgroundExecutionSettings: true },
    },
  });
  await flushPromises();
  return { store, view: wrapper };
}

describe("布局大小设置", () => {
  it("默认紧凑，支持紧凑、标准和宽松三档", async () => {
    expect(APP_LAYOUT_SIZES).toEqual(["compact", "standard", "comfortable"]);
    expect(DEFAULT_SETTINGS.layoutSize).toBe("compact");
    expect((await repository.getSettings()).layoutSize).toBe("compact");
    for (const size of APP_LAYOUT_SIZES)
      expect(isAppLayoutSize(size)).toBe(true);
    for (const value of ["small", "large", "Compact", "", 1, null, {}])
      expect(isAppLayoutSize(value)).toBe(false);
  });

  it.each(APP_LAYOUT_SIZES)(
    "%s 保存后重新初始化不变，导出恢复后保留",
    async (layoutSize) => {
      await repository.initialize();
      await repository.setSettings({ layoutSize, userName: "布局测试" });
      await repository.initialize();
      expect((await repository.getSettings()).layoutSize).toBe(layoutSize);

      const backup = await repository.exportData();
      expect(parseBackup(backup).settings.layoutSize).toBe(layoutSize);
      for (const version of [2, 3]) {
        const compatibleBackup = JSON.parse(backup);
        compatibleBackup.version = version;
        await repository.setSettings({
          layoutSize: layoutSize === "compact" ? "comfortable" : "compact",
        });
        await repository.importData(JSON.stringify(compatibleBackup));
        expect(await repository.getSettings()).toMatchObject({
          layoutSize,
          userName: "布局测试",
        });
      }
    },
  );

  it("已有数据库偏好缺少布局大小时采用紧凑且保留其他设置", async () => {
    const oldSettings: Partial<AppSettings> = {
      ...DEFAULT_SETTINGS,
      theme: "dark",
      userName: "旧用户",
      enterToSend: false,
    };
    delete oldSettings.layoutSize;
    await db.settings.put({ key: "preferences", value: oldSettings });
    await repository.initialize();
    expect(await repository.getSettings()).toMatchObject({
      layoutSize: "compact",
      theme: "dark",
      userName: "旧用户",
      enterToSend: false,
    });
  });

  it.each([2, 3])("v%s 旧备份缺少布局大小恢复为紧凑", async (version) => {
    await repository.initialize();
    const backup = JSON.parse(await repository.exportData());
    backup.version = version;
    delete backup.data.settings.layoutSize;
    backup.data.settings.theme = "sakura";
    backup.data.settings.userName = "旧备份用户";
    if (version === 2) {
      delete backup.data.media;
      delete backup.data.stickers;
    }
    expect(parseBackup(JSON.stringify(backup)).settings.layoutSize).toBe(
      "compact",
    );
    await repository.setSettings({ layoutSize: "comfortable" });
    await repository.importData(JSON.stringify(backup));
    expect(await repository.getSettings()).toMatchObject({
      layoutSize: "compact",
      theme: "sakura",
      userName: "旧备份用户",
    });
  });

  it("旧 localStorage 缺少布局大小时保留原有偏好并使用紧凑", async () => {
    const legacy = JSON.stringify({
      settings: { theme: "dark", enterToSend: false },
    });
    expect(migrateLegacy(legacy).settings).toMatchObject({
      layoutSize: "compact",
      theme: "dark",
      enterToSend: false,
    });
    localStorage.setItem("stellatalk:mvp:v1", legacy);
    await repository.initialize();
    expect(await repository.getSettings()).toMatchObject({
      layoutSize: "compact",
      theme: "dark",
      enterToSend: false,
    });
  });

  it.each(["standard", "comfortable"] as const)(
    "旧 localStorage 明确选择 %s 时保留该布局",
    async (layoutSize) => {
      const legacy = JSON.stringify({
        settings: { layoutSize, theme: "dark" },
      });
      expect(migrateLegacy(legacy).settings.layoutSize).toBe(layoutSize);
      localStorage.setItem("stellatalk:mvp:v1", legacy);
      await repository.initialize();
      expect((await repository.getSettings()).layoutSize).toBe(layoutSize);
    },
  );

  it("无效布局大小不能覆盖已保存设置或导入备份", async () => {
    await repository.initialize();
    await repository.setSettings({ layoutSize: "compact", userName: "保留我" });
    for (const layoutSize of ["huge", null, 2]) {
      await expect(
        repository.setSettings({
          layoutSize: layoutSize as AppSettings["layoutSize"],
        }),
      ).rejects.toThrow("settings.layoutSize");
      const backup = JSON.parse(await repository.exportData());
      backup.data.settings.layoutSize = layoutSize;
      backup.data.settings.userName = "不应覆盖";
      await expect(
        repository.importData(JSON.stringify(backup)),
      ).rejects.toThrow("settings.layoutSize");
      expect(await repository.getSettings()).toMatchObject({
        layoutSize: "compact",
        userName: "保留我",
      });
    }
  });

  it("保存过程中暂停选择，成功后显示并保留选中的布局", async () => {
    const { store, view } = await openLayoutSettings();
    let finish!: () => void;
    const save = vi.spyOn(repository, "setSettings").mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    await view
      .get('input[name="layout-size"][value="standard"]')
      .setValue(true);
    expect(view.get(".layout-picker").attributes("disabled")).toBeDefined();
    expect(store.settings.layoutSize).toBe("compact");
    await view
      .get('input[name="layout-size"][value="comfortable"]')
      .trigger("change");
    expect(save).toHaveBeenCalledTimes(1);
    finish();
    await flushPromises();
    expect(store.settings.layoutSize).toBe("standard");
    expect(view.get(".layout-picker").attributes("disabled")).toBeUndefined();
    expect(
      (view.get('input[value="standard"]').element as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("保存失败时恢复原布局选中状态并显示错误", async () => {
    const { store, view } = await openLayoutSettings();
    const notify = vi.spyOn(store, "notify");
    vi.spyOn(repository, "setSettings").mockRejectedValueOnce(
      new Error("存储空间不足"),
    );
    await view
      .get('input[name="layout-size"][value="comfortable"]')
      .setValue(true);
    await flushPromises();
    expect(store.settings.layoutSize).toBe("compact");
    expect(notify).toHaveBeenCalledWith("存储空间不足", "error");
    expect(
      (view.get('input[value="compact"]').element as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (view.get('input[value="comfortable"]').element as HTMLInputElement)
        .checked,
    ).toBe(false);
    expect(view.get(".layout-picker").attributes("disabled")).toBeUndefined();
  });
});
