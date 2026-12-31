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
import * as database from "../src/data/db";
import type { Conversation } from "../src/data/models";
import { repository } from "../src/data/repositories";
import {
  parseBackup,
  validateRecord,
} from "../src/data/repositories/validation";
import { useWorkspaceStore } from "../src/stores/workspace";
import ConversationInfoView from "../src/views/chat/ConversationInfoView.vue";
import { CONVERSATION_PETS } from "../src/core/pet/catalog";
import * as sharedPets from "../src/core/pet/shared-catalog";
import ConversationPetPicker from "../src/components/ConversationPetPicker.vue";
import { seedTestPersonas } from "./fixtures/personas";

vi.mock("element-plus", () => ({ ElMessageBox: { confirm: vi.fn() } }));

const conversation = (id = "pet-chat"): Conversation => ({
  id,
  kind: "private",
  title: "宠物试用",
  personaId: id === "other-chat" ? "persona-researcher" : "persona-stella",
  summary: "保留原来的总结",
  unread: true,
  pinnedAt: 50,
  createdAt: 100,
  lastMessageAt: 200,
});
let wrapper: VueWrapper | undefined;

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(sharedPets, "loadSharedPetCatalog").mockResolvedValue([]);
  localStorage.clear();
  sessionStorage.clear();
  setActivePinia(createPinia());
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
  await repository.createConversation(conversation());
  await repository.createConversation(conversation("other-chat"));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
afterAll(async () => db.delete());

async function mountInfo(preview = false) {
  const store = useWorkspaceStore();
  await store.refresh();
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats/:id/info", component: ConversationInfoView },
      { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
    ],
  });
  await router.push("/chats/pet-chat/info");
  await router.isReady();
  wrapper = mount(
    { template: "<RouterView />" },
    {
      attachTo: document.body,
      global: {
        plugins: [router],
        stubs: { teleport: true },
        provide: { "stellatalk:swipe-preview": preview },
      },
    },
  );
  await flushPromises();
  return { store, router, view: wrapper };
}

