import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { ElMessageBox, type MessageBoxData } from "element-plus";
import ChatListPanel from "../src/components/ChatListPanel.vue";
import ChatsView from "../src/views/chat/ChatsView.vue";
import UserAvatar from "../src/components/UserAvatar.vue";
import ChatBackgroundCropper from "../src/components/ChatBackgroundCropper.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import type { AiConnection, Persona } from "../src/data/models";

vi.mock("element-plus", () => ({ ElMessageBox: { confirm: vi.fn() } }));
const persona: Persona = {
  id: "assistant",
  name: "研究员",
  avatar: "研",
  description: "",
  systemPrompt: "提供可验证的资料",
  connectionId: "connection",
  model: "test-model",
  temperature: 0.7,
  maxOutputTokens: 1024,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
const connection: AiConnection = {
  id: "connection",
  providerType: "openai",
  displayName: "测试连接",
  baseUrl: "https://example.com/v1",
  apiKeyRef: "test-key",
  defaultModel: "test-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(() => {
  vi.restoreAllMocks();
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  store.personas = [{ ...persona }];
  store.conversations = [
    {
      id: "private",
      kind: "private",
      title: "日常交流",
      personaId: persona.id,
      createdAt: 1,
      lastMessageAt: 1,
    },
    {
      id: "task",
      kind: "private",
      title: "每日简报",
      personaId: persona.id,
      createdAt: 2,
      lastMessageAt: 2,
    },
    {
      id: "group",
      kind: "group",
      title: "项目组",
      spaceId: "team",
      createdAt: 3,
      lastMessageAt: 3,
    },
  ];
  store.spaces = [
    {
      id: "team",
      name: "项目组",
      description: "",
      icon: "",
      color: "",
      groupPrompt: "",
      turnPolicy: "round_robin",
      maxRounds: 1,
      maxCalls: 2,
      maxOutputTokens: 1000,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  store.members = [
    {
      spaceId: "team",
      personaId: persona.id,
      sortOrder: 0,
      isModerator: false,
    },
  ];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
function touch(target: Element, type: string, x: number, y: number) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: x,
    clientY: y,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: "touch" },
  });
  target.dispatchEvent(event);
}
function compatibilityClick(target: Element) {
  target.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
  );
}

async function mounted(
  view: typeof ChatListPanel | typeof ChatsView,
  path: string,
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/chats",
      "/chats/:id",
      "/settings/personas",
      "/settings/connections",
      "/settings/data",
      "/settings/computer",
      "/spaces",
      "/spaces/:id/edit",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  await router.push(path);
  await router.isReady();
  const wrapper = mount(view, {
    attachTo: document.body,
    global: {
      plugins: [router],
      stubs: {
        Teleport: true,
        AppDialog: {
          props: ["title"],
          template:
            '<section role="dialog"><h2>{{ title }}</h2><slot /></section>',
        },
      },
    },
  });
  await flushPromises();
  return { wrapper, router };
}

