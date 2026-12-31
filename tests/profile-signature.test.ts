import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { migrateLegacy } from "../src/data/repositories/migration";
import { parseBackup } from "../src/data/repositories/validation";
import { useWorkspaceStore } from "../src/stores/workspace";
import DataView from "../src/views/settings/DataView.vue";
import { DEFAULT_USER_SIGNATURE } from "../src/data/models";

let wrapper: VueWrapper | undefined;

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

describe("本地个人签名", () => {
  it("保存后刷新、备份恢复均保留，允许清空并拒绝超长签名", async () => {
    expect((await repository.getSettings()).userSignature).toBe(
      DEFAULT_USER_SIGNATURE,
    );
    await repository.setSettings({ userSignature: "把普通的日子过得有趣。" });
    await repository.initialize();
    expect((await repository.getSettings()).userSignature).toBe(
      "把普通的日子过得有趣。",
    );
    const backup = await repository.exportData();
    await repository.setSettings({ userSignature: "" });
    expect((await repository.getSettings()).userSignature).toBe("");
    await repository.importData(backup);
    expect((await repository.getSettings()).userSignature).toBe(
      "把普通的日子过得有趣。",
    );
    await expect(
      repository.setSettings({ userSignature: "长".repeat(501) }),
    ).rejects.toThrow("settings.userSignature");
    expect((await repository.getSettings()).userSignature).toBe(
      "把普通的日子过得有趣。",
    );
  });

  it("500 字签名在存储、备份和旧数据迁移中完整保留，不截断为旧上限", async () => {
    const signature = "签".repeat(500);
    await repository.setSettings({ userSignature: signature });
    await useWorkspaceStore().refresh();
    expect(useWorkspaceStore().settings.userSignature).toBe(signature);
    const backup = await repository.exportData();
    expect(parseBackup(backup).settings.userSignature).toBe(signature);
    expect(migrateLegacy(JSON.stringify({ settings: { userSignature: signature } })).settings.userSignature).toBe(signature);
    await repository.setSettings({ userSignature: "" });
    await repository.importData(backup);
    expect((await repository.getSettings()).userSignature).toBe(signature);
  });

  it("旧设置与备份缺少签名时补默认签名，迁移保留有效签名", async () => {
    const backup = JSON.parse(await repository.exportData());
    delete backup.data.settings.userSignature;
    await db.settings.put({ key: "preferences", value: backup.data.settings });
    expect((await repository.getSettings()).userSignature).toBe(
      DEFAULT_USER_SIGNATURE,
    );
    expect(parseBackup(JSON.stringify(backup)).settings.userSignature).toBe(
      DEFAULT_USER_SIGNATURE,
    );
    expect(
      migrateLegacy(
        JSON.stringify({ settings: { userSignature: "今天也会有好事发生" } }),
      ).settings.userSignature,
    ).toBe("今天也会有好事发生");
  });

  it("旧空签名只迁移一次，用户之后清空或自定义不会被覆盖", async () => {
    await db.settings.delete("migration:default-signature:v1");
    await repository.setSettings({ userSignature: "" });
    await repository.initialize();
    expect((await repository.getSettings()).userSignature).toBe(
      DEFAULT_USER_SIGNATURE,
    );
    await repository.setSettings({ userSignature: "" });
    await repository.initialize();
    expect((await repository.getSettings()).userSignature).toBe("");
    await db.settings.delete("migration:default-signature:v1");
    await repository.setSettings({ userSignature: "我的自定义签名" });
    await repository.initialize();
    expect((await repository.getSettings()).userSignature).toBe(
      "我的自定义签名",
    );
  });

  it("资料弹窗保存签名，可清空且保留昵称", async () => {
    await useWorkspaceStore().setSettings({ userName: "小樱" });
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        "/settings/data",
        "/settings/connections",
        "/settings/personas",
        "/settings/computer",
        "/tasks",
      ].map((path) => ({ path, component: { template: "<div />" } })),
    });
    await router.push("/settings/data");
    wrapper = mount(DataView, {
      global: { plugins: [router], stubs: { Teleport: true } },
    });
    await flushPromises();
    await wrapper.get('[aria-label="编辑个人资料"]').trigger("click");
    await wrapper.get("#user-signature").setValue("  记录生活的闪光  ");
    await wrapper.get("#profile-edit-form").trigger("submit");
    await flushPromises();
    expect((await repository.getSettings()).userSignature).toBe(
      "记录生活的闪光",
    );
    expect(useWorkspaceStore().settings.userSignature).toBe("记录生活的闪光");
    await wrapper.get('[aria-label="编辑个人资料"]').trigger("click");
    await wrapper.get("#user-signature").setValue("");
    await wrapper.get("#profile-edit-form").trigger("submit");
    await flushPromises();
    expect((await repository.getSettings()).userSignature).toBe("");
    expect((await repository.getSettings()).userName).toBe("小樱");
  });
});