describe("会话宠物设置持久化", () => {
  it("旧会话不自动开启，缺少新字段的数据继续有效", async () => {
    expect(await db.conversations.get("pet-chat")).not.toHaveProperty(
      "chatPetEnabled",
    );
    expect(validateRecord("conversations", conversation())).not.toHaveProperty(
      "chatPetEnabled",
    );
    const backup = await repository.exportData();
    expect(
      parseBackup(backup).conversations.every((chat) => !chat.chatPetEnabled),
    ).toBe(true);
    await repository.importData(backup);
    expect(await db.conversations.get("pet-chat")).not.toHaveProperty(
      "chatPetEnabled",
    );
  });

  it("开关独立保存到当前会话，重新打开数据库后保留，不改变时间或其他内容", async () => {
    const before = (await db.conversations.get("pet-chat"))!;
    const other = await db.conversations.get("other-chat");
    await repository.setConversationPetEnabled("pet-chat", true);
    expect(await db.conversations.get("pet-chat")).toEqual({
      ...before,
      chatPetEnabled: true,
    });
    db.close();
    await db.open();
    expect((await db.conversations.get("pet-chat"))?.chatPetEnabled).toBe(true);
    await repository.setConversationPetEnabled("pet-chat", false);
    expect(await db.conversations.get("pet-chat")).toEqual({
      ...before,
      chatPetEnabled: false,
    });
    expect(await db.conversations.get("other-chat")).toEqual(other);
  });

  it("保存新消息和重新打开已有角色会话不会重置宠物开关", async () => {
    await repository.setConversationPetEnabled("pet-chat", true);
    await repository.saveMessage({
      id: "pet-message",
      conversationId: "pet-chat",
      senderType: "user",
      content: "你好",
      status: "sent",
      createdAt: 300,
    });
    const existing = await repository.createConversation({
      ...conversation("duplicate"),
      createdAt: 400,
      lastMessageAt: 400,
    });
    expect(existing.id).toBe("pet-chat");
    expect(existing.chatPetEnabled).toBe(true);
    expect((await db.conversations.get("pet-chat"))?.lastMessageAt).toBe(300);
  });

  it("备份和恢复同时保留启用与显式关闭状态", async () => {
    await repository.setConversationPetEnabled("pet-chat", true);
    await repository.setConversationPetEnabled("other-chat", false);
    const backup = await repository.exportData();
    const parsed = parseBackup(backup);
    expect(
      parsed.conversations.find((chat) => chat.id === "pet-chat"),
    ).toHaveProperty("chatPetEnabled", true);
    expect(
      parsed.conversations.find((chat) => chat.id === "other-chat"),
    ).toHaveProperty("chatPetEnabled", false);
    await repository.importData(backup);
    expect((await db.conversations.get("pet-chat"))?.chatPetEnabled).toBe(true);
    expect((await db.conversations.get("other-chat"))?.chatPetEnabled).toBe(
      false,
    );
  });

  it("拒绝非布尔状态与不存在的会话，不写入不合法数据", async () => {
    const before = await db.conversations.get("pet-chat");
    for (const value of ["true", 1, 0, null, undefined]) {
      await expect(
        repository.setConversationPetEnabled(
          "pet-chat",
          value as unknown as boolean,
        ),
      ).rejects.toThrow("状态无效");
      if (value !== undefined)
        expect(() =>
          validateRecord("conversations", {
            ...conversation(),
            chatPetEnabled: value,
          }),
        ).toThrow();
    }
    await expect(
      repository.setConversationPetEnabled("missing", true),
    ).rejects.toThrow("不存在");
    expect(await db.conversations.get("pet-chat")).toEqual(before);
    const backup = JSON.parse(await repository.exportData());
    backup.data.conversations[0].chatPetEnabled = "true";
    expect(() => parseBackup(JSON.stringify(backup))).toThrow("chatPetEnabled");
  });

  it("合并重复会话时保留主会话的显式关闭状态", async () => {
    await repository.setConversationPetEnabled("pet-chat", false);
    await db.conversations.add({
      ...conversation("duplicate"),
      chatPetEnabled: true,
      createdAt: 300,
      lastMessageAt: 400,
    });
    await repository.initialize();
    expect((await db.conversations.get("pet-chat"))?.chatPetEnabled).toBe(
      false,
    );
    expect(await db.conversations.get("duplicate")).toBeUndefined();
  });

  it("主会话缺少设置时采用最近重复会话的显式false而非旧的true", async () => {
    await db.conversations.bulkAdd([
      {
        ...conversation("older"),
        chatPetEnabled: true,
        createdAt: 300,
        lastMessageAt: 400,
      },
      {
        ...conversation("latest"),
        chatPetEnabled: false,
        createdAt: 500,
        lastMessageAt: 600,
      },
    ]);
    await repository.initialize();
    expect((await db.conversations.get("pet-chat"))?.chatPetEnabled).toBe(
      false,
    );
  });
});

