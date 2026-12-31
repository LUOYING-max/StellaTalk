import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { useWorkspaceStore } from "../src/stores/workspace";
import * as avatars from "../src/core/media/avatar";
import DataView from "../src/views/settings/DataView.vue";

const picture =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
let wrapper: VueWrapper | undefined;

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  setActivePinia(createPinia());
  await useWorkspaceStore().init();
});

afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  await db.delete();
});

async function opened(path = "/settings/data", preview = true) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/settings/data",
      "/settings/about",
      "/settings/connections",
      "/settings/personas",
      "/settings/agent-tools",
      "/settings/computer",
      "/tasks",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  await router.push(path);
  wrapper = mount(DataView, {
    attachTo: document.body,
    global: {
      plugins: [router],
      provide: { "stellatalk:swipe-preview": preview },
      stubs: { Teleport: true, BackgroundExecutionSettings: true },
    },
  });
  await flushPromises();
  return { view: wrapper, store: useWorkspaceStore(), router };
}

async function chooseAvatar(view: VueWrapper) {
  const input = view.get<HTMLInputElement>('[aria-label="我的头像文件"]');
  Object.defineProperty(input.element, "files", {
    configurable: true,
    value: [new File(["avatar"], "avatar.png", { type: "image/png" })],
  });
  await input.trigger("change");
}

