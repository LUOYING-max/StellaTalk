import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOMWrapper,
  flushPromises,
  mount,
  type VueWrapper,
} from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { defineComponent } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import { ElMessageBox, type MessageBoxData } from "element-plus";
import { exportTextFile } from "../src/core/platform/files";
import { AppError } from "../src/core/error";
import ConversationView from "../src/views/chat/ConversationView.vue";
import ConversationInfoView from "../src/views/chat/ConversationInfoView.vue";
import ChatHistoryDialog from "../src/views/chat/ChatHistoryDialog.vue";
import MessageBubbles from "../src/views/chat/MessageBubbles.vue";
import MediaComposer from "../src/components/MediaComposer.vue";
import SystemStickersView from "../src/views/chat/stickers/SystemStickersView.vue";
import MyStickersView from "../src/views/chat/stickers/MyStickersView.vue";
import ChatBackgroundCropper from "../src/components/ChatBackgroundCropper.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { repository } from "../src/data/repositories";
import { isConversationBeingRead } from "../src/core/network/conversation-reading";
import type { Message, MessageAttachment } from "../src/data/models";
import {
  chatRuntime,
  isConversationPending,
  retryMessage,
  sendMessage,
  stopGeneration,
  getLiveMessages,
} from "../src/core/network/chat";

vi.mock("element-plus", () => ({ ElMessageBox: { confirm: vi.fn() } }));
vi.mock("../src/core/platform/files", async (original) => ({
  ...(await original<typeof import("../src/core/platform/files")>()),
  exportTextFile: vi.fn(async () => "saved"),
}));
vi.mock("../src/core/network/chat", async () => ({
  chatRuntime: (await import("vue")).reactive({ active: {}, revision: 0 }),
  isConversationPending: vi.fn(() => false),
  getReplyBatch: vi.fn(() => undefined),
  noteConversationInput: vi.fn(),
  replyNow: vi.fn(),
  getLiveMessages: vi.fn(),
  getEphemeralMessages: vi.fn(() => []),
  sendMessage: vi.fn(),
  retryMessage: vi.fn(),
  stopGeneration: vi.fn(),
  skipCurrent: vi.fn(),
}));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const PetProbe = defineComponent({
  name: "PetProbe",
  props: {
    activity: { type: String, default: "idle" },
    signal: { type: Object, default: undefined },
    suspended: Boolean,
    petId: { type: String, default: undefined },
  },
  template: '<div class="pet-probe" />',
});

let wrapper: VueWrapper | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  chatRuntime.active = {};
  chatRuntime.revision = 0;
  vi.mocked(isConversationPending).mockReturnValue(false);
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  store.conversations = ["a", "b"].map((id) => ({
    id,
    kind: "private",
    title: `会话 ${id}`,
    personaId: "persona",
    createdAt: 1,
    lastMessageAt: 1,
  }));
  store.personas = [
    {
      id: "persona",
      name: "测试伙伴",
      avatar: "测",
      description: "",
      systemPrompt: "简洁回复",
      connectionId: "connection",
      model: "test",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  store.connections = [
    {
      id: "connection",
      providerType: "openai",
      displayName: "测试连接",
      baseUrl: "https://example.com/v1",
      apiKeyRef: "test-key",
      defaultModel: "test",
      enabled: true,
      requestTimeoutMs: 1000,
      maxRetries: 0,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  vi.spyOn(store, "refresh").mockResolvedValue(undefined);
  vi.spyOn(repository, "markConversationRead").mockResolvedValue(true);
  vi.mocked(getLiveMessages).mockReturnValue(undefined);
  vi.spyOn(repository, "searchMessages").mockResolvedValue([]);
  vi.spyOn(repository, "messages").mockImplementation(async (id) => [
    {
      id: `reply-${id}`,
      conversationId: id,
      senderType: "assistant",
      senderPersonaId: "persona",
      content: `属于 ${id} 的回复`,
      status: "sent",
      createdAt: 1,
    },
  ]);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

async function mounted() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats", component: { template: "<div />" } },
      { path: "/settings/:tab", component: { template: "<div />" } },
      { path: "/proactive", component: { template: "<div />" } },
      { path: "/spaces/:id/edit", component: { template: "<div />" } },
      {
        path: "/chats/:id/info",
        component: ConversationInfoView,
        meta: { conversationInfo: true },
      },
      {
        path: "/chats/:id",
        component: ConversationView,
        children: [
          {
            path: "stickers/system",
            component: SystemStickersView,
            meta: { stickerPanel: "system" },
          },
          {
            path: "stickers/mine",
            component: MyStickersView,
            meta: { stickerPanel: "mine" },
          },
        ],
      },
    ],
  });
  await router.push("/chats/a");
  await router.isReady();
  wrapper = mount(
    { template: "<RouterView />" },
    {
      attachTo: document.body,
      global: { plugins: [router], stubs: { ConversationPet: PetProbe } },
    },
  );
  await flushPromises();
  return { router, view: wrapper };
}

async function invokeMessageAction(
  view: VueWrapper,
  action: string,
  selector = ".message-body",
) {
  await view.get(selector).trigger("keydown", { key: "ContextMenu" });
  await flushPromises();
  const menu = document.querySelector('[role="menu"][aria-label="消息操作"]');
  expect(menu).not.toBeNull();
  const button = [...menu!.querySelectorAll<HTMLButtonElement>("button")].find(
    (item) => item.textContent?.trim() === action,
  );
  expect(button).toBeDefined();
  await new DOMWrapper(button!).trigger("click");
  await flushPromises();
}

describe("会话记录懒加载显示", () => {
  it("读取失败时提示重试，刷新成功后自动清掉提示并保留草稿", async () => {
    const { view } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.setValue("正在输入的草稿");
    vi.mocked(repository.messages).mockRejectedValueOnce(
      new ReferenceError("compareMessages is not defined"),
    );
    chatRuntime.revision++;
    await flushPromises();
    const alert = view.get('[role="alert"]');
    expect(alert.text()).toContain("聊天记录暂时无法读取");
    expect(alert.text()).not.toContain("compareMessages");
    expect(alert.find("a").exists()).toBe(false);

    await alert.get("button").trigger("click");
    await flushPromises();
    expect(view.find('[role="alert"]').exists()).toBe(false);
    expect(input.element.value).toBe("正在输入的草稿");
  });

  it("第一次读取完成之前不闪现空会话引导", async () => {
    const gate = deferred();
    vi.mocked(repository.messages).mockImplementationOnce(async () => {
      await gate.promise;
      return [];
    });
    const { view } = await mounted();
    expect(view.find(".conversation-empty").exists()).toBe(false);
    expect(view.get(".messages-scroll").attributes("aria-busy")).toBe("true");
    gate.resolve();
    await flushPromises();
    expect(view.find(".conversation-empty").exists()).toBe(true);
    expect(view.get(".messages-scroll").attributes("aria-busy")).toBe("false");
  });

  it("同步恢复已缓存记录，后台合并期间也不闪空白或重播气泡", async () => {
    const cached: Message = {
      id: "cached-a",
      conversationId: "a",
      senderType: "assistant",
      content: "已经缓存的聊天记录",
      status: "sent",
      createdAt: 1,
    };
    vi.spyOn(repository, "cachedMessages").mockImplementation((id) =>
      id === "a" ? { messages: [cached], complete: true } : undefined,
    );
    const gate = deferred();
    vi.mocked(repository.messages).mockImplementationOnce(async () => {
      await gate.promise;
      return [cached];
    });
    const { view } = await mounted();
    expect(view.find(".conversation-empty").exists()).toBe(false);
    expect(view.get(".message-content").text()).toBe(cached.content);
    expect(view.findComponent(MessageBubbles).props("animate")).toBe(false);
    gate.resolve();
    await flushPromises();
    expect(view.get(".message-content").text()).toBe(cached.content);
  });

  it("进入时缓存之后补齐的本机消息也直接显示，不重播此前的回复", async () => {
    const cached: Message = {
      id: "cached-a",
      conversationId: "a",
      senderType: "assistant",
      content: "已经缓存的消息",
      status: "sent",
      createdAt: 1,
    };
    const latest: Message = {
      ...cached,
      id: "saved-latest-a",
      content: "上次离开后保存的回复。还有一句。",
      createdAt: 2,
    };
    vi.spyOn(repository, "cachedMessages").mockImplementation((id) =>
      id === "a" ? { messages: [cached], complete: true } : undefined,
    );
    const gate = deferred();
    vi.mocked(repository.messages).mockImplementationOnce(async () => {
      await gate.promise;
      return [cached, latest];
    });
    const { view } = await mounted();
    const existingBubble = view.get(".message-content").element;
    gate.resolve();
    await flushPromises();
    expect(view.findAllComponents(MessageBubbles)).toHaveLength(2);
    for (const bubbles of view.findAllComponents(MessageBubbles))
      expect(bubbles.props("animate")).toBe(false);
    expect(view.get(".message-content").element).toBe(existingBubble);
    expect(view.text()).toContain("上次离开后保存的回复。");
    expect(view.text()).toContain("还有一句。");
  });
});