describe("共享聊天列表", () => {
  it("左右滑动都不展开删除，列表没有独立删除入口且不拦截切页手势", async () => {
    vi.useFakeTimers();
    const { wrapper } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    for (const end of [140, -100]) {
      touch(row.element, "pointerdown", 20, 20);
      const move = new MouseEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        clientX: end,
        clientY: 23,
      });
      Object.defineProperty(move, "pointerId", { value: 1 });
      row.element.dispatchEvent(move);
      await vi.advanceTimersByTimeAsync(600);
      touch(row.element, "pointerup", end, 23);
      await wrapper.vm.$nextTick();
      expect(move.defaultPrevented).toBe(false);
      expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    }
    await row.trigger("mouseenter");
    row
      .get(".recent-main")
      .element.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(wrapper.find(".delete-chat").exists()).toBe(false);
    expect(wrapper.find(".chat-gesture-actions").exists()).toBe(false);
    expect(wrapper.find('[aria-label="删除对话"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("长按弹出三个操作，抬手的兼容点击不会误开会话", async () => {
    vi.useFakeTimers();
    const { wrapper, router } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    const link = row.get(".recent-main");
    touch(link.element, "pointerdown", 20, 20);
    await vi.advanceTimersByTimeAsync(449);
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(
      wrapper.findAll('[role="menuitem"]').map((item) => item.text()),
    ).toEqual(["置顶", "标为未读", "删除"]);
    touch(link.element, "pointerup", 20, 20);
    compatibilityClick(link.element);
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    await wrapper.get(".chat-context-backdrop").trigger("pointerdown");
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    touch(link.element, "pointerdown", 20, 20);
    touch(link.element, "pointerup", 20, 20);
    compatibilityClick(link.element);
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats/group");
    wrapper.unmount();
  });

  it("右键菜单取消确认不删除，确认后才删除", async () => {
    const remove = vi
      .spyOn(repository, "deleteConversation")
      .mockResolvedValue(undefined);
    vi.spyOn(useWorkspaceStore(), "refresh").mockResolvedValue(undefined);
    const { wrapper } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    await row.trigger("contextmenu", { clientX: 120, clientY: 80 });
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce("cancel");
    await wrapper.get(".menu-delete").trigger("click");
    await flushPromises();
    expect(remove).not.toHaveBeenCalled();
    vi.mocked(ElMessageBox.confirm).mockResolvedValueOnce(
      "confirm" as MessageBoxData,
    );
    await wrapper.get(".menu-delete").trigger("click");
    await flushPromises();
    expect(remove).toHaveBeenCalledWith("group");
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    wrapper.unmount();
  });
  it("长按松手落在新浮层上的兼容点击被消费，下一次背景触控仍能关闭", async () => {
    vi.useFakeTimers();
    const { wrapper, router } = await mounted(ChatListPanel, "/chats");
    const link = wrapper.get(".recent-main");
    touch(link.element, "pointerdown", 120, 180);
    touch(link.element, "pointermove", 129, 184);
    await vi.advanceTimersByTimeAsync(450);
    touch(link.element, "pointerup", 120, 180);
    const backdrop = wrapper.get(".chat-context-backdrop");
    compatibilityClick(backdrop.element);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    expect(router.currentRoute.value.path).toBe("/chats");
    touch(wrapper.get(".chat-context-backdrop").element, "pointerdown", 12, 12);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    wrapper.unmount();
  });
  it("聊天行和菜单阻止原生选字，搜索框仍可选择编辑", async () => {
    const unread = vi
      .spyOn(repository, "markConversationUnread")
      .mockResolvedValue(undefined);
    vi.spyOn(useWorkspaceStore(), "refresh").mockResolvedValue(undefined);
    const { wrapper, router } = await mounted(ChatListPanel, "/chats");
    const select = (target: Element) => {
      const event = new Event("selectstart", {
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const row = wrapper.get(".recent-row");
    expect(select(row.get("strong").element)).toBe(true);
    expect(select(row.get(".chat-row-details > span").element)).toBe(true);
    await row.trigger("contextmenu");
    const items = wrapper.findAll('[role="menuitem"]');
    for (const item of items) expect(select(item.element)).toBe(true);
    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
    await items[1]!.trigger("click");
    await flushPromises();
    expect(unread).toHaveBeenCalledExactlyOnceWith("group", true);
    expect(router.currentRoute.value.path).toBe("/chats");
    const search = wrapper.get<HTMLInputElement>('[aria-label="搜索对话"]');
    expect(select(search.element)).toBe(false);
    await search.setValue("项目组");
    search.element.setSelectionRange(0, 2);
    expect(search.element.selectionStart).toBe(0);
    expect(search.element.selectionEnd).toBe(2);
    expect(wrapper.findAll(".recent-row")).toHaveLength(1);
    wrapper.unmount();
  });
  it.each([false, true])(
    "长按弹出后原生菜单落在浮层上不会闪退（指针已取消：%s）",
    async (cancelled) => {
      vi.useFakeTimers();
      const unread = vi
        .spyOn(repository, "markConversationUnread")
        .mockResolvedValue(undefined);
      vi.spyOn(useWorkspaceStore(), "refresh").mockResolvedValue(undefined);
      const { wrapper, router } = await mounted(ChatListPanel, "/chats");
      const link = wrapper.get(".recent-main");
      touch(link.element, "pointerdown", 120, 180);
      await vi.advanceTimersByTimeAsync(450);
      if (cancelled) touch(link.element, "pointercancel", 120, 180);
      const backdrop = wrapper.get(".chat-context-backdrop");
      const nativeMenu = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 120,
        clientY: 180,
      });
      backdrop.element.dispatchEvent(nativeMenu);
      await wrapper.vm.$nextTick();
      expect(nativeMenu.defaultPrevented).toBe(true);
      expect(wrapper.find('[role="menu"]').exists()).toBe(true);
      if (!cancelled) touch(link.element, "pointerup", 120, 180);
      compatibilityClick(backdrop.element);
      await flushPromises();
      expect(wrapper.find('[role="menu"]').exists()).toBe(true);
      expect(router.currentRoute.value.path).toBe("/chats");
      await vi.advanceTimersByTimeAsync(1);
      const item = wrapper.findAll('[role="menuitem"]')[1]!;
      touch(item.element, "pointerdown", 120, 120);
      touch(item.element, "pointerup", 120, 120);
      compatibilityClick(item.element);
      await flushPromises();
      expect(unread).toHaveBeenCalledExactlyOnceWith("group", true);
      expect(wrapper.find('[role="menu"]').exists()).toBe(false);
      expect(router.currentRoute.value.path).toBe("/chats");
      wrapper.unmount();
    },
  );
  it("纵向移动、列表滚动、短按和取消指针都会取消长按", async () => {
    vi.useFakeTimers();
    const { wrapper } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    touch(row.element, "pointerdown", 20, 20);
    touch(row.element, "pointermove", 25, 95);
    await vi.advanceTimersByTimeAsync(600);
    touch(row.element, "pointerup", 25, 95);
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    for (const cancel of [
      () => wrapper.get(".recent-list").trigger("scroll"),
      () => touch(row.element, "pointermove", 32, 20),
      () => touch(row.element, "pointercancel", 20, 20),
      () => touch(row.element, "lostpointercapture", 20, 20),
      () => touch(row.element, "pointerup", 20, 20),
    ]) {
      touch(row.element, "pointerdown", 20, 20);
      await cancel();
      await vi.advanceTimersByTimeAsync(600);
      expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    }
    wrapper.unmount();
  });

  it("键盘菜单支持移动焦点，Escape、Android 返回及外部点击均关闭", async () => {
    const { wrapper } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    const link = row.get(".recent-main");
    await link.trigger("keydown", { key: "F10", shiftKey: true });
    await flushPromises();
    let items = wrapper.findAll('[role="menuitem"]');
    expect(items[0]!.element).toBe(document.activeElement);
    expect(wrapper.get('[role="menu"]').attributes("aria-orientation")).toBe(
      "horizontal",
    );
    await items[0]!.trigger("keydown", { key: "ArrowRight" });
    expect(items[1]!.element).toBe(document.activeElement);
    await items[1]!.trigger("keydown", { key: "ArrowLeft" });
    expect(items[0]!.element).toBe(document.activeElement);
    await items[0]!.trigger("keydown", { key: "End" });
    expect(items[2]!.element).toBe(document.activeElement);
    await items[2]!.trigger("keydown", { key: "Escape" });
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(document.activeElement).toBe(link.element);
    await link.trigger("keydown", { key: "ContextMenu" });
    await wrapper
      .get('[role="dialog"]')
      .trigger("keydown", { key: "Escape", code: "Escape" });
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    await row.trigger("contextmenu");
    await wrapper.get(".chat-context-backdrop").trigger("click");
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    await row.trigger("contextmenu");
    items = wrapper.findAll('[role="menuitem"]');
    await items[0]!.trigger("keydown", { key: "Tab" });
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("置顶会话排在前面，取消置顶恢复时间顺序并保留清晰标识", async () => {
    const store = useWorkspaceStore();
    const pin = vi
      .spyOn(repository, "setConversationPinned")
      .mockImplementation(async (id, pinned) => {
        store.conversations = store.conversations.map((chat) =>
          chat.id === id
            ? { ...chat, pinnedAt: pinned ? 100 : undefined }
            : chat,
        );
      });
    vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    const { wrapper } = await mounted(ChatListPanel, "/chats");
    const privateRow = () =>
      wrapper
        .findAll(".recent-row")
        .find((row) => row.text().includes("日常交流"))!;
    await privateRow().trigger("contextmenu");
    await wrapper.findAll('[role="menuitem"]')[0]!.trigger("click");
    await flushPromises();
    expect(pin).toHaveBeenCalledWith("private", true);
    expect(
      wrapper.findAll(".recent-row strong").map((node) => node.text()),
    ).toEqual(["日常交流", "项目组", "每日简报"]);
    expect(privateRow().find('[aria-label="已置顶"]').exists()).toBe(true);
    await privateRow().trigger("contextmenu");
    expect(wrapper.findAll('[role="menuitem"]')[0]!.text()).toBe("取消置顶");
    await wrapper.findAll('[role="menuitem"]')[0]!.trigger("click");
    await flushPromises();
    expect(pin).toHaveBeenLastCalledWith("private", false);
    expect(
      wrapper.findAll(".recent-row strong").map((node) => node.text()),
    ).toEqual(["项目组", "每日简报", "日常交流"]);
    expect(privateRow().find('[aria-label="已置顶"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("标为未读显示标记，点击会话后由消息页面确认已读", async () => {
    const store = useWorkspaceStore();
    const unread = vi
      .spyOn(repository, "markConversationUnread")
      .mockImplementation(async (id, value) => {
        store.conversations = store.conversations.map((chat) =>
          chat.id === id ? { ...chat, unread: value } : chat,
        );
      });
    vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    const { wrapper, router } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    await row.trigger("contextmenu");
    await wrapper.findAll('[role="menuitem"]')[1]!.trigger("click");
    await flushPromises();
    expect(unread).toHaveBeenCalledWith("group", true);
    expect(row.get('[aria-label="未读消息"]').text()).toBe("未读");
    expect(row.classes()).toContain("unread");
    await row.get(".recent-main").trigger("click");
    await flushPromises();
    expect(unread).toHaveBeenCalledExactlyOnceWith("group", true);
    expect(row.find('[aria-label="未读消息"]').exists()).toBe(true);
    expect(router.currentRoute.value.path).toBe("/chats/group");
    wrapper.unmount();
  });

  it("未读会话可直接标为已读，更新标记但不打开会话", async () => {
    const store = useWorkspaceStore();
    store.conversations[2]!.unread = true;
    const unread = vi
      .spyOn(repository, "markConversationUnread")
      .mockImplementation(async (id, value) => {
        store.conversations = store.conversations.map((chat) =>
          chat.id === id ? { ...chat, unread: value } : chat,
        );
      });
    vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    const { wrapper, router } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    await row.trigger("contextmenu");
    const read = wrapper.findAll('[role="menuitem"]')[1]!;
    expect(read.text()).toBe("标为已读");
    await read.trigger("click");
    await flushPromises();
    expect(unread).toHaveBeenCalledExactlyOnceWith("group", false);
    expect(row.find('[aria-label="未读消息"]').exists()).toBe(false);
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(router.currentRoute.value.path).toBe("/chats");
    await row.trigger("contextmenu");
    expect(wrapper.findAll('[role="menuitem"]')[1]!.text()).toBe("标为未读");
    wrapper.unmount();
  });

  it("浮层锚定行上方并限制在窄屏内，顶部空间不足时翻转且滚动关闭", async () => {
    vi.stubGlobal("innerWidth", 320);
    vi.stubGlobal("innerHeight", 640);
    const { wrapper } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    const link = row.get(".recent-main");
    const bounds = vi.spyOn(link.element, "getBoundingClientRect");
    bounds.mockReturnValue(new DOMRect(12, 250, 296, 72));
    await row.trigger("contextmenu", { clientX: 315, clientY: 280 });
    const menu = wrapper.get('[role="menu"]');
    expect(menu.attributes("style")).toContain("left: 48px");
    expect(menu.attributes("style")).toContain("top: 196px");
    expect(menu.classes()).not.toContain("menu-below");
    bounds.mockReturnValue(new DOMRect(12, 8, 296, 72));
    window.dispatchEvent(new Event("resize"));
    await flushPromises();
    expect(wrapper.get('[role="menu"]').attributes("style")).toContain(
      "top: 90px",
    );
    expect(wrapper.get('[role="menu"]').classes()).toContain("menu-below");
    await wrapper.get(".recent-list").trigger("scroll");
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("长按抬手不会清除未读，路由变化自动收起菜单", async () => {
    vi.useFakeTimers();
    const store = useWorkspaceStore();
    store.conversations[2]!.unread = true;
    const unread = vi
      .spyOn(repository, "markConversationUnread")
      .mockResolvedValue(undefined);
    const { wrapper, router } = await mounted(ChatListPanel, "/chats");
    const link = wrapper.get(".recent-main");
    touch(link.element, "pointerdown", 20, 20);
    await vi.advanceTimersByTimeAsync(550);
    touch(link.element, "pointerup", 20, 20);
    compatibilityClick(link.element);
    expect(unread).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/chats");
    await router.push("/spaces");
    await flushPromises();
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it("原生触摸菜单先于长按计时器也会消费抬手点击，取消后保留键盘进入", async () => {
    vi.useFakeTimers();
    const { wrapper, router } = await mounted(ChatListPanel, "/chats");
    const row = wrapper.get(".recent-row");
    const link = row.get(".recent-main");
    touch(link.element, "pointerdown", 20, 20);
    await vi.advanceTimersByTimeAsync(400);
    await row.trigger("contextmenu");
    touch(link.element, "pointerup", 20, 20);
    compatibilityClick(link.element);
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats");
    await vi.advanceTimersByTimeAsync(600);
    expect(wrapper.findAll('[role="menu"]')).toHaveLength(1);
    await wrapper.get('[role="dialog"]').trigger("keydown", { key: "Escape" });
    await link.trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats/group");
    wrapper.unmount();
  });
  it("新建私聊和群聊弹窗没有背景入口，创建只传对象 ID", async () => {
    const store = useWorkspaceStore();
    store.connections = [{ ...connection }];
    vi.spyOn(credentials, "has").mockReturnValue(true);
    const privateCreate = vi
      .spyOn(store, "createChat")
      .mockResolvedValue(store.conversations[0]!);
    const groupCreate = vi
      .spyOn(store, "createGroupChat")
      .mockResolvedValue(store.conversations[2]!);
    const { wrapper, router } = await mounted(ChatsView, "/chats?new=1");
    expect(wrapper.find(".new-chat-background").exists()).toBe(false);
    expect(wrapper.findComponent(ChatBackgroundCropper).exists()).toBe(false);
    expect(wrapper.get('[role="dialog"]').text()).not.toContain("背景");
    await wrapper
      .get('[role="dialog"] [aria-label="与研究员聊天"]')
      .trigger("click");
    await flushPromises();
    expect(privateCreate).toHaveBeenCalledExactlyOnceWith("assistant");
    await router.push("/chats?new=1");
    await flushPromises();
    await wrapper.findAll(".picker-tabs button")[1]!.trigger("click");
    expect(wrapper.get('[role="dialog"]').text()).not.toContain("背景");
    expect(wrapper.findComponent(ChatBackgroundCropper).exists()).toBe(false);
    await wrapper.get('[aria-label="进入项目组"]').trigger("click");
    await flushPromises();
    expect(groupCreate).toHaveBeenCalledExactlyOnceWith("team");
    wrapper.unmount();
  });
  it("按时间显示真实会话，私聊包含个人任务并可按联系人搜索", async () => {
    const { wrapper } = await mounted(ChatListPanel, "/chats/task");
    expect(
      wrapper.findAll(".recent-row strong").map((node) => node.text()),
    ).toEqual(["项目组", "每日简报", "日常交流"]);
    expect(wrapper.get('[aria-current="page"]').attributes("href")).toBe(
      "/chats/task",
    );
    expect(wrapper.findAllComponents(UserAvatar)).toHaveLength(3);
    expect(wrapper.findAllComponents(UserAvatar)[1]!.props("avatar")).toBe(
      "研",
    );
    await wrapper
      .findAll(".chat-filters button")
      .find((button) => button.text() === "私聊")!
      .trigger("click");
    expect(wrapper.findAll(".recent-row")).toHaveLength(2);
    await wrapper.get('[aria-label="搜索对话"]').setValue("研究员");
    expect(wrapper.findAll(".recent-row")).toHaveLength(2);
    await wrapper
      .findAll(".chat-filters button")
      .find((button) => button.text() === "群聊")!
      .trigger("click");
    expect(wrapper.text()).toContain("没有匹配的聊天");
    await wrapper.get('[aria-label="搜索对话"]').setValue("");
    expect(wrapper.findAll(".recent-row")).toHaveLength(1);
    await wrapper.get('[aria-label="新建聊天"]').trigger("click");
    expect(wrapper.emitted("new-chat")).toEqual([[]]);
    wrapper.unmount();
  });

  it("删除当前会话后刷新并回到列表", async () => {
    const store = useWorkspaceStore();
    vi.mocked(ElMessageBox.confirm).mockResolvedValue(
      "confirm" as MessageBoxData,
    );
    const remove = vi
      .spyOn(repository, "deleteConversation")
      .mockResolvedValue(undefined);
    vi.spyOn(store, "refresh").mockImplementation(async () => {
      store.conversations = store.conversations.filter(
        (chat) => chat.id !== "task",
      );
    });
    const { wrapper, router } = await mounted(ChatListPanel, "/chats/task");
    await wrapper.get(".recent-row.selected").trigger("contextmenu");
    await wrapper.get(".menu-delete").trigger("click");
    await flushPromises();
    expect(remove).toHaveBeenCalledWith("task");
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(wrapper.text()).not.toContain("每日简报");
    wrapper.unmount();
  });

  it("新建入口消费路由参数且未输入Key时不会创建空会话", async () => {
    const store = useWorkspaceStore();
    store.connections = [{ ...connection }];
    vi.spyOn(credentials, "has").mockReturnValue(false);
    const create = vi.spyOn(store, "createChat");
    const { wrapper, router } = await mounted(ChatsView, "/chats?new=1");
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    expect(router.currentRoute.value.query.new).toBeUndefined();
    await wrapper
      .get('[role="dialog"] [aria-label="与研究员聊天"]')
      .trigger("click");
    await flushPromises();
    expect(create).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/settings/connections");
    expect(store.toast.message).toContain("输入 API Key");
    wrapper.unmount();
  });

  it("联系人页可直接进入群聊，空成员群聊会带返回参数进入编辑", async () => {
    const store = useWorkspaceStore();
    store.connections = [{ ...connection }];
    vi.spyOn(credentials, "has").mockReturnValue(true);
    const create = vi
      .spyOn(store, "createGroupChat")
      .mockResolvedValue(store.conversations[2]!);
    const { wrapper, router } = await mounted(
      ChatsView,
      "/chats?panel=contacts",
    );
    await wrapper.get('[aria-label="进入项目组"]').trigger("click");
    await flushPromises();
    expect(create).toHaveBeenCalledExactlyOnceWith("team");
    expect(router.currentRoute.value.path).toBe("/chats/group");
    await router.push("/chats?panel=contacts");
    store.members = [];
    await wrapper.get('[aria-label="进入项目组"]').trigger("click");
    await flushPromises();
    expect(create).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.fullPath).toBe(
      "/spaces/team/edit?from=contacts",
    );
    wrapper.unmount();
  });

  it("手机只显示当前面板，联系人同时展示伙伴和群聊并统一搜索", async () => {
    const addListener = vi.fn();
    const removeListener = vi.fn();
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({
        matches: true,
        addEventListener: addListener,
        removeEventListener: removeListener,
      })),
    );
    const store = useWorkspaceStore();
    store.settings.userAvatar =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ5kAAAAASUVORK5CYII=";
    store.settings.userName = "小樱";
    const { wrapper, router } = await mounted(ChatsView, "/chats");
    expect(wrapper.findAll(".conversation-column")).toHaveLength(1);
    expect(wrapper.find('[aria-label="会话列表"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="AI 联系人"]').exists()).toBe(false);
    expect(wrapper.findAll('[aria-label="新建聊天"]')).toHaveLength(1);
    expect(wrapper.get('[aria-label="我的资料"]').element.tagName).toBe(
      "BUTTON",
    );
    expect(wrapper.get('[aria-label="我的资料"] h1').text()).toBe("小樱");
    expect(wrapper.get('[aria-label="我的资料"] img').attributes("src")).toBe(
      store.settings.userAvatar,
    );
    const openProfile = vi.fn();
    window.addEventListener("stellatalk:profile", openProfile);
    await wrapper.get('[aria-label="我的资料"]').trigger("click");
    expect(openProfile).toHaveBeenCalledOnce();
    expect(router.currentRoute.value.path).toBe("/chats");
    window.removeEventListener("stellatalk:profile", openProfile);

    await router.push("/chats?panel=contacts");
    await flushPromises();
    expect(wrapper.find('[aria-label="会话列表"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="AI 联系人"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="与研究员聊天"]').exists()).toBe(true);
    expect(wrapper.findAll(".contacts-area")).toHaveLength(1);
    expect(
      wrapper
        .get('.contacts-area [aria-label="管理 AI 伙伴"]')
        .attributes("href"),
    ).toBe("/settings/personas");
    expect(wrapper.get('[aria-label="群聊管理"]').attributes("href")).toBe(
      "/spaces",
    );
    expect(wrapper.get('[aria-label="创建群聊"]').attributes("href")).toBe(
      "/spaces/new/edit?from=contacts",
    );
    expect(wrapper.get('[aria-label="编辑项目组"]').attributes("href")).toBe(
      "/spaces/team/edit?from=contacts",
    );
    expect(
      wrapper.findAll(".contact-section h3").map((entry) => entry.text()),
    ).toEqual(["AI 伙伴", "群聊"]);
    expect(wrapper.get('[aria-label="进入项目组"]').text()).toContain(
      "1 位成员",
    );
    await wrapper.get('[aria-label="搜索联系人"]').setValue("项目");
    expect(wrapper.find('[aria-label="与研究员聊天"]').exists()).toBe(false);
    expect(wrapper.find('[aria-label="进入项目组"]').exists()).toBe(true);
    await wrapper.get('[aria-label="搜索联系人"]').setValue("研究员");
    expect(wrapper.find('[aria-label="与研究员聊天"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="进入项目组"]').exists()).toBe(false);
    await wrapper.get('[aria-label="搜索联系人"]').setValue("不存在");
    expect(wrapper.text()).toContain("没有匹配的联系人");
    expect(wrapper.text()).toContain("没有匹配的群聊");
    await wrapper.get('[aria-label="新建聊天"]').trigger("click");
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true);
    await router.push("/chats");
    await flushPromises();
    expect(wrapper.find('[aria-label="会话列表"]').exists()).toBe(true);
    expect(wrapper.find('[aria-label="AI 联系人"]').exists()).toBe(false);
    wrapper.unmount();
    expect(removeListener).toHaveBeenCalledWith(
      "change",
      addListener.mock.calls[0]?.[1],
    );
  });
});