describe("聊天信息中的宠物开关", () => {
  it("关闭后，保存前读取的迟到刷新不会重新展开角色或开启宠物", async () => {
    await repository.setConversationPetEnabled("pet-chat", true);
    const { store, view } = await mountInfo();
    let release!: () => void;
    let snapshotRead!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const snapshot = new Promise<void>((resolve) => {
      snapshotRead = resolve;
    });
    const original = repository.conversationPreviews;
    vi.spyOn(repository, "conversationPreviews").mockImplementationOnce(
      async (...args) => {
        const previews = await original(...args);
        snapshotRead();
        await gate;
        return previews;
      },
    );
    const refreshing = store.refresh();
    await snapshot;
    const toggle = view.get('[role="switch"]');
    await toggle.trigger("click");
    await vi.waitFor(() =>
      expect(toggle.attributes("aria-checked")).toBe("false"),
    );
    expect(view.find(".pet-current").exists()).toBe(false);
    release();
    await refreshing;
    await flushPromises();
    expect(toggle.attributes("aria-checked")).toBe("false");
    expect(view.find(".pet-current").exists()).toBe(false);
    expect((await db.conversations.get("pet-chat"))?.chatPetEnabled).toBe(
      false,
    );
    await store.refresh();
    expect(toggle.attributes("aria-checked")).toBe("false");
  });

  it("可从默认关闭启用并立即反映到会话，返回其他会话仍独立", async () => {
    const { store, router, view } = await mountInfo();
    const toggle = view.get('[role="switch"][aria-label="会话宠物"]');
    expect(toggle.attributes("aria-checked")).toBe("false");
    expect(toggle.text()).toContain("试用");
    await toggle.trigger("click");
    await vi.waitFor(() =>
      expect(toggle.attributes("aria-checked")).toBe("true"),
    );
    expect((await db.conversations.get("pet-chat"))?.chatPetEnabled).toBe(true);
    expect(
      store.conversations.find((chat) => chat.id === "pet-chat")
        ?.chatPetEnabled,
    ).toBe(true);
    await router.push("/chats/other-chat/info");
    await flushPromises();
    expect(view.get('[role="switch"]').attributes("aria-checked")).toBe(
      "false",
    );
    await router.push("/chats/pet-chat/info");
    await flushPromises();
    expect(view.get('[role="switch"]').attributes("aria-checked")).toBe("true");
  });

  it("保存期间禁用重复点击，完成后可主动关闭", async () => {
    const { view } = await mountInfo();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = repository.setConversationPetEnabled;
    const save = vi
      .spyOn(repository, "setConversationPetEnabled")
      .mockImplementation(async (id, enabled) => {
        await gate;
        await original(id, enabled);
      });
    const toggle = view.get('[role="switch"]');
    await toggle.trigger("click");
    expect(toggle.attributes("disabled")).toBeDefined();
    expect(toggle.attributes("aria-busy")).toBe("true");
    expect(toggle.attributes("aria-checked")).toBe("false");
    await toggle.trigger("click");
    expect(save).toHaveBeenCalledTimes(1);
    release();
    await vi.waitFor(() =>
      expect(toggle.attributes("aria-checked")).toBe("true"),
    );
    await toggle.trigger("click");
    await vi.waitFor(() =>
      expect(toggle.attributes("aria-checked")).toBe("false"),
    );
    expect((await db.conversations.get("pet-chat"))?.chatPetEnabled).toBe(
      false,
    );
  });

  it("保存失败保留原状态并提示重试，预览页不可修改", async () => {
    const { store, view } = await mountInfo();
    const notify = vi.spyOn(store, "notify");
    const save = vi
      .spyOn(repository, "setConversationPetEnabled")
      .mockRejectedValue(new Error("保存失败"));
    const toggle = view.get('[role="switch"]');
    await toggle.trigger("click");
    await flushPromises();
    expect(toggle.attributes("aria-checked")).toBe("false");
    expect(toggle.attributes("disabled")).toBeUndefined();
    expect(notify).toHaveBeenCalledWith("保存失败", "error");
    expect(
      (await db.conversations.get("pet-chat"))?.chatPetEnabled,
    ).toBeUndefined();
    wrapper?.unmount();
    const preview = await mountInfo(true);
    const previewToggle = preview.view.get('[role="switch"]');
    expect(previewToggle.attributes("disabled")).toBeDefined();
    await previewToggle.trigger("click");
    expect(save).toHaveBeenCalledTimes(1);
  });
});