describe("会话宠物的聊天动作信号", () => {
  function enablePets() {
    const store = useWorkspaceStore();
    for (const chat of store.conversations) {
      chat.chatPetEnabled = true;
      chat.chatPetId = "character-dusk-star";
    }
    return store;
  }

  it("输入时保持可见并反馈，停止或失焦后复位，发送期间思考且失败安慰", async () => {
    enablePets();
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    const { view } = await mounted();
    const pet = () => view.getComponent(PetProbe);
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    expect(pet().props("activity")).toBe("idle");
    expect(pet().props("signal")).toBeUndefined();
    await input.trigger("focus");
    expect(pet().props("suspended")).toBe(false);
    expect(pet().props("activity")).toBe("idle");

    vi.useFakeTimers();
    await input.setValue("用户正在输入的私人文本");
    expect(pet().props("activity")).toBe("typing");
    expect(pet().props("suspended")).toBe(false);
    await vi.advanceTimersByTimeAsync(1800);
    expect(pet().props("activity")).toBe("idle");
    await input.setValue("继续输入");
    await input.trigger("blur");
    expect(pet().props("activity")).toBe("idle");
    await input.setValue("发送消息");
    await view.get("form.composer").trigger("submit");
    expect(pet().props("activity")).toBe("thinking");
    expect(pet().props("suspended")).toBe(false);
    await vi.advanceTimersByTimeAsync(1800);
    expect(pet().props("activity")).toBe("thinking");
    request.reject(new Error("连接失败"));
    await flushPromises();
    expect(pet().props("activity")).toBe("idle");
    expect(pet().props("signal")).toEqual({ kind: "error", sequence: 1 });
    expect(input.element.value).toBe("发送消息");
  });

  it("拼音组合中的预编辑文字也有输入反馈，关闭宠物后不启动输入计时", async () => {
    const store = enablePets();
    const { view } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    vi.useFakeTimers();
    await input.trigger("compositionstart");
    input.element.value = "ni";
    await input.trigger("input", { isComposing: true });
    expect(view.getComponent(PetProbe).props("activity")).toBe("typing");
    expect(
      view.get<HTMLButtonElement>("button.send-button").element.disabled,
    ).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1800);
    expect(view.getComponent(PetProbe).props("activity")).toBe("idle");

    input.element.value = "你好";
    await input.trigger("compositionend");
    expect(view.getComponent(PetProbe).props("activity")).toBe("typing");
    input.element.value = "";
    await input.trigger("input");
    expect(view.getComponent(PetProbe).props("activity")).toBe("idle");
    store.conversations[0]!.chatPetEnabled = false;
    await view.vm.$nextTick();
    const timers = vi.getTimerCount();
    await input.setValue("没有开启会话宠物");
    expect(vi.getTimerCount()).toBe(timers);
  });

  it("历史不触发庆祝，发送成功、流式完成及失败各反馈一次且不携带文本", async () => {
    const store = enablePets();
    const { view } = await mounted();
    const pet = () => view.getComponent(PetProbe);
    expect(pet().props("signal")).toBeUndefined();
    const user: Message = {
      id: "new-user",
      conversationId: "a",
      senderType: "user",
      content: "私人发送内容",
      status: "sent",
      createdAt: 2,
    };
    const reply: Message = {
      id: "new-assistant",
      conversationId: "a",
      senderType: "assistant",
      senderPersonaId: "persona",
      content: "流式回复",
      status: "streaming",
      createdAt: 3,
    };
    async function refresh(next: Message[]) {
      vi.mocked(getLiveMessages).mockReturnValue(next);
      store.conversations = [...store.conversations];
      await flushPromises();
    }
    await refresh([user]);
    expect(pet().props("signal")).toEqual({ kind: "sent", sequence: 1 });
    await refresh([user, { ...reply }]);
    expect(pet().props("signal")).toEqual({ kind: "sent", sequence: 1 });
    await refresh([user, { ...reply, content: "完整回复", status: "sent" }]);
    expect(pet().props("signal")).toEqual({ kind: "received", sequence: 2 });
    store.conversations = [...store.conversations];
    await flushPromises();
    expect(pet().props("signal")).toEqual({ kind: "received", sequence: 2 });
    await refresh([
      user,
      { ...reply, content: "完整回复", status: "sent" },
      { ...reply, id: "failed-reply", content: "", status: "failed" },
    ]);
    expect(pet().props("signal")).toEqual({ kind: "received", sequence: 2 });
    await refresh([
      user,
      { ...reply, content: "完整回复", status: "sent" },
      { ...reply, id: "failed-reply", content: "", status: "failed" },
    ]);
    expect(pet().props("signal")).toEqual({ kind: "received", sequence: 2 });
    expect(Object.keys(pet().props("signal")!)).toEqual(["kind", "sequence"]);
  });

  it("切换会话清除输入和旧反馈，旧请求失败不会给新会话发送动作", async () => {
    enablePets();
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    const { view, router } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.setValue("原会话的内容");
    await view.get("form.composer").trigger("submit");
    expect(view.getComponent(PetProbe).props("activity")).toBe("thinking");
    await router.push("/chats/b");
    await flushPromises();
    expect(view.getComponent(PetProbe).props("activity")).toBe("idle");
    expect(view.getComponent(PetProbe).props("signal")).toBeUndefined();
    request.reject(new Error("原会话失败"));
    await flushPromises();
    expect(view.getComponent(PetProbe).props("activity")).toBe("idle");
    expect(view.getComponent(PetProbe).props("signal")).toBeUndefined();
  });
});