describe("简洁设置首页", () => {
  it("聊天设置默认自然回复速度，可选择慢速并保留到偏好", async () => {
    const { view, store } = await opened("/settings/data?section=chat", false);
    expect(view.get<HTMLSelectElement>("#reply-speed").element.value).toBe(
      "natural",
    );
    await view.get("#reply-speed").setValue("slow");
    await flushPromises();
    await vi.waitFor(() => expect(store.settings.replySpeed).toBe("slow"));
    expect((await repository.getSettings()).replySpeed).toBe("slow");
    expect(view.text()).toContain("聊天时仍可继续发送");
  });
  it("关于樱绊卡片跳转独立信息页", async () => {
    const { view, router } = await opened();
    await view.get(".about-entry").trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/settings/about");
  });
  it("只在进入备份页时读取消息数量，诊断页不再扫描或展示用量", async () => {
    const count = vi.spyOn(db.messages, "count").mockResolvedValue(42);
    const filter = vi.spyOn(db.messages, "filter");
    const { view, router } = await opened("/settings/data", false);
    expect(count).not.toHaveBeenCalled();
    await router.push("/settings/data?section=diagnostics");
    await flushPromises();
    expect(count).not.toHaveBeenCalled();
    expect(filter).not.toHaveBeenCalled();
    expect(view.text()).not.toMatch(/输入 Token|输出 Token|平均秒数|本地估算/);
    expect(view.text()).toContain("版本与更新");
    expect(view.text()).toContain("重新查看新手引导");

    await router.push("/settings/data?section=backup");
    await flushPromises();
    expect(count).toHaveBeenCalledOnce();
    expect(filter).not.toHaveBeenCalled();
    expect(view.get(".local-data-block").text()).toContain("42");
    expect(view.find('[aria-label="导出脱敏备份"]').exists()).toBe(true);
    expect(view.find('[aria-label="从备份恢复"]').exists()).toBe(true);
    expect(view.find(".account-sync-block").exists()).toBe(false);
    expect(view.text()).not.toContain("账号同步");
  });

  it.each(["toString", "constructor", "__proto__"])(
    "无效子页 %s 回到设置入口，不渲染空子页",
    async (section) => {
      const { view } = await opened(`/settings/data?section=${section}`);
      expect(view.find(".settings-profile").exists()).toBe(true);
      expect(view.find(".settings-subpage-heading").exists()).toBe(false);
    },
  );

  it("外观页展示当前主题与聊天预览，并保留有标题的自定义主题入口", async () => {
    const { view } = await opened("/settings/data?section=appearance");
    expect(view.get('[aria-label="当前外观预览"]').text()).toContain("浅色");
    expect(view.findAll(".appearance-message")).toHaveLength(3);
    expect(view.get(".custom-theme-heading strong").text()).toBe("我的主题");
    await view.get('input[aria-label="樱花"]').setValue();
    await flushPromises();
    await vi.waitFor(() =>
      expect(view.get('[aria-label="当前外观预览"]').text()).toContain("樱花"),
    );
  });

  it("联系官方卡片默认可见并替换微信联系入口", async () => {
    const { view } = await opened();
    const feedback = view.get('button[aria-label="联系官方"]');
    expect(feedback.text()).toContain("联系官方");
    expect(feedback.text()).not.toContain("反馈与回复");
    expect(feedback.findAll("button")).toHaveLength(0);
    expect(feedback.element.closest("details")).toBeNull();
    expect(view.text()).not.toContain("管理员微信");
    expect(view.find('[aria-label="联系管理员"]').exists()).toBe(false);
  });

  it("使用与诊断保留重新查看新手引导入口，不改动设置", async () => {
    const { view, store } = await opened();
    const original = { ...store.settings };
    const reopen = vi.fn();
    window.addEventListener("stellatalk:onboarding", reopen);
    try {
      await view.get(".usage-disclosure > summary").trigger("click");
      await flushPromises();
      await view
        .findAll("button")
        .find((button) => button.text() === "重新查看新手引导")!
        .trigger("click");
      expect(reopen).toHaveBeenCalledOnce();
      expect(store.settings).toEqual(original);
    } finally {
      window.removeEventListener("stellatalk:onboarding", reopen);
    }
  });

  it("设置首页只保留入口行，点击后进入独立子页而不是在卡片下展开", async () => {
    const { view } = await opened();
    expect(view.find('[role="dialog"]').exists()).toBe(false);
    expect(view.find("#user-name").exists()).toBe(false);
    expect(view.findAll('input[name="app-theme"]')).toHaveLength(0);
    expect(view.find("#save-history").exists()).toBe(false);
    for (const selector of [
      ".appearance-panel",
      ".chat-panel",
      ".logout-panel",
      ".data-disclosure",
      ".usage-disclosure",
      ".privacy-disclosure",
    ])
      expect((view.get(selector).element as HTMLDetailsElement).open).toBe(
        false,
      );
    expect(view.get(".appearance-panel > summary").text()).toContain(
      "浅色 · 紧凑",
    );
    expect(view.get(".chat-panel > summary").text()).toContain(
      "历史已开启 · Enter 发送",
    );
    for (const path of [
      "/announcements",
      "/settings/connections",
      "/settings/personas",
      "/settings/agent-tools",
      "/tasks",
    ])
      expect(view.find(`a[href="${path}"]`).exists()).toBe(false);
    expect(view.find(".settings-announcements").exists()).toBe(false);
    expect(view.find(".settings-shortcuts").exists()).toBe(false);
    expect(view.find("#workspace-title").exists()).toBe(false);
    expect(view.find('a[href="/settings/computer"]').exists()).toBe(false);
    expect(
      view.get('[aria-label="编辑个人资料"] .user-avatar').attributes("style"),
    ).toContain("width: 44px");

    await view.get(".appearance-panel > summary").trigger("click");
    await flushPromises();
    expect(view.findAll('input[name="app-theme"]')).toHaveLength(5);
    expect(view.findAll('input[name="layout-size"]')).toHaveLength(3);
    expect(view.findAll("details:not(.shared-theme-gallery)")).toHaveLength(0);
    const publicThemes = view.get<HTMLDetailsElement>(".shared-theme-gallery");
    expect(publicThemes.element.open).toBe(false);
    expect(publicThemes.get("summary").text()).toContain("公共主题");
    await view.get('[aria-label="返回设置"]').trigger("click");
    await flushPromises();
    await view.get(".chat-panel > summary").trigger("click");
    await flushPromises();
    expect(view.find("#save-history").exists()).toBe(true);
    expect(view.find("#enter-send").exists()).toBe(true);
  });

  it("昵称、签名和头像作为草稿，保存一次后同步卡片与本地设置", async () => {
    const { view, store } = await opened();
    const original = { ...store.settings };
    const save = vi.spyOn(store, "setSettings");
    vi.spyOn(avatars, "prepareAvatar").mockResolvedValue(picture);
    await view.get('[aria-label="编辑个人资料"]').trigger("click");
    await view.get("#user-name").setValue("  星辰  ");
    await view.get("#user-signature").setValue("  今天也有好事  ");
    await chooseAvatar(view);
    await flushPromises();
    expect(view.get('[aria-label="上传我的头像"] img').attributes("src")).toBe(
      picture,
    );
    expect(store.settings).toEqual(original);
    expect((await repository.getSettings()).userAvatar).toBe(
      original.userAvatar,
    );
    await view.get("#profile-edit-form").trigger("submit");
    await flushPromises();
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith({
      userName: "星辰",
      userSignature: "今天也有好事",
      userAvatar: picture,
    });
    await vi.waitFor(() =>
      expect(view.find('[role="dialog"]').exists()).toBe(false),
    );
    expect(view.get(".settings-profile-copy").text()).toContain("星辰");
    expect(await repository.getSettings()).toMatchObject({
      userName: "星辰",
      userSignature: "今天也有好事",
      userAvatar: picture,
    });
  });

  it("取消和 Escape 均丢弃草稿，再次打开恢复已保存资料", async () => {
    const { view, store } = await opened();
    const original = { ...store.settings };
    await view.get('[aria-label="编辑个人资料"]').trigger("click");
    await view.get("#user-name").setValue("未保存昵称");
    await view.get("#user-signature").setValue("未保存签名");
    await view.get(".dialog-footer button").trigger("click");
    expect(view.find('[role="dialog"]').exists()).toBe(false);
    expect(store.settings).toEqual(original);
    await view.get('[aria-label="编辑个人资料"]').trigger("click");
    expect(view.get<HTMLInputElement>("#user-name").element.value).toBe(
      original.userName,
    );
    expect(view.get<HTMLTextAreaElement>("#user-signature").element.value).toBe(
      original.userSignature,
    );
    await view.get("#user-name").setValue("Escape丢弃");
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await flushPromises();
    expect(view.find('[role="dialog"]').exists()).toBe(false);
    expect(await repository.getSettings()).toEqual(original);
  });

  it("移除头像只修改草稿，取消保留头像，保存后才移除", async () => {
    await useWorkspaceStore().setSettings({ userAvatar: picture });
    const { view, store } = await opened();
    await view.get('[aria-label="编辑个人资料"]').trigger("click");
    await view.get('[aria-label="移除我的头像"]').trigger("click");
    expect(store.settings.userAvatar).toBe(picture);
    expect(view.find('[aria-label="上传我的头像"] img').exists()).toBe(false);
    await view.get(".dialog-footer button").trigger("click");
    await view.get('[aria-label="编辑个人资料"]').trigger("click");
    expect(view.get('[aria-label="上传我的头像"] img').attributes("src")).toBe(
      picture,
    );
    await view.get('[aria-label="移除我的头像"]').trigger("click");
    await view.get("#profile-edit-form").trigger("submit");
    await flushPromises();
    expect((await repository.getSettings()).userAvatar).toBe("");
    expect(view.find(".settings-profile img").exists()).toBe(false);
  });

  it("保存失败保留弹窗和草稿，原资料不受影响", async () => {
    const { view, store } = await opened();
    const original = { ...store.settings };
    const notify = vi.spyOn(store, "notify");
    vi.spyOn(repository, "setSettings").mockRejectedValueOnce(
      new Error("本地存储空间不足"),
    );
    await view.get('[aria-label="编辑个人资料"]').trigger("click");
    await view.get("#user-name").setValue("待重试昵称");
    await view.get("#user-signature").setValue("待重试签名");
    await view.get("#profile-edit-form").trigger("submit");
    await flushPromises();
    expect(view.find('[role="dialog"]').exists()).toBe(true);
    expect(view.get<HTMLInputElement>("#user-name").element.value).toBe(
      "待重试昵称",
    );
    expect(view.get<HTMLTextAreaElement>("#user-signature").element.value).toBe(
      "待重试签名",
    );
    expect(notify).toHaveBeenCalledWith("本地存储空间不足", "error");
    expect(store.settings).toEqual(original);
    expect(await repository.getSettings()).toEqual(original);
  });

  it("保存中和头像准备中不能关闭或重复保存", async () => {
    const { view, store } = await opened();
    let avatarReady!: (avatar: string) => void;
    vi.spyOn(avatars, "prepareAvatar").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          avatarReady = resolve;
        }),
    );
    await view.get('[aria-label="编辑个人资料"]').trigger("click");
    await chooseAvatar(view);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flushPromises();
    expect(view.find('[role="dialog"]').exists()).toBe(true);
    expect(
      view.get(".dialog-footer button").attributes("disabled"),
    ).toBeDefined();
    avatarReady(picture);
    await flushPromises();
    let saveReady!: () => void;
    const save = vi.spyOn(store, "setSettings").mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          saveReady = resolve;
        }),
    );
    await view.get("#profile-edit-form").trigger("submit");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await view.get("#profile-edit-form").trigger("submit");
    expect(save).toHaveBeenCalledOnce();
    expect(view.find('[role="dialog"]').exists()).toBe(true);
    saveReady();
    await flushPromises();
    expect(view.find('[role="dialog"]').exists()).toBe(false);
  });
});