describe("聊天信息中的宠物选择弹窗", () => {
  async function open(view: VueWrapper) {
    await vi.waitFor(() =>
      expect(
        view.get(".pet-current button").attributes("disabled"),
      ).toBeUndefined(),
    );
    await view.get(".pet-current button").trigger("click");
    await flushPromises();
    return view.getComponent(ConversationPetPicker);
  }
  it("设置页只展示当前预览，弹窗支持分类搜索，取消不改变保存内容", async () => {
    await repository.setConversationPetEnabled("pet-chat", true);
    const before = await db.conversations.get("pet-chat");
    const { view } = await mountInfo();
    expect(view.find(".pet-current").exists()).toBe(true);
    expect(view.find(".pet-options").exists()).toBe(false);
    await open(view);
    expect(view.findAll(".pet-option")).toHaveLength(CONVERSATION_PETS.length);
    expect(
      view.get('[aria-label="选择暮星"]').attributes("aria-pressed"),
    ).toBe("true");
    await view.get('input[type="search"]').setValue("霓音");
    expect(view.findAll(".pet-option")).toHaveLength(1);
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    expect(view.findComponent(ConversationPetPicker).exists()).toBe(false);
    expect(await db.conversations.get("pet-chat")).toEqual(before);
  });
  it("选定男性动作图集后保存并关闭，刷新和关闭再开启均保留当前会话选择", async () => {
    await repository.setConversationPetEnabled("pet-chat", true);
    const { store, router, view } = await mountInfo();
    await open(view);
    await view.get('[aria-label="选择谢观澜"]').trigger("click");
    await vi.waitFor(() =>
      expect(view.findComponent(ConversationPetPicker).exists()).toBe(false),
    );
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBe(
      "character-xieguanlan",
    );
    expect(view.get(".pet-current strong").text()).toBe("谢观澜");
    expect(view.get(".pet-current .pet-preview").classes()).toContain(
      "is-atlas",
    );
    await store.refresh();
    await view.get('[role="switch"]').trigger("click");
    await vi.waitFor(() =>
      expect(view.get('[role="switch"]').attributes("aria-checked")).toBe(
        "false",
      ),
    );
    await view.get('[role="switch"]').trigger("click");
    await vi.waitFor(() =>
      expect(view.get('[role="switch"]').attributes("aria-checked")).toBe(
        "true",
      ),
    );
    await open(view);
    expect(
      view.get('[aria-label="选择谢观澜"]').attributes("aria-pressed"),
    ).toBe("true");
    await router.push("/chats/other-chat/info");
    await flushPromises();
    expect(view.findComponent(ConversationPetPicker).exists()).toBe(false);
    expect(
      (await db.conversations.get("other-chat"))?.chatPetId,
    ).toBeUndefined();
  });
  it("保存失败保留原选择且可重试，目录失败仍可选择内置宠物", async () => {
    vi.mocked(sharedPets.loadSharedPetCatalog).mockRejectedValue(
      new Error("offline"),
    );
    await repository.setConversationPetEnabled("pet-chat", true);
    const { store, view } = await mountInfo();
    const notify = vi.spyOn(store, "notify");
    vi.spyOn(repository, "setConversationPet").mockRejectedValue(
      new Error("角色保存失败"),
    );
    await open(view);
    expect(view.text()).toContain("仍可选择内置或自定义宠物");
    await view.get('[aria-label="选择霓音"]').trigger("click");
    await flushPromises();
    expect(notify).toHaveBeenCalledWith("角色保存失败", "error");
    expect(
      view.get('[aria-label="选择暮星"]').attributes("aria-pressed"),
    ).toBe("true");
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBeUndefined();
  });
  it("保存时阻止重复选择和关闭，切路由后仅更新原会话", async () => {
    await repository.setConversationPetEnabled("pet-chat", true);
    await repository.setConversationPetEnabled("other-chat", true);
    const { store, router, view } = await mountInfo();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = repository.setConversationPet;
    const save = vi
      .spyOn(repository, "setConversationPet")
      .mockImplementation(async (id, petId) => {
        await gate;
        await original(id, petId);
      });
    await open(view);
    await view.get('[aria-label="选择紫晶"]').trigger("click");
    expect(view.get('[role="switch"]').attributes("disabled")).toBeDefined();
    expect(
      view.get('[aria-label="选择霓音"]').attributes("disabled"),
    ).toBeDefined();
    await view.get('[aria-label="关闭弹窗"]').trigger("click");
    expect(view.findComponent(ConversationPetPicker).exists()).toBe(true);
    await view.get('[aria-label="选择霓音"]').trigger("click");
    expect(save).toHaveBeenCalledTimes(1);
    await router.push("/chats/other-chat/info");
    await flushPromises();
    release();
    await vi.waitFor(() =>
      expect(
        store.conversations.find((chat) => chat.id === "pet-chat")?.chatPetId,
      ).toBe("character-crystal-cat"),
    );
    expect(view.findComponent(ConversationPetPicker).exists()).toBe(false);
    expect(
      (await db.conversations.get("other-chat"))?.chatPetId,
    ).toBeUndefined();
  });
  it("同一会话ID切换账号后关闭旧弹窗，不接收旧自定义选择", async () => {
    const account = vi
      .spyOn(database, "activeAccountId")
      .mockReturnValue("account-a");
    await repository.setConversationPetEnabled("pet-chat", true);
    const { store, view } = await mountInfo();
    const picker = await open(view);
    const save = vi.spyOn(repository, "setCustomConversationPet");
    account.mockReturnValue("account-b");
    picker.vm.$emit("custom", { name: "旧宠物", image: "invalid" });
    await flushPromises();
    expect(save).not.toHaveBeenCalled();
    await store.refresh();
    expect(view.findComponent(ConversationPetPicker).exists()).toBe(false);
  });
  it("滑动预览不能打开选择器或保存", async () => {
    await repository.setConversationPetEnabled("pet-chat", true);
    const { view } = await mountInfo(true);
    const save = vi.spyOn(repository, "setConversationPet");
    expect(
      view.get(".pet-current button").attributes("disabled"),
    ).toBeDefined();
    await view.get(".pet-current button").trigger("click");
    expect(view.findComponent(ConversationPetPicker).exists()).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });
});