describe("查看通知消息后确认已读", () => {
  it("图片预览遮住聊天时保留未读，关闭预览重新看到消息后才确认", async () => {
    const appRoot = document.createElement("div");
    appRoot.id = "app";
    document.body.append(appRoot);
    await mounted();
    appRoot.setAttribute("inert", "");
    expect(isConversationBeingRead("a")).toBe(false);
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "reply-after-preview",
        conversationId: "a",
        senderType: "assistant",
        content: "预览期间收到的消息",
        status: "sent",
        createdAt: 2,
      },
    ]);
    const store = useWorkspaceStore();
    store.conversations = store.conversations.map((chat) =>
      chat.id === "a"
        ? { ...chat, unread: true, unreadRevision: 1, lastMessageAt: 2 }
        : chat,
    );
    await flushPromises();
    expect(repository.markConversationRead).not.toHaveBeenCalled();
    expect(store.conversations[0]?.unread).toBe(true);
    appRoot.removeAttribute("inert");
    await flushPromises();
    expect(repository.markConversationRead).toHaveBeenLastCalledWith("a", 2, 1);
    expect(store.conversations[0]?.unread).toBe(false);
  });

  const reply = (createdAt: number): Message => ({
    id: `notice-${createdAt}`,
    conversationId: "a",
    senderType: "assistant",
    senderPersonaId: "persona",
    content: `通知消息 ${createdAt}`,
    status: "sent",
    createdAt,
  });

  it("消息渲染后确认已读，同一会话后到的通知刷新也会清除未读", async () => {
    const store = useWorkspaceStore();
    store.conversations[0]!.unread = true;
    vi.mocked(repository.markConversationRead).mockImplementation(async () => {
      expect(document.querySelector("article.message")).not.toBeNull();
      return true;
    });
    const { view, router } = await mounted();
    expect(repository.markConversationRead).toHaveBeenCalledExactlyOnceWith(
      "a",
      1,
      0,
    );
    expect(store.conversations[0]?.unread).toBe(false);

    vi.mocked(repository.messages).mockResolvedValue([reply(2)]);
    store.conversations = store.conversations.map((chat) =>
      chat.id === "a"
        ? { ...chat, unread: true, lastMessageAt: 2, unreadRevision: 1 }
        : chat,
    );
    await flushPromises();
    expect(view.get(".message-content").text()).toBe("通知消息 2");
    expect(repository.markConversationRead).toHaveBeenLastCalledWith("a", 2, 1);
    expect(store.conversations[0]?.unread).toBe(false);
    await router.push("/chats");
    await flushPromises();
    expect(store.conversations[0]?.unread).toBe(false);
  });

  it("进入后在消息加载完成前离开，不会把未展示的消息标为已读", async () => {
    const gate = deferred();
    vi.mocked(repository.messages).mockImplementationOnce(async () => {
      await gate.promise;
      return [reply(1)];
    });
    const store = useWorkspaceStore();
    store.conversations[0]!.unread = true;
    const { router } = await mounted();
    expect(repository.markConversationRead).not.toHaveBeenCalled();
    await router.push("/chats");
    gate.resolve();
    await flushPromises();
    expect(repository.markConversationRead).not.toHaveBeenCalled();
    expect(store.conversations[0]?.unread).toBe(true);
  });

  it("后台加载不会清除未读，回到前台显示消息后才清除", async () => {
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    const store = useWorkspaceStore();
    store.conversations[0]!.unread = true;
    await mounted();
    expect(repository.markConversationRead).not.toHaveBeenCalled();
    expect(store.conversations[0]?.unread).toBe(true);
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(repository.markConversationRead).toHaveBeenCalledExactlyOnceWith(
      "a",
      1,
      0,
    );
    expect(store.conversations[0]?.unread).toBe(false);
  });

  it.each([false, true])(
    "阅读旧消息时保留新消息未读，滚回底部才确认（后台恢复：%s）",
    async (resumeFromBackground) => {
      const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
      const store = useWorkspaceStore();
      vi.mocked(repository.messages).mockResolvedValue([reply(1)]);
      const { view } = await mounted();
      const scroller = view.get<HTMLElement>(".messages-scroll");
      Object.defineProperties(scroller.element, {
        scrollHeight: { configurable: true, value: 1200 },
        clientHeight: { configurable: true, value: 400 },
      });
      scroller.element.scrollTop = 20;
      await scroller.trigger("scroll");
      if (resumeFromBackground) {
        hidden.mockReturnValue(true);
        document.dispatchEvent(new Event("visibilitychange"));
      }

      vi.mocked(repository.messages).mockResolvedValue([reply(1), reply(2)]);
      store.conversations = store.conversations.map((chat) =>
        chat.id === "a"
          ? { ...chat, unread: true, lastMessageAt: 2, unreadRevision: 1 }
          : chat,
      );
      await flushPromises();
      if (resumeFromBackground) {
        hidden.mockReturnValue(false);
        document.dispatchEvent(new Event("visibilitychange"));
        await flushPromises();
      }
      expect(scroller.element.scrollTop).toBe(20);
      expect(repository.markConversationRead).not.toHaveBeenCalled();
      expect(store.conversations[0]?.unread).toBe(true);

      scroller.element.scrollTop = 800;
      await scroller.trigger("scroll");
      await flushPromises();
      expect(repository.markConversationRead).toHaveBeenCalledExactlyOnceWith(
        "a",
        2,
        1,
      );
      expect(store.conversations[0]?.unread).toBe(false);
    },
  );

  it("实时缓冲尚未包含通知时，先合并持久化通知再确认已读", async () => {
    const store = useWorkspaceStore();
    store.conversations[0]!.unread = true;
    store.conversations[0]!.lastMessageAt = 2;
    store.conversations[0]!.unreadRevision = 1;
    vi.mocked(getLiveMessages).mockReturnValue([reply(1)]);
    vi.mocked(repository.messages).mockResolvedValue([reply(1), reply(2)]);
    const { view } = await mounted();
    expect(repository.messages).toHaveBeenCalledWith("a", undefined, 50);
    expect(
      view.findAll(".message-content").map((message) => message.text()),
    ).toEqual(["通知消息 1", "通知消息 2"]);
    expect(repository.markConversationRead).toHaveBeenCalledExactlyOnceWith(
      "a",
      2,
      1,
    );
    expect(store.conversations[0]?.unread).toBe(false);
    store.conversations = [...store.conversations];
    await flushPromises();
    expect(
      view.findAll(".message-content").map((message) => message.text()),
    ).toEqual(["通知消息 1", "通知消息 2"]);
    expect(repository.markConversationRead).toHaveBeenCalledTimes(1);
  });

  it("通知内容时间早于会话活动时间时，展示后仍能确认已读", async () => {
    const store = useWorkspaceStore();
    store.conversations[0]!.unread = true;
    store.conversations[0]!.lastMessageAt = 3;
    store.conversations[0]!.unreadRevision = 1;
    vi.mocked(repository.messages).mockResolvedValue([reply(2)]);
    await mounted();
    expect(repository.markConversationRead).toHaveBeenCalledExactlyOnceWith(
      "a",
      3,
      1,
    );
    expect(store.conversations[0]?.unread).toBe(false);
  });

  it("当前可见会话的新通知未标未读时，版本变化仍会读库并更新实时视图", async () => {
    const store = useWorkspaceStore();
    store.conversations[0]!.unread = false;
    vi.mocked(getLiveMessages).mockReturnValue([reply(1)]);
    vi.mocked(repository.messages).mockResolvedValue([reply(1)]);
    const { view } = await mounted();
    vi.mocked(repository.messages).mockResolvedValue([reply(1), reply(2)]);
    store.conversations = store.conversations.map((chat) =>
      chat.id === "a" ? { ...chat, lastMessageAt: 2, unreadRevision: 1 } : chat,
    );
    await flushPromises();
    expect(repository.messages).toHaveBeenCalledTimes(2);
    expect(
      view.findAll(".message-content").map((message) => message.text()),
    ).toEqual(["通知消息 1", "通知消息 2"]);
    expect(repository.markConversationRead).not.toHaveBeenCalled();
    store.conversations = [...store.conversations];
    await flushPromises();
    expect(repository.messages).toHaveBeenCalledTimes(2);
    expect(view.findAll(".message-content")).toHaveLength(2);
  });

  it.each([false, true])(
    "保留当前会话的人工未读，真正的新消息显示后再清除（初始未读：%s）",
    async (initiallyUnread) => {
      const store = useWorkspaceStore();
      store.conversations[0]!.unread = initiallyUnread;
      await mounted();
      const reads = vi.mocked(repository.markConversationRead).mock.calls
        .length;
      store.conversations = store.conversations.map((chat) =>
        chat.id === "a" ? { ...chat, unread: true, unreadRevision: 1 } : chat,
      );
      await flushPromises();
      expect(store.conversations[0]?.unread).toBe(true);
      expect(repository.markConversationRead).toHaveBeenCalledTimes(reads);
      store.conversations = [...store.conversations];
      await flushPromises();
      expect(store.conversations[0]?.unread).toBe(true);
      expect(repository.markConversationRead).toHaveBeenCalledTimes(reads);
      vi.mocked(repository.messages).mockResolvedValue([reply(1)]);
      store.conversations = store.conversations.map((chat) =>
        chat.id === "a" ? { ...chat, unread: true, unreadRevision: 2 } : chat,
      );
      await flushPromises();
      expect(repository.markConversationRead).toHaveBeenLastCalledWith(
        "a",
        1,
        2,
      );
      expect(store.conversations[0]?.unread).toBe(false);
    },
  );
});

describe("消息分句气泡", () => {
  const sentences = [
    "今天也记得好好照顾自己，我们可以先慢慢聊聊今天发生的事情。",
    "如果你愿意的话，我们还可以一起规划一下周末的散步路线。",
    "等天气晴朗的时候，就去看看附近公园里新开的花吧！",
  ];
  const content = sentences.join("");

  it("AI 长消息逐句显示气泡，用户长消息合并为完整气泡且不显示底部按钮", async () => {
    vi.mocked(repository.messages).mockResolvedValue(
      (["assistant", "user"] as const).map((senderType, index) => ({
        id: `${senderType}-long`,
        conversationId: "a",
        senderType,
        senderPersonaId: senderType === "assistant" ? "persona" : undefined,
        content,
        status: "sent" as const,
        createdAt: index + 1,
      })),
    );
    const { view } = await mounted();

    expect(view.findAll("article.message")).toHaveLength(2);
    for (const senderType of ["assistant", "user"]) {
      const article = view.get(`#message-${senderType}-long`);
      expect(
        article.findAll(".message-content").map((bubble) => bubble.text()),
      ).toEqual(senderType === "assistant" ? sentences : [content]);
      expect(article.findAll(".message-body")).toHaveLength(1);
      expect(article.findAll(".message-meta")).toHaveLength(1);
      expect(article.findAll(".message-tools")).toHaveLength(0);
      expect(article.findAll(".message-body button")).toHaveLength(0);
      expect(article.find(".message-surface--combined").exists()).toBe(false);
    }
  });

  it("定位历史及返回最新时立即显示全部气泡，不重播已收到的消息", async () => {
    const latest = {
      id: "latest-reply",
      conversationId: "a",
      senderType: "assistant" as const,
      senderPersonaId: "persona",
      content,
      status: "sent" as const,
      createdAt: 100,
    };
    const incoming = { ...latest, id: "new-reply", createdAt: 101 };
    const historical = { ...latest, id: "old-reply", createdAt: 1 };
    vi.mocked(repository.messages).mockResolvedValue([latest]);
    vi.spyOn(repository, "messagesAround").mockResolvedValue([historical]);
    const { view, router } = await mounted();
    const bubblesFor = (messageId: string) =>
      view
        .findAllComponents(MessageBubbles)
        .find(
          (component) =>
            component.element.closest("article")?.id === `message-${messageId}`,
        )!;
    expect(bubblesFor(latest.id).props("animate")).toBe(false);

    vi.mocked(repository.messages).mockResolvedValue([latest, incoming]);
    const store = useWorkspaceStore();
    store.conversations = [...store.conversations];
    await flushPromises();
    expect(bubblesFor(incoming.id).props("animate")).toBe(true);

    await router.push({ path: "/chats/a", query: { action: "history" } });
    await flushPromises();
    view.getComponent(ChatHistoryDialog).vm.$emit("select", historical.id);
    await flushPromises();
    expect(bubblesFor(historical.id).props("animate")).toBe(false);
    expect(
      view
        .get(`#message-${historical.id}`)
        .findAll(".message-content")
        .map((bubble) => bubble.text()),
    ).toEqual(sentences);
    expect(view.find(`#message-${incoming.id}`).exists()).toBe(false);

    await view
      .findAll(".history-location-bar button")
      .find((button) => button.text() === "返回最新消息")!
      .trigger("click");
    await flushPromises();
    for (const message of [latest, incoming]) {
      expect(bubblesFor(message.id).props("animate")).toBe(false);
      expect(
        view
          .get(`#message-${message.id}`)
          .findAll(".message-content")
          .map((bubble) => bubble.text()),
      ).toEqual(sentences);
    }
  });

  it("引用与编辑分句消息时仍使用完整原文", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "user-long",
        conversationId: "a",
        senderType: "user",
        content,
        status: "sent",
        createdAt: 1,
      },
    ]);
    const { view } = await mounted();
    window.getSelection()?.removeAllRanges();

    await invokeMessageAction(view, "引用");
    expect(view.get(".composer-reply p").text()).toBe(content);
    await view.get('[aria-label="聊天消息"]').setValue("继续聊聊吧");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      "继续聊聊吧",
      expect.objectContaining({
        replyTo: expect.objectContaining({
          messageId: "user-long",
          content,
        }),
      }),
    );

    await invokeMessageAction(view, "编辑", ".message-user .message-body");
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe(content);
  });

  it("可以选中后一个气泡的文字引用到原消息", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "assistant-long",
        conversationId: "a",
        senderType: "assistant",
        senderPersonaId: "persona",
        content,
        status: "sent",
        createdAt: 1,
      },
    ]);
    const { view } = await mounted();
    const bubble = view.findAll(".message-content")[1]!;
    const text = bubble.get("p").element.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 6);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    try {
      await invokeMessageAction(view, "引用");
      expect(view.get(".composer-reply p").text()).toBe(
        sentences[1]!.slice(0, 6),
      );
      await view.get('[aria-label="聊天消息"]').setValue("就聊这个");
      await view.get("form.composer").trigger("submit");
      await flushPromises();
      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ id: "a" }),
        "就聊这个",
        expect.objectContaining({
          replyTo: expect.objectContaining({
            messageId: "assistant-long",
            content: sentences[1]!.slice(0, 6),
          }),
        }),
      );
    } finally {
      selection.removeAllRanges();
    }
  });
});

describe("切换会话期间的页面操作状态", () => {
  it("从聊天信息返回短聊天后仍能识别正在阅读并清除后续未读", async () => {
    const { view, router } = await mounted();
    expect(isConversationBeingRead("a")).toBe(true);
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    expect(isConversationBeingRead("a")).toBe(false);
    await router.push("/chats/a");
    await flushPromises();
    expect(isConversationBeingRead("a")).toBe(true);
    const store = useWorkspaceStore();
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "reply-new",
        conversationId: "a",
        senderType: "assistant",
        content: "新的回复",
        status: "sent",
        createdAt: 2,
      },
    ]);
    store.conversations = store.conversations.map((chat) =>
      chat.id === "a"
        ? { ...chat, unread: true, unreadRevision: 1, lastMessageAt: 2 }
        : chat,
    );
    await flushPromises();
    expect(repository.markConversationRead).toHaveBeenLastCalledWith("a", 2, 1);
    expect(store.conversations[0]?.unread).toBe(false);
  });

  it("聊天信息页打开独立搜索，消费一次操作并保留阅读位置", async () => {
    const { view, router } = await mounted();
    expect(view.get("form.composer").text()).not.toContain("聊天记录");
    expect(view.find('[aria-label="查看聊天记录"]').exists()).toBe(false);
    const scroller = view.get<HTMLElement>(".messages-scroll");
    scroller.element.scrollTop = 300;
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/chats/a/info");
    expect(view.get("h1").text()).toBe("聊天信息");
    await view
      .findAll(".info-row")
      .find((button) => button.text() === "查看聊天记录")!
      .trigger("click");
    await flushPromises();
    expect(view.find('[role="dialog"][aria-label="聊天记录"]').exists()).toBe(
      true,
    );
    expect(view.find('[aria-label="搜索聊天记录"]').exists()).toBe(true);
    expect(view.get<HTMLElement>(".messages-scroll").element.scrollTop).toBe(
      300,
    );
    expect(router.currentRoute.value.fullPath).toBe("/chats/a");
    expect(view.find(".dropdown").exists()).toBe(false);
  });
  it("聊天信息保留草稿和引用，总结和导出各执行一次且返回不重放", async () => {
    const { view, router } = await mounted();
    await invokeMessageAction(view, "引用");
    await view.get('[aria-label="聊天消息"]').setValue("暂存的草稿");
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    expect(view.findAll(".info-row").map((item) => item.text())).toEqual(
      expect.arrayContaining(["查看聊天记录", "生成对话总结", "导出当前消息"]),
    );
    expect(
      view
        .findAll(".info-row")
        .some((item) => item.text() === "伙伴主页与动态"),
    ).toBe(true);
    await view
      .findAll(".info-row")
      .find((item) => item.text() === "生成对话总结")!
      .trigger("click");
    await flushPromises();
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "a" }),
      "",
      { summary: true },
    );
    expect(router.currentRoute.value.fullPath).toBe("/chats/a");
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("暂存的草稿");
    expect(view.get(".composer-reply p").text()).toBe("属于 a 的回复");
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    await view
      .findAll(".info-row")
      .find((item) => item.text() === "导出当前消息")!
      .trigger("click");
    await flushPromises();
    expect(exportTextFile).toHaveBeenCalledOnce();
    expect(exportTextFile).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("属于 a 的回复"),
      }),
    );
    await router.push("/chats/b");
    router.back();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/chats/a");
    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(exportTextFile).toHaveBeenCalledTimes(1);
  });
  it("聊天信息删除先二次确认，取消保留对话，确认后真实删除并返回列表", async () => {
    const remove = vi
      .spyOn(repository, "deleteConversation")
      .mockResolvedValue(undefined);
    const { view, router } = await mounted();
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    const button = () =>
      view.findAll(".info-row").find((item) => item.text() === "删除对话")!;
    vi.mocked(ElMessageBox.confirm).mockRejectedValueOnce("cancel");
    await button().trigger("click");
    await flushPromises();
    expect(remove).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/chats/a/info");
    vi.mocked(ElMessageBox.confirm).mockResolvedValueOnce(
      "confirm" as MessageBoxData,
    );
    await button().trigger("click");
    await flushPromises();
    expect(remove).toHaveBeenCalledExactlyOnceWith("a");
    expect(router.currentRoute.value.path).toBe("/chats");
  });
  it("群聊信息提供群编辑且不显示私聊主动来信", async () => {
    const store = useWorkspaceStore();
    store.conversations[0]!.kind = "group";
    store.conversations[0]!.spaceId = "team";
    store.spaces = [
      {
        id: "team",
        name: "讨论组",
        icon: "群",
        color: "",
        description: "",
        groupPrompt: "",
        turnPolicy: "round_robin",
        maxRounds: 1,
        maxCalls: 2,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    const { view } = await mounted();
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    expect(view.text()).not.toContain("主动来信");
    expect(
      view.get('a[href="/spaces/team/edit?returnTo=/chats/a/info"]').text(),
    ).toBe("编辑群聊");
  });
  it("聚焦输入后点发送保留焦点，待回复时可继续写下一条", async () => {
    const pending = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(pending.promise);
    const { view } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.setValue("发送后继续输入");
    input.element.focus();
    const press = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    view.get("button.send-button").element.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    await view.get("form.composer").trigger("submit");
    expect(document.activeElement).toBe(input.element);
    await input.setValue("下一条先写好");
    pending.resolve();
    await flushPromises();
    expect(document.activeElement).toBe(input.element);
    expect(input.element.value).toBe("下一条先写好");
  });

  it("输入框未聚焦时发送不阻止按钮操作，也不打开键盘", async () => {
    const { view } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.setValue("键盘已收起");
    const button = view.get<HTMLButtonElement>("button.send-button");
    button.element.focus();
    const focus = vi.spyOn(input.element, "focus");
    const press = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    });
    button.element.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(false);
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input.element);
  });

  it("发送期间用户主动移走焦点，完成后不会重新打开键盘", async () => {
    const pending = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(pending.promise);
    const { view } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.setValue("发送后收键盘");
    await view.get("form.composer").trigger("submit");
    const outside = view.get<HTMLButtonElement>('[aria-label="更多对话操作"]');
    outside.element.focus();
    expect(document.activeElement).toBe(outside.element);
    const focus = vi.spyOn(input.element, "focus");
    pending.resolve();
    await flushPromises();
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(outside.element);
  });
  it("历史中相同文本不掩盖发送前失败，恢复本轮草稿及引用", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "old-user",
        conversationId: "a",
        senderType: "user",
        content: "继续",
        status: "sent",
        createdAt: 1,
      },
      {
        id: "old-reply",
        conversationId: "a",
        senderType: "assistant",
        senderPersonaId: "persona",
        content: "新的被引用内容",
        status: "sent",
        createdAt: 2,
      },
    ]);
    vi.mocked(sendMessage).mockRejectedValueOnce(new Error("Key不可用"));
    const { view } = await mounted();
    await invokeMessageAction(view, "引用", ".message-assistant .message-body");
    await view.get('[aria-label="聊天消息"]').setValue("继续");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("继续");
    expect(view.get('[aria-label="正在引用"]').text()).toContain(
      "新的被引用内容",
    );
  });
  it("键盘改变后跟随最新消息，阅读历史时保留位置", async () => {
    const { view } = await mounted();
    const scroller = view.get<HTMLElement>(".messages-scroll");
    Object.defineProperty(scroller.element, "scrollHeight", {
      configurable: true,
      value: 1200,
    });
    Object.defineProperty(scroller.element, "clientHeight", {
      configurable: true,
      value: 400,
    });
    view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.focus();
    window.dispatchEvent(new Event("stellatalk:keyboard"));
    await view.vm.$nextTick();
    expect(scroller.element.scrollTop).toBe(1200);
    await scroller.trigger("wheel", { deltaY: -200 });
    scroller.element.scrollTop = 20;
    await scroller.trigger("scroll");
    window.dispatchEvent(new Event("stellatalk:keyboard"));
    await view.vm.$nextTick();
    expect(scroller.element.scrollTop).toBe(20);
  });
  it("引用消息显示可取消快照，发送时保留引用并在切换会话时清理", async () => {
    const { view, router } = await mounted();
    const focus = vi.spyOn(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element,
      "focus",
    );
    await invokeMessageAction(view, "引用");
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(view.get('[aria-label="正在引用"]').text()).toContain(
      "属于 a 的回复",
    );
    await view.get('[aria-label="取消引用"]').trigger("click");
    expect(view.find('[aria-label="正在引用"]').exists()).toBe(false);
    await invokeMessageAction(view, "引用");
    await view.get('[aria-label="聊天消息"]').setValue("继续说明");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      "继续说明",
      expect.objectContaining({
        replyTo: {
          messageId: "reply-a",
          senderName: "测试伙伴",
          content: "属于 a 的回复",
        },
      }),
    );
    expect(view.find('[aria-label="正在引用"]').exists()).toBe(false);
    await invokeMessageAction(view, "引用");
    await router.push("/chats/b");
    await flushPromises();
    expect(view.find('[aria-label="正在引用"]').exists()).toBe(false);
  });
  it("保存引用快照以文本显示，选中的片段优先用于引用", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "quoted",
        conversationId: "a",
        senderType: "user",
        content: "完整回答",
        status: "sent",
        createdAt: 1,
        replyTo: {
          messageId: "old",
          senderName: "原作者",
          content: "<script>alert(1)</script>",
        },
      },
    ]);
    const { view } = await mounted();
    expect(view.get(".message-reply").text()).toContain(
      "<script>alert(1)</script>",
    );
    expect(view.find(".message-reply script").exists()).toBe(false);
    const text = view.get(".message-content p").element.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 2);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    await invokeMessageAction(view, "引用");
    expect(view.get(".composer-reply p").text()).toBe("完整");
    selection.removeAllRanges();
  });
  it("背景裁剪取消不写入，确认后更新当前会话并可恢复默认", async () => {
    const background =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZ5kAAAAASUVORK5CYII=";
    const save = vi
      .spyOn(repository, "setConversationBackground")
      .mockImplementation(async (id, chatBackground) => {
        useWorkspaceStore().conversations.find(
          (chat) => chat.id === id,
        )!.chatBackground = chatBackground;
      });
    const { view } = await mounted();
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    await view
      .findAll(".info-row")
      .find((button) => button.text() === "更换聊天背景")!
      .trigger("click");
    await flushPromises();
    view.getComponent(ChatBackgroundCropper).vm.$emit("close");
    await view.vm.$nextTick();
    expect(save).not.toHaveBeenCalled();
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    await view
      .findAll(".info-row")
      .find((button) => button.text() === "更换聊天背景")!
      .trigger("click");
    await flushPromises();
    view.getComponent(ChatBackgroundCropper).vm.$emit("save", background);
    await flushPromises();
    expect(save).toHaveBeenCalledWith("a", background);
    expect(view.get(".conversation").attributes("style")).toContain(
      "data:image/png",
    );
    expect(view.get(".messages-scroll").attributes("style")).toBeUndefined();
    await view.get('[aria-label="更多对话操作"]').trigger("click");
    await flushPromises();
    await view
      .findAll(".info-row")
      .find((button) => button.text() === "更换聊天背景")!
      .trigger("click");
    await flushPromises();
    const resetBackground = document.body.querySelector<HTMLButtonElement>(
      ".background-crop-dialog button.reset-background",
    )!;
    expect(resetBackground.disabled).toBe(false);
    resetBackground.click();
    await flushPromises();
    expect(save).toHaveBeenLastCalledWith("a", "");
    expect(view.get(".conversation").classes()).not.toContain(
      "has-chat-background",
    );
  });
  it("底部表情路由面板连续插入保留草稿，支持收起、Escape 和切换会话", async () => {
    const { view, router } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.setValue("前后");
    input.element.setSelectionRange(1, 1);
    const focus = vi.spyOn(input.element, "focus");
    async function openPanel() {
      await view.get('[aria-label="打开表情包"]').trigger("click");
      await flushPromises();
      expect(router.currentRoute.value.path).toBe("/chats/a/stickers/system");
      expect(view.find('section[aria-label="系统表情"]').exists()).toBe(true);
      expect(
        view.get('[aria-label="打开表情包"]').attributes("aria-expanded"),
      ).toBe("true");
    }
    async function expectClosed() {
      await flushPromises();
      expect(router.currentRoute.value.path).toBe("/chats/a");
      expect(view.find('[aria-label="表情面板"]').exists()).toBe(false);
      expect(
        view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
      ).toBe(expectedDraft);
    }
    await openPanel();
    await view.get('[aria-label="表情面板"]').trigger("pointerdown");
    await view.get(".conversation-title").trigger("click");
    expect(view.find('[aria-label="表情面板"]').exists()).toBe(true);
    const emojis = view.findAll("[data-sticker-id]").slice(0, 2);
    const expectedDraft = `前${emojis.map((emoji) => emoji.text()).join("")}后`;
    for (const emoji of emojis) {
      await emoji.trigger("click");
      await flushPromises();
      expect(router.currentRoute.value.path).toBe("/chats/a/stickers/system");
      expect(view.find('[aria-label="表情面板"]').exists()).toBe(true);
    }
    expect(input.element.value).toBe(expectedDraft);
    expect(focus).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(input.element);
    input.element.focus();
    await expectClosed();

    await openPanel();
    await view.get(".conversation-message-area").trigger("click");
    await expectClosed();
    expect(document.activeElement).not.toBe(input.element);
    await openPanel();
    await view.get('[aria-label="打开表情包"]').trigger("click");
    await expectClosed();
    await openPanel();
    await view.get('[aria-label="收起表情面板"]').trigger("click");
    await expectClosed();
    await openPanel();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
    await expectClosed();

    await openPanel();
    await router.push("/chats/b");
    await flushPromises();
    expect(view.find('[aria-label="表情面板"]').exists()).toBe(false);
    expect(input.element.isConnected).toBe(false);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("");
    expect(view.get(".message-content").text()).toContain("属于 b 的回复");
  });

  it.each([
    ["send", "resolve"],
    ["send", "reject"],
    ["retry", "resolve"],
    ["retry", "reject"],
    ["summary", "resolve"],
    ["summary", "reject"],
  ] as const)(
    "旧 %s 操作 %s 不污染新会话或解除新发送锁",
    async (operation, outcome) => {
      const oldRequest = deferred(),
        newRequest = deferred();
      if (operation === "retry") {
        vi.mocked(retryMessage).mockReturnValueOnce(oldRequest.promise);
        vi.mocked(sendMessage).mockReturnValueOnce(newRequest.promise);
      } else {
        vi.mocked(sendMessage)
          .mockReturnValueOnce(oldRequest.promise)
          .mockReturnValueOnce(newRequest.promise);
      }
      const { view, router } = await mounted();
      if (operation === "send") {
        await view.get('[aria-label="聊天消息"]').setValue("原会话的草稿");
        await view.get("form.composer").trigger("submit");
      } else if (operation === "retry") {
        await invokeMessageAction(view, "重新生成");
      } else {
        await view.get('[aria-label="总结聊天"]').trigger("click");
      }
      await router.push("/chats/b");
      await flushPromises();
      const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
      expect(input.element.disabled).toBe(false);
      await input.setValue("新会话的消息");
      await view.get("form.composer").trigger("submit");
      expect(input.element.disabled).toBe(false);
      const focus = vi.spyOn(input.element, "focus");
      const reads = vi.mocked(repository.messages).mock.calls.length;
      if (outcome === "resolve") oldRequest.resolve();
      else oldRequest.reject(new Error("原会话操作失败"));
      await flushPromises();
      expect(input.element.value).toBe("");
      expect(input.element.disabled).toBe(false);
      expect(view.find('[role="alert"]').exists()).toBe(false);
      expect(focus).not.toHaveBeenCalled();
      expect(repository.messages).toHaveBeenCalledTimes(reads);
      expect(stopGeneration).not.toHaveBeenCalled();
      expect(view.get(".message-content").text()).toContain("属于 b 的回复");
      newRequest.resolve();
      await flushPromises();
      expect(input.element.disabled).toBe(false);
      expect(focus).not.toHaveBeenCalled();
    },
  );

  it("切走再返回同一会话后，旧失败也不能覆盖新草稿", async () => {
    const oldRequest = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(oldRequest.promise);
    const { view, router } = await mounted();
    await view.get('[aria-label="聊天消息"]').setValue("旧内容");
    await view.get("form.composer").trigger("submit");
    await router.push("/chats/b");
    await flushPromises();
    await router.push("/chats/a");
    await flushPromises();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.setValue("返回后正在编辑的草稿");
    const focus = vi.spyOn(input.element, "focus");
    oldRequest.reject(new Error("旧请求失败"));
    await flushPromises();
    expect(input.element.value).toBe("返回后正在编辑的草稿");
    expect(view.find('[role="alert"]').exists()).toBe(false);
    expect(focus).not.toHaveBeenCalled();
  });
});

describe("聊天回复状态和下一条草稿", () => {
  const picture = (id: string): MessageAttachment => ({
    id,
    kind: "image",
    name: `${id}.png`,
    mimeType: "image/png",
    size: 10,
  });

  it("核心未接受消息就结束时不清除尚未保存的图片和后写草稿", async () => {
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    const { view } = await mounted();
    const media = view.getComponent(MediaComposer);
    media.vm.$emit("update:modelValue", [picture("not-accepted-image")]);
    await view.get('[aria-label="聊天消息"]').setValue("原始消息");
    await view.get("form.composer").trigger("submit");
    await view.get('[aria-label="聊天消息"]').setValue("当前正在编辑");
    request.resolve();
    await flushPromises();
    expect(
      media.props("modelValue").map((item: MessageAttachment) => item.id),
    ).toEqual(["not-accepted-image"]);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("当前正在编辑");
  });

  it("等待时隐藏空白占位，保留部分正文、回复状态和下一条输入", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "waiting",
        conversationId: "a",
        senderType: "assistant",
        content: "",
        status: "streaming",
        createdAt: 1,
      },
      {
        id: "failed",
        conversationId: "a",
        senderType: "assistant",
        content: "未完成的回复",
        status: "failed",
        errorMessage: "回复失败",
        createdAt: 2,
      },
      {
        id: "partial",
        conversationId: "a",
        senderType: "assistant",
        content: "已经到达的内容",
        status: "streaming",
        createdAt: 3,
      },
    ]);
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    const { view } = await mounted();
    expect(view.find("#message-waiting").exists()).toBe(false);
    expect(view.get("#message-failed").text()).toContain("未完成的回复");
    expect(view.get("#message-partial").text()).toContain("已经到达的内容");
    expect(view.find(".generating-dots").exists()).toBe(false);
    expect(view.text()).not.toContain("正在回复");
    await view.get('[aria-label="聊天消息"]').setValue("第一条");
    await view.get("form.composer").trigger("submit");
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    expect(input.element.disabled).toBe(false);
    expect(
      view.get<HTMLButtonElement>('[aria-label="发送消息"]').element.disabled,
    ).toBe(true);
    expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
    expect(view.find(".conversation-typing").exists()).toBe(false);
    await input.setValue("下一条正在写");
    await view.get("form.composer").trigger("submit");
    expect(sendMessage).toHaveBeenCalledTimes(1);
    request.resolve();
    await flushPromises();
    expect(input.element.value).toBe("下一条正在写");
    expect(
      view.get<HTMLButtonElement>('[aria-label="发送消息"]').element.disabled,
    ).toBe(false);
  });

  it("连续发送显示排队状态，前轮结束不清下条图文且始终隐藏停止按钮", async () => {
    const first = deferred(),
      second = deferred();
    vi.mocked(sendMessage)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { view } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    const media = view.getComponent(MediaComposer);
    await input.setValue("第一轮");
    await view.get("form.composer").trigger("submit");
    vi.mocked(sendMessage).mock.calls[0]?.[2]?.onAccepted?.();
    await flushPromises();
    await input.setValue("第二轮");
    input.element.setSelectionRange(3, 3);
    media.vm.$emit("emoji", "🌸");
    await flushPromises();
    expect(input.element.value).toBe("第二轮🌸");
    await view.get("form.composer").trigger("submit");
    expect(sendMessage).toHaveBeenCalledTimes(2);
    vi.mocked(sendMessage).mock.calls[1]?.[2]?.onAccepted?.();
    await flushPromises();
    expect(view.find(".conversation-typing").exists()).toBe(false);
    chatRuntime.active.a = {
      personaId: "persona",
      round: 1,
      calls: 1,
      tokens: 0,
      phase: "准备中",
    };
    await view.vm.$nextTick();
    const typing = view.get('.conversation-typing[role="status"]');
    expect(typing.text()).toBe("对方正在输入…");
    vi.useFakeTimers();
    delete chatRuntime.active.a;
    await view.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(50);
    expect(view.get(".conversation-typing").element).toBe(typing.element);
    chatRuntime.active.a = {
      personaId: "persona",
      round: 1,
      calls: 1,
      tokens: 0,
      phase: "正在回复",
    };
    await view.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(200);
    expect(view.get(".conversation-typing").element).toBe(typing.element);
    await input.setValue("第三轮的草稿");
    media.vm.$emit("update:modelValue", [picture("third-image")]);
    first.resolve();
    await flushPromises();
    expect(
      view.get('.conversation-typing[role="status"]').text(),
    ).not.toContain("待回复");
    expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
    expect(input.element.value).toBe("第三轮的草稿");
    expect(
      media.props("modelValue").map((item: MessageAttachment) => item.id),
    ).toEqual(["third-image"]);
    second.resolve();
    await flushPromises();
    delete chatRuntime.active.a;
    await view.vm.$nextTick();
    await vi.advanceTimersByTimeAsync(180);
    expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
      false,
    );
    expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
    expect(input.element.value).toBe("第三轮的草稿");
    expect(media.props("modelValue")).toHaveLength(1);
  });

  it("本地保存成功后立即移出本次图片，不等待回复或误清新图片和草稿", async () => {
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    const { view } = await mounted();
    const media = view.getComponent(MediaComposer);
    media.vm.$emit("update:modelValue", [picture("sent-image")]);
    await view.get('[aria-label="聊天消息"]').setValue("这张图片");
    await view.get("form.composer").trigger("submit");
    expect(media.props("modelValue")).toHaveLength(1);
    media.vm.$emit("update:modelValue", [
      ...media.props("modelValue"),
      picture("next-image"),
    ]);
    await view.get('[aria-label="聊天消息"]').setValue("下一张的说明");
    vi.mocked(sendMessage).mock.calls.at(-1)?.[2]?.onAccepted?.();
    await flushPromises();
    expect(
      media.props("modelValue").map((item: MessageAttachment) => item.id),
    ).toEqual(["next-image"]);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("下一张的说明");
    expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
    request.resolve();
    await flushPromises();
    expect(
      media.props("modelValue").map((item: MessageAttachment) => item.id),
    ).toEqual(["next-image"]);
  });

  it("发送途中移除再重新添加同一图片，成功确认不清掉新选择", async () => {
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    const { view } = await mounted();
    const media = view.getComponent(MediaComposer);
    media.vm.$emit("update:modelValue", [picture("same-image")]);
    await view.get("form.composer").trigger("submit");
    media.vm.$emit("update:modelValue", [picture("same-image")]);
    await flushPromises();
    vi.mocked(sendMessage).mock.calls.at(-1)?.[2]?.onAccepted?.();
    await flushPromises();
    expect(media.props("modelValue")).toHaveLength(1);
    request.resolve();
    await flushPromises();
    expect(media.props("modelValue")).toHaveLength(1);
  });

  it("本地未保存时保留图片和后写草稿，不覆盖用户继续编辑的内容", async () => {
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    const { view } = await mounted();
    const media = view.getComponent(MediaComposer);
    media.vm.$emit("update:modelValue", [picture("unsaved-image")]);
    await view.get('[aria-label="聊天消息"]').setValue("原说明");
    await view.get("form.composer").trigger("submit");
    await view.get('[aria-label="聊天消息"]').setValue("重新整理后的说明");
    request.reject(new Error("本地保存失败"));
    await flushPromises();
    expect(media.props("modelValue")).toHaveLength(1);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("重新整理后的说明");
    expect(view.find('[role="alert"]').exists()).toBe(true);
  });

  it.each(["IMAGE_UNSUPPORTED", "MEDIA_UNAVAILABLE", "INVALID_PARAMETER"])(
    "本地已保存后 %s 失败直接展示安全原因，保留下一条草稿",
    async (code) => {
      const request = deferred();
      vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
      const { view } = await mounted();
      await view.get('[aria-label="聊天消息"]').setValue("已发送的话");
      await view.get("form.composer").trigger("submit");
      vi.mocked(sendMessage).mock.calls.at(-1)?.[2]?.onAccepted?.();
      await view.get('[aria-label="聊天消息"]').setValue("新的草稿");
      const failure = new AppError(code);
      request.reject(failure);
      await flushPromises();
      expect(view.get('.reply-failure[role="alert"]').text()).toContain(
        "回复失败",
      );
      expect(view.get('.reply-failure[role="alert"] > span').text()).toBe(
        `回复失败。${failure.safeMessage}`,
      );
      expect(
        view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
      ).toBe("新的草稿");
      expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
    },
  );

  it("返回运行中的会话仍显示回复和排队状态，切到其他会话不携带状态", async () => {
    const live: Message[] = [
      {
        id: "prompt-one",
        conversationId: "a",
        senderType: "user",
        content: "第一条",
        status: "sent",
        createdAt: 2,
      },
      {
        id: "answer-one",
        conversationId: "a",
        senderType: "assistant",
        senderPersonaId: "persona",
        promptMessageId: "prompt-one",
        content: "",
        status: "streaming",
        createdAt: 3,
      },
      {
        id: "prompt-two",
        conversationId: "a",
        senderType: "user",
        content: "第二条",
        status: "sent",
        createdAt: 4,
      },
    ];
    vi.mocked(getLiveMessages).mockImplementation((id) =>
      id === "a" ? live : undefined,
    );
    vi.mocked(isConversationPending).mockImplementation((id) => id === "a");
    chatRuntime.active.a = {
      personaId: "persona",
      round: 1,
      calls: 1,
      tokens: 0,
      phase: "正在回复",
    };
    const { view, router } = await mounted();
    expect(view.get('.conversation-typing[role="status"]').text()).toBe(
      "对方正在输入…",
    );
    expect(view.find("#message-answer-one").exists()).toBe(false);
    await view.get('[aria-label="聊天消息"]').setValue("还可以继续发送");
    expect(
      view.get<HTMLButtonElement>('[aria-label="发送消息"]').element.disabled,
    ).toBe(false);
    await router.push("/chats/b");
    await flushPromises();
    expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
      false,
    );
    await router.push("/chats/a");
    await flushPromises();
    expect(view.get('.conversation-typing[role="status"]').text()).toBe(
      "对方正在输入…",
    );
  });

  it("空失败回复仅显示红色失败行，重试对应原消息且允许继续发送", async () => {
    const prompt: Message = {
      id: "failed-prompt",
      conversationId: "a",
      senderType: "user",
      content: "原问题",
      status: "sent",
      createdAt: 2,
    };
    const failed: Message = {
      id: "failed-answer",
      conversationId: "a",
      senderType: "assistant",
      senderPersonaId: "persona",
      promptMessageId: prompt.id,
      content: "",
      status: "failed",
      errorMessage: "服务连接失败",
      createdAt: 3,
    };
    vi.mocked(repository.messages).mockResolvedValue([prompt, failed]);
    const request = deferred();
    vi.mocked(retryMessage).mockReturnValueOnce(request.promise);
    const { view } = await mounted();
    expect(view.find("#message-failed-answer").exists()).toBe(false);
    expect(view.get('.reply-failure[role="alert"]').text()).toContain(
      "回复失败",
    );
    await view.get('[aria-label="聊天消息"]').setValue("下一条草稿");
    await view.get('[aria-label="重试失败消息"]').trigger("click");
    expect(retryMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      expect.objectContaining({ id: failed.id, promptMessageId: prompt.id }),
    );
    expect(view.find('.reply-failure[role="alert"]').exists()).toBe(false);
    expect(view.get('.conversation-typing[role="status"]').text()).toContain(
      "对方正在输入…",
    );
    expect(
      view.get<HTMLButtonElement>('[aria-label="发送消息"]').element.disabled,
    ).toBe(false);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("下一条草稿");
    vi.mocked(repository.messages).mockResolvedValue([
      prompt,
      failed,
      {
        ...failed,
        id: "retry-success",
        content: "成功",
        status: "sent",
        createdAt: 4,
      },
    ]);
    request.resolve();
    await flushPromises();
    expect(view.find('.reply-failure[role="alert"]').exists()).toBe(false);
    await vi.waitFor(() =>
      expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
        false,
      ),
    );
  });

  it("连续发送相同文字后启动回复失败，重试准确使用本次已接受消息 ID", async () => {
    const first = deferred(),
      second = deferred();
    vi.mocked(repository.messages).mockResolvedValue([]);
    vi.mocked(sendMessage)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { view } = await mounted();
    for (const promptId of ["first-identical", "second-identical"]) {
      await view.get('[aria-label="聊天消息"]').setValue("相同文字");
      await view.get("form.composer").trigger("submit");
      vi.mocked(sendMessage).mock.calls.at(-1)?.[2]?.onAccepted?.(promptId);
      await flushPromises();
    }
    const prompts: Message[] = ["first-identical", "second-identical"].map(
      (id, index) => ({
        id,
        conversationId: "a",
        senderType: "user",
        content: "相同文字",
        status: "sent",
        createdAt: index + 2,
      }),
    );
    vi.mocked(repository.messages).mockResolvedValue(prompts);
    first.resolve();
    second.reject(new AppError("CONFIGURATION"));
    await flushPromises();
    await view.get('[aria-label="重试失败消息"]').trigger("click");
    expect(sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "a" }),
      "相同文字",
      expect.objectContaining({ retry: true, retryUserId: "second-identical" }),
    );
    await flushPromises();
  });

  it("红色失败行重试时可继续发送，新问题不复用旧重试参数且旧失败不阻塞队列", async () => {
    const prompt: Message = {
      id: "old-prompt",
      conversationId: "a",
      senderType: "user",
      content: "旧问题",
      status: "sent",
      createdAt: 2,
    };
    const failure: Message = {
      id: "old-failure",
      conversationId: "a",
      senderType: "assistant",
      senderPersonaId: "persona",
      promptMessageId: prompt.id,
      content: "",
      status: "failed",
      errorCode: "TIMEOUT",
      createdAt: 3,
    };
    vi.mocked(repository.messages).mockResolvedValue([prompt, failure]);
    const retried = deferred(),
      next = deferred();
    vi.mocked(retryMessage).mockReturnValueOnce(retried.promise);
    vi.mocked(sendMessage).mockReturnValueOnce(next.promise);
    const { view } = await mounted();
    await view.get('[aria-label="重试失败消息"]').trigger("click");
    expect(retryMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "a" }),
      expect.objectContaining({ id: failure.id, promptMessageId: prompt.id }),
    );
    await view.get('[aria-label="聊天消息"]').setValue("重试时的新问题");
    await view.get("form.composer").trigger("submit");
    expect(sendMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "a" }),
      "重试时的新问题",
      expect.not.objectContaining({ retry: true }),
    );
    vi.mocked(sendMessage).mock.calls[0]?.[2]?.onAccepted?.();
    await view.get('[aria-label="聊天消息"]').setValue("继续编辑的第三条");
    retried.reject(new AppError("NETWORK"));
    await flushPromises();
    expect(view.find('.reply-failure[role="alert"]').exists()).toBe(false);
    await vi.waitFor(() =>
      expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
        false,
      ),
    );
    vi.mocked(repository.messages).mockResolvedValue([
      prompt,
      failure,
      {
        ...prompt,
        id: "new-prompt",
        content: "重试时的新问题",
        createdAt: 4,
      },
      {
        ...failure,
        id: "new-answer",
        promptMessageId: "new-prompt",
        content: "新问题已回答",
        status: "sent",
        createdAt: 5,
      },
    ]);
    next.resolve();
    await flushPromises();
    expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
      false,
    );
    expect(view.find('.reply-failure[role="alert"]').exists()).toBe(false);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("继续编辑的第三条");
    expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
  });

  it("发送失败重试使用原图文和提及，保留后写草稿与新图片", async () => {
    vi.mocked(sendMessage).mockRejectedValueOnce(new AppError("STORAGE"));
    const { view } = await mounted();
    const media = view.getComponent(MediaComposer);
    media.vm.$emit("update:modelValue", [picture("original")]);
    await view.get('[aria-label="聊天消息"]').setValue("原问题");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(view.get('.reply-failure[role="alert"]').text()).toContain(
      "发送失败",
    );
    await view
      .get('[aria-label="聊天消息"]')
      .setValue("重试时正在编辑的新草稿");
    media.vm.$emit("update:modelValue", [
      ...media.props("modelValue"),
      picture("next"),
    ]);
    const request = deferred();
    vi.mocked(sendMessage).mockReturnValueOnce(request.promise);
    await view.get('[aria-label="重试失败消息"]').trigger("click");
    expect(sendMessage).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: "a" }),
      "原问题",
      expect.objectContaining({
        attachments: [picture("original")],
        mentionPersonaIds: [],
      }),
    );
    vi.mocked(sendMessage).mock.calls.at(-1)?.[2]?.onAccepted?.();
    await flushPromises();
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("重试时正在编辑的新草稿");
    expect(
      media.props("modelValue").map((item: MessageAttachment) => item.id),
    ).toEqual(["next"]);
    expect(
      view.get<HTMLButtonElement>('[aria-label="发送消息"]').element.disabled,
    ).toBe(false);
    request.resolve();
    await flushPromises();
  });

  it("群聊失败保留发言者重试，后续同问题其他伙伴成功不掩盖该失败", async () => {
    const store = useWorkspaceStore();
    store.conversations[0] = {
      ...store.conversations[0]!,
      kind: "group",
      spaceId: "team",
      personaId: undefined,
    };
    store.spaces = [
      {
        id: "team",
        name: "讨论",
        description: "",
        icon: "群",
        color: "",
        groupPrompt: "",
        turnPolicy: "round_robin",
        maxRounds: 1,
        maxCalls: 2,
        createdAt: 1,
        updatedAt: 1,
      },
    ];
    store.members = [
      {
        spaceId: "team",
        personaId: "persona",
        sortOrder: 0,
        isModerator: true,
      },
    ];
    const failed: Message = {
      id: "group-failure",
      conversationId: "a",
      senderType: "assistant",
      senderPersonaId: "persona",
      promptMessageId: "group-prompt",
      content: "",
      status: "failed",
      createdAt: 3,
    };
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "group-prompt",
        conversationId: "a",
        senderType: "user",
        content: "群聊问题",
        status: "sent",
        createdAt: 2,
      },
      failed,
      {
        ...failed,
        id: "other-reply",
        senderPersonaId: "another",
        content: "另一个伙伴的回复",
        status: "sent",
        createdAt: 4,
      },
    ]);
    const { view } = await mounted();
    await view.get('[aria-label="重试失败消息"]').trigger("click");
    expect(retryMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "group", spaceId: "team" }),
      expect.objectContaining({ id: failed.id, senderPersonaId: "persona" }),
    );
    await flushPromises();
  });

  it.each(["CANCELLED", "INTERRUPTED"])(
    "%s 与实际失败分开展示且不产生空白气泡",
    async (code) => {
      vi.mocked(repository.messages).mockResolvedValue([
        {
          id: "interrupted-prompt",
          conversationId: "a",
          senderType: "user",
          content: "问题",
          status: "sent",
          createdAt: 2,
        },
        {
          id: "interrupted-answer",
          conversationId: "a",
          senderType: "assistant",
          senderPersonaId: "persona",
          promptMessageId: "interrupted-prompt",
          content: "",
          status: code === "CANCELLED" ? "cancelled" : "failed",
          errorCode: code,
          errorMessage: code,
          createdAt: 3,
        },
      ]);
      const { view } = await mounted();
      expect(view.find("#message-interrupted-answer").exists()).toBe(false);
      if (code === "CANCELLED")
        expect(view.find('[role="alert"]').exists()).toBe(false);
      else
        expect(view.get('.reply-failure[role="alert"]').text()).toContain(
          "回复已中断",
        );
    },
  );

  it("旧排队请求失败不会覆盖较新成功请求，也不显示成功媒体工具提示", async () => {
    const first = deferred(),
      second = deferred();
    vi.mocked(sendMessage)
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const { view } = await mounted();
    await view.get('[aria-label="聊天消息"]').setValue("较旧请求");
    await view.get("form.composer").trigger("submit");
    vi.mocked(sendMessage).mock.calls[0]?.[2]?.onAccepted?.();
    await flushPromises();
    await view.get('[aria-label="聊天消息"]').setValue("较新请求");
    await view.get("form.composer").trigger("submit");
    vi.mocked(sendMessage).mock.calls[1]?.[2]?.onAccepted?.();
    const mediaMessage: Message = {
      id: "media-hint",
      conversationId: "a",
      senderType: "assistant",
      content: "",
      status: "sent",
      createdAt: 6,
      toolExecutions: [
        {
          id: "media-tool",
          name: "send_media",
          label: "发送媒体",
          status: "success",
          startedAt: 6,
          summary: "已发送媒体",
        },
      ],
    };
    vi.mocked(repository.messages).mockResolvedValue([
      {
        id: "newer-prompt",
        conversationId: "a",
        senderType: "user",
        content: "较新请求",
        status: "sent",
        createdAt: 4,
      },
      {
        id: "newer-answer",
        conversationId: "a",
        senderType: "assistant",
        content: "新回答",
        promptMessageId: "newer-prompt",
        status: "sent",
        createdAt: 5,
      },
      mediaMessage,
    ]);
    first.reject(new AppError("NETWORK"));
    second.resolve();
    await flushPromises();
    expect(view.find('[role="alert"]').exists()).toBe(false);
    expect(view.find("#message-media-hint").exists()).toBe(false);
    expect(view.text()).not.toContain("已发送媒体");
    expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
      false,
    );
  });
});
