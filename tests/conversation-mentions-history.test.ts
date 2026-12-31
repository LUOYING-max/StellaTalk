import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOMWrapper,
  flushPromises,
  mount,
  type VueWrapper,
} from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import ConversationView from "../src/views/chat/ConversationView.vue";
import SystemStickersView from "../src/views/chat/stickers/SystemStickersView.vue";
import MyStickersView from "../src/views/chat/stickers/MyStickersView.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { repository } from "../src/data/repositories";
import {
  chatRuntime,
  getEphemeralMessages,
  getLiveMessages,
  sendMessage,
} from "../src/core/network/chat";
import type { Message, Persona } from "../src/data/models";

async function pointer(
  target: { element: Element },
  name: string,
  options: MouseEventInit = {},
) {
  target.element.dispatchEvent(
    new MouseEvent(name, { bubbles: true, ...options }),
  );
  await wrapper?.vm.$nextTick();
}

vi.mock("element-plus", () => ({ ElMessageBox: { confirm: vi.fn() } }));
vi.mock("../src/core/network/chat", async () => {
  const { reactive } = await import("vue");
  const runtime = reactive({
    active: {} as Record<string, unknown>,
    revision: 0,
  });
  return {
    chatRuntime: runtime,
    isConversationPending: vi.fn((id: string) => !!runtime.active[id]),
    getReplyBatch: vi.fn(() => undefined),
    noteConversationInput: vi.fn(),
    replyNow: vi.fn(),
    getLiveMessages: vi.fn(),
    getEphemeralMessages: vi.fn(() => []),
    sendMessage: vi.fn(),
    retryMessage: vi.fn(),
    stopGeneration: vi.fn(),
    skipCurrent: vi.fn(),
  };
});

function person(id: string, name: string): Persona {
  return {
    id,
    name,
    avatar: name[0]!,
    description: `${name}的人物卡`,
    systemPrompt: "简洁回复",
    connectionId: "connection",
    model: "test",
    temperature: 0.7,
    maxOutputTokens: 1024,
    memoryEnabled: true,
    createdAt: 1,
    updatedAt: 1,
  };
}
function message(
  id: string,
  content = "可供引用的回复",
  conversationId = "a",
  createdAt = 1,
): Message {
  return {
    id,
    conversationId,
    senderType: "assistant",
    senderPersonaId: "one",
    content,
    status: "sent",
    createdAt,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
let wrapper: VueWrapper | undefined;
beforeEach(() => {
  vi.clearAllMocks();
  chatRuntime.active = {};
  chatRuntime.revision = 0;
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  store.settings.enterToSend = true;
  store.conversations = ["a", "b"].map((id) => ({
    id,
    kind: "private",
    personaId: "one",
    title: `会话 ${id}`,
    unread: true,
    createdAt: 1,
    lastMessageAt: 1,
  }));
  store.personas = [person("one", "林舟"), person("two", "小禾")];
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
  vi.spyOn(repository, "messages").mockImplementation(async (id) => [
    message(`latest-${id}`, `属于 ${id} 的回复`, id),
  ]);
  vi.spyOn(repository, "searchMessages").mockResolvedValue([]);
  vi.spyOn(repository, "messagesAround").mockResolvedValue([]);
  vi.mocked(getLiveMessages).mockReturnValue(undefined);
  vi.mocked(getEphemeralMessages).mockReturnValue([]);
  vi.mocked(sendMessage).mockResolvedValue(undefined);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
});
function group(policy: "mention" | "round_robin" = "mention") {
  const store = useWorkspaceStore();
  store.conversations[0] = {
    ...store.conversations[0]!,
    kind: "group",
    personaId: undefined,
    spaceId: "group",
  };
  store.spaces = [
    {
      id: "group",
      name: "伙伴群",
      icon: "🌸",
      color: "#ff00aa",
      description: "",
      groupPrompt: "",
      turnPolicy: policy,
      maxRounds: 1,
      maxCalls: 4,
      maxOutputTokens: 4096,
      createdAt: 1,
      updatedAt: 1,
    },
  ];
  store.members = [
    { spaceId: "group", personaId: "one", sortOrder: 0, isModerator: false },
    { spaceId: "group", personaId: "two", sortOrder: 1, isModerator: false },
  ];
}
async function mounted(path = "/chats/a") {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats", component: { template: "<div />" } },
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
      { path: "/settings/:tab", component: { template: "<div />" } },
      { path: "/spaces/:id/edit", component: { template: "<div />" } },
    ],
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(
    { template: "<RouterView />" },
    {
      attachTo: document.body,
      global: { plugins: [router] },
    },
  );
  await flushPromises();
  return { view: wrapper, router };
}
async function type(view: VueWrapper, value: string, cursor = value.length) {
  const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
  await input.setValue(value);
  input.element.setSelectionRange(cursor, cursor);
  await input.trigger("input");
  return input;
}
async function invokeMessageAction(view: VueWrapper, action: string) {
  await view.get(".message-body").trigger("keydown", { key: "ContextMenu" });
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
async function openHistory(view: VueWrapper) {
  await view.getComponent(ConversationView).vm.$router.push({
    path: view.getComponent(ConversationView).vm.$route.path,
    query: { action: "history" },
  });
  await flushPromises();
  return view.get('[role="dialog"][aria-label="聊天记录"]');
}

describe("人物卡提及", () => {
  it.each([
    { section: "system", label: "系统表情" },
    { section: "mine", label: "我的表情" },
  ])(
    "直接进入 $section 表情路由时不自动聚焦或关闭面板",
    async ({ section, label }) => {
      vi.spyOn(repository, "stickers").mockResolvedValue([]);
      const focus = vi.spyOn(HTMLTextAreaElement.prototype, "focus");
      const path = `/chats/a/stickers/${section}`;
      const { view, router } = await mounted(path);
      expect(router.currentRoute.value.path).toBe(path);
      expect(router.currentRoute.value.meta.stickerPanel).toBe(section);
      expect(view.find(`section[aria-label="${label}"]`).exists()).toBe(true);
      expect(focus).not.toHaveBeenCalled();
      expect(document.activeElement).not.toBe(
        view.get('[aria-label="聊天消息"]').element,
      );
    },
  );

  it("引用纯数字文件名表情后发送使用不含文件名的诚实摘要", async () => {
    const filename = "12345678901234567890";
    vi.spyOn(repository, "messages").mockResolvedValue([
      {
        ...message("numeric-sticker", ""),
        attachments: [
          {
            id: "numeric-sticker-media",
            kind: "sticker",
            name: filename,
            mimeType: "image/png",
            size: 20,
            width: 40,
            height: 40,
          },
        ],
      },
    ]);
    vi.spyOn(repository, "getMedia").mockResolvedValue(undefined);
    const { view } = await mounted();
    window.getSelection()?.removeAllRanges();
    await invokeMessageAction(view, "引用");
    expect(view.get('[aria-label="正在引用"] p').text()).toBe(
      "[表情；引用摘要不含图片内容]",
    );
    await type(view, "这是什么意思？");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    const reply = vi.mocked(sendMessage).mock.calls[0]?.[2]?.replyTo;
    expect(reply).toMatchObject({
      messageId: "numeric-sticker",
      content: "[表情；引用摘要不含图片内容]",
    });
    expect(reply?.content).not.toContain(filename);
    expect(reply?.content).not.toMatch(/\d/);
  });

  it("私聊在光标位置替换@查询，保留其余草稿与引用，取消不改正文", async () => {
    const { view } = await mounted();
    await invokeMessageAction(view, "引用");
    const input = await type(view, "开头 @结尾", 4);
    expect(view.findAll('.mention-picker [role="option"]')).toHaveLength(1);
    expect(view.get('.mention-picker [role="option"]').text()).toContain(
      "林舟的人物卡",
    );
    await view.get('[aria-label="取消提及选择"]').trigger("click");
    expect(input.element.value).toBe("开头 @结尾");
    expect(view.get('[aria-label="正在引用"]').text()).toContain(
      "属于 a 的回复",
    );
    await input.trigger("input");
    await view.get('.mention-picker [role="option"]').trigger("click");
    await flushPromises();
    expect(input.element.value).toBe("开头 @林舟 结尾");
    expect(input.element.selectionStart).toBe(7);
    expect(document.activeElement).toBe(input.element);
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      "开头 @林舟 结尾",
      expect.objectContaining({
        mentionPersonaIds: ["one"],
        replyTo: expect.objectContaining({ messageId: "latest-a" }),
      }),
    );
  });

  it("群聊仅用@人物卡多选且不显示旧选择器，未点名时不会默认选第一人", async () => {
    group();
    const { view } = await mounted();
    expect(view.find('[aria-label="选择发言伙伴"]').exists()).toBe(false);
    expect(view.find(".composer-options select").exists()).toBe(false);
    await type(view, "大家好");
    await view.get("form.composer").trigger("submit");
    expect(sendMessage).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("请选择发言 AI");
    await type(view, "请 @");
    await view.findAll('.mention-picker [role="option"]')[0]!.trigger("click");
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("请 @林舟 ");
    await type(view, "请 @林舟 @");
    await view.findAll('.mention-picker [role="option"]')[1]!.trigger("click");
    expect(view.find('[aria-label="选择发言伙伴"]').exists()).toBe(false);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("请 @林舟 @小禾 ");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(sendMessage).toHaveBeenLastCalledWith(
      expect.anything(),
      "请 @林舟 @小禾",
      expect.objectContaining({ mentionPersonaIds: ["one", "two"] }),
    );
  });

  it("删除已插入的姓名会移除其点名ID，手填同名文本不会冒充选择", async () => {
    group();
    const { view } = await mounted();
    await type(view, "@");
    await view.findAll('.mention-picker [role="option"]')[0]!.trigger("click");
    await type(view, "普通消息");
    await type(view, "@林舟 普通消息");
    await view.get("form.composer").trigger("submit");
    expect(sendMessage).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("请选择发言 AI");
  });

  it("同名伙伴按实际编辑位置移除提及，不将保留的文本错配到另一个人", async () => {
    group("round_robin");
    useWorkspaceStore().personas[1]!.name = "林舟";
    const { view } = await mounted();
    await type(view, "@");
    await view.findAll('.mention-picker [role="option"]')[0]!.trigger("click");
    await type(view, "@林舟 @");
    await view.findAll('.mention-picker [role="option"]')[1]!.trigger("click");
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    input.element.setSelectionRange(0, 4);
    await input.trigger("beforeinput", { inputType: "deleteContentBackward" });
    input.element.value = "@林舟 ";
    input.element.setSelectionRange(0, 0);
    await input.trigger("input");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(sendMessage).toHaveBeenLastCalledWith(
      expect.anything(),
      "@林舟",
      expect.objectContaining({ mentionPersonaIds: ["two"] }),
    );
  });

  it("输入法确认不会发送，方向键和Enter选择卡片，Escape保留草稿", async () => {
    group("round_robin");
    const { view } = await mounted();
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    await input.trigger("compositionstart");
    await input.setValue("@");
    await input.trigger("keydown", {
      key: "Enter",
      isComposing: true,
      keyCode: 229,
    });
    expect(view.find(".mention-picker").exists()).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
    await input.trigger("compositionend");
    await flushPromises();
    await input.trigger("keydown", { key: "ArrowDown" });
    expect(
      view.findAll('.mention-picker [role="option"]')[1]!.classes(),
    ).toContain("active");
    await input.trigger("keydown", { key: "Enter" });
    expect(input.element.value).toBe("@小禾 ");
    expect(sendMessage).not.toHaveBeenCalled();
    await type(view, "@小禾 @");
    await input.trigger("keydown", { key: "Escape" });
    expect(view.find(".mention-picker").exists()).toBe(false);
    expect(input.element.value).toBe("@小禾 @");
  });

  it("群聊长按直接提及该头像成员，保留光标和引用且不弹人物卡", async () => {
    group();
    vi.spyOn(repository, "messages").mockResolvedValue([
      { ...message("second-reply"), senderPersonaId: "two" },
    ]);
    const { view } = await mounted();
    vi.useFakeTimers();
    await invokeMessageAction(view, "引用");
    const input = await type(view, "前后", 1);
    const avatar = view.get(".mention-avatar");
    await pointer(avatar, "pointerdown", {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await vi.advanceTimersByTimeAsync(510);
    await pointer(avatar, "pointerup");
    expect(view.find(".mention-picker").exists()).toBe(false);
    expect(input.element.value).toBe("前@小禾 后");
    expect(input.element.selectionStart).toBe(5);
    expect(document.activeElement).toBe(input.element);
    expect(view.find('[aria-label="正在引用"]').exists()).toBe(true);
    // 移动端长按后产生的 contextmenu 不能再重复插入一次。
    await avatar.trigger("contextmenu");
    expect(input.element.value).toBe("前@小禾 后");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ id: "a" }),
      "前@小禾 后",
      expect.objectContaining({
        mentionPersonaIds: ["two"],
        replyTo: expect.objectContaining({ messageId: "second-reply" }),
      }),
    );
  });

  it("群聊取消长按不改草稿，输入@仍打开人物选择卡", async () => {
    group("round_robin");
    const { view, router } = await mounted();
    vi.useFakeTimers();
    const input = await type(view, "保留草稿");
    const avatar = view.get(".mention-avatar");
    for (const cancellation of ["move", "scroll", "up"]) {
      await pointer(avatar, "pointerdown", {
        button: 0,
        clientX: 10,
        clientY: 10,
      });
      if (cancellation === "move")
        await pointer(avatar, "pointermove", { clientX: 10, clientY: 35 });
      else if (cancellation === "scroll")
        await view.get(".messages-scroll").trigger("scroll");
      else await pointer(avatar, "pointerup");
      await vi.advanceTimersByTimeAsync(510);
      expect(view.find(".mention-picker").exists()).toBe(false);
      expect(input.element.value).toBe("保留草稿");
    }
    await type(view, "保留草稿 @");
    expect(view.findAll('.mention-picker [role="option"]')).toHaveLength(2);
    await view.findAll('.mention-picker [role="option"]')[1]!.trigger("click");
    expect(input.element.value).toBe("保留草稿 @小禾 ");
    await pointer(avatar, "pointerdown", {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await router.push("/chats/b");
    await vi.advanceTimersByTimeAsync(510);
    expect(view.find(".mention-picker").exists()).toBe(false);
    expect(input.element.isConnected).toBe(false);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("");
  });

  it("私聊长按头像打开卡片，触屏移动、滚动、松手和切换会话取消未触发长按", async () => {
    const { view, router } = await mounted();
    vi.useFakeTimers();
    const avatar = view.get(".mention-avatar");
    await type(view, "保留草稿");
    await pointer(avatar, "pointerdown", {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await pointer(avatar, "pointermove", { clientX: 10, clientY: 35 });
    await vi.advanceTimersByTimeAsync(510);
    expect(view.find(".mention-picker").exists()).toBe(false);
    await pointer(avatar, "pointerdown", {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await view.get(".messages-scroll").trigger("scroll");
    await vi.advanceTimersByTimeAsync(510);
    expect(view.find(".mention-picker").exists()).toBe(false);
    await pointer(avatar, "pointerdown", {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await pointer(avatar, "pointerup");
    await vi.advanceTimersByTimeAsync(510);
    expect(view.find(".mention-picker").exists()).toBe(false);
    await pointer(avatar, "pointerdown", {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await vi.advanceTimersByTimeAsync(510);
    expect(view.find(".mention-picker").exists()).toBe(true);
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("保留草稿");
    await avatar.trigger("keydown", { key: "Escape" });
    expect(view.find(".mention-picker").exists()).toBe(false);
    expect(document.activeElement).toBe(
      view.get('[aria-label="聊天消息"]').element,
    );
    await pointer(avatar, "pointerdown", {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    await router.push("/chats/b");
    await vi.advanceTimersByTimeAsync(510);
    expect(view.find(".mention-picker").exists()).toBe(false);
  });

  it("发送前失败恢复完整草稿、多个提及ID与引用，旧卡片不污染切换后的会话", async () => {
    group("round_robin");
    vi.mocked(sendMessage).mockRejectedValueOnce(new Error("配置不可用"));
    const { view, router } = await mounted();
    await invokeMessageAction(view, "引用");
    await type(view, "@");
    await view.findAll('.mention-picker [role="option"]')[0]!.trigger("click");
    await type(view, "@林舟 @");
    const oldChoice = view.findAll('.mention-picker [role="option"]')[1]!
      .element as HTMLButtonElement;
    await view.findAll('.mention-picker [role="option"]')[1]!.trigger("click");
    await view.get("form.composer").trigger("submit");
    await flushPromises();
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("@林舟 @小禾 ");
    expect(view.find('[aria-label="正在引用"]').exists()).toBe(true);
    await router.push("/chats/b");
    await flushPromises();
    oldChoice.click();
    await flushPromises();
    expect(
      view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
    ).toBe("");
  });

  it("群头部和空状态显示群自定义头像，进入会话兜底清除未读一次", async () => {
    group();
    vi.mocked(repository.messages).mockResolvedValue([]);
    const { view } = await mounted();
    expect(view.get(".conversation-header .user-avatar").text()).toBe("🌸");
    expect(view.get(".conversation-empty .user-avatar").text()).toBe("🌸");
    expect(repository.markConversationRead).toHaveBeenCalledExactlyOnceWith(
      "a",
      1,
      0,
    );
    expect(useWorkspaceStore().conversations[0]!.unread).toBe(false);
  });
});

describe("聊天记录搜索与定位", () => {
  it("默认隐藏缓存用量，仅在开发调试入口显示已报告字段", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      {
        ...message("cache-usage", "带缓存用量的回复"),
        promptTokens: 80,
        completionTokens: 3,
        promptCacheHitTokens: 0,
      },
      message("old-reply", "历史回复", "a", 2),
      {
        ...message("failed-reply", "未完成回复", "a", 3),
        status: "failed",
        promptCacheHitTokens: 50,
      },
    ]);
    const { view, router } = await mounted();
    expect(view.find(".message-cache-tokens").exists()).toBe(false);
    expect(view.find("#message-cache-usage .message-tools").exists()).toBe(
      false,
    );
    await router.replace("/chats/a?debugCacheUsage=1");
    await flushPromises();
    const usage = view.get("#message-cache-usage .message-cache-tokens");
    expect(usage.text()).toContain("输入 80");
    expect(usage.text()).toContain("缓存命中 0");
    expect(usage.text()).toContain("输出 3");
    expect(usage.text()).not.toContain("未命中");
    expect(view.find("#message-old-reply .message-cache-tokens").exists()).toBe(
      false,
    );
    expect(
      view.find("#message-failed-reply .message-cache-tokens").exists(),
    ).toBe(false);
    await router.replace("/chats/a");
    await flushPromises();
    expect(view.find(".message-cache-tokens").exists()).toBe(false);
  });

  it.each([false, true])(
    "隐藏任务输入不显示用户头像和气泡或历史结果，保留人工消息和AI回复（实时：%s）",
    async (live) => {
      const prompt: Message = {
        ...message("task-prompt", "仅供模型执行的任务提示", "a", 2),
        senderType: "user",
        senderPersonaId: undefined,
        hidden: true,
      };
      const manual: Message = {
        ...message("manual", "真正的人工消息", "a", 1),
        senderType: "user",
        senderPersonaId: undefined,
      };
      const reply = message("task-reply", "定时任务的AI回复", "a", 3);
      const records = [manual, prompt, reply];
      vi.mocked(repository.messages).mockResolvedValue(records);
      vi.mocked(repository.searchMessages).mockResolvedValue(records);
      vi.mocked(getEphemeralMessages).mockReturnValue([prompt]);
      if (live) vi.mocked(getLiveMessages).mockReturnValue(records);
      const { view } = await mounted();
      expect(view.find("#message-task-prompt").exists()).toBe(false);
      expect(view.findAll(".message-user")).toHaveLength(1);
      expect(view.get("#message-manual").text()).toContain("真正的人工消息");
      expect(view.get("#message-task-reply").text()).toContain(
        "定时任务的AI回复",
      );
      expect(view.findAll(".self-avatar")).toHaveLength(1);
      await openHistory(view);
      expect(view.findAll(".history-result")).toHaveLength(2);
      expect(
        view.find('.history-result[data-message-id="task-prompt"]').exists(),
      ).toBe(false);
      expect(
        view.find('.history-result[data-message-id="task-reply"]').exists(),
      ).toBe(true);
    },
  );

  it("头部精简为聊天信息入口，历史仍可搜索当前会话的全部记录", async () => {
    const { view } = await mounted();
    expect(
      view.find('.conversation-header [aria-label="搜索聊天记录"]').exists(),
    ).toBe(false);
    const dialog = await openHistory(view);
    expect(
      dialog.get('input[aria-label="搜索聊天记录"]').attributes("placeholder"),
    ).toBe("搜索本会话全部聊天记录中的关键词");
    expect(repository.searchMessages).toHaveBeenLastCalledWith(
      "a",
      "",
      undefined,
      50,
    );
    expect(document.activeElement).toBe(
      dialog.get('input[aria-label="搜索聊天记录"]').element,
    );
  });

  it("定位后继续查找保留关键词，切换会话后清空关键词", async () => {
    const old = message("retained-hit", "保留关键词对应的旧记录");
    vi.mocked(repository.searchMessages).mockImplementation(
      async (_id, keyword) => (keyword === "保留关键词" ? [old] : []),
    );
    vi.mocked(repository.messagesAround).mockResolvedValue([old]);
    const { view, router } = await mounted();
    await openHistory(view);
    await view.get('input[aria-label="搜索聊天记录"]').setValue("保留关键词");
    await flushPromises();
    await view
      .get('.history-result[data-message-id="retained-hit"]')
      .trigger("click");
    await flushPromises();
    expect(view.find(".history-dialog").exists()).toBe(false);
    const locationBar = view.get(".history-location-bar");
    expect(
      locationBar.findAll("button").map((button) => button.text()),
    ).toEqual(["继续查找", "返回最新消息"]);
    await locationBar.findAll("button")[0]!.trigger("click");
    await flushPromises();
    expect(
      view.get<HTMLInputElement>('input[aria-label="搜索聊天记录"]').element
        .value,
    ).toBe("保留关键词");
    expect(repository.searchMessages).toHaveBeenLastCalledWith(
      "a",
      "保留关键词",
      undefined,
      50,
    );
    await router.push("/chats/b");
    await flushPromises();
    await openHistory(view);
    expect(
      view.get<HTMLInputElement>('input[aria-label="搜索聊天记录"]').element
        .value,
    ).toBe("");
    expect(repository.searchMessages).toHaveBeenLastCalledWith(
      "b",
      "",
      undefined,
      50,
    );
  });

  it("定位尚未完成时换词会取消旧定位，不关闭当前搜索或跳转旧消息", async () => {
    const around = deferred<Message[]>();
    const old = message("stale-hit", "原关键词");
    const fresh = message("fresh-hit", "新的关键词");
    vi.mocked(repository.searchMessages).mockImplementation(
      async (_id, keyword) =>
        keyword === "原关键词"
          ? [old]
          : keyword === "新的关键词"
            ? [fresh]
            : [],
    );
    vi.mocked(repository.messagesAround).mockReturnValueOnce(around.promise);
    const { view } = await mounted();
    await openHistory(view);
    await view.get('input[aria-label="搜索聊天记录"]').setValue("原关键词");
    await flushPromises();
    await view
      .get('.history-result[data-message-id="stale-hit"]')
      .trigger("click");
    expect(view.text()).toContain("正在定位原消息");
    await view.get('input[aria-label="搜索聊天记录"]').setValue("新的关键词");
    await flushPromises();
    around.resolve([old]);
    await flushPromises();
    expect(view.find(".history-dialog").exists()).toBe(true);
    expect(
      view.find('.history-result[data-message-id="fresh-hit"]').exists(),
    ).toBe(true);
    expect(view.find("#message-stale-hit").exists()).toBe(false);
    expect(view.find(".history-location-bar").exists()).toBe(false);
    expect(view.text()).not.toContain("正在定位原消息");
  });

  it("超过普通摘要长度的关键词仍完整显示并高亮", async () => {
    const keyword = "长关键词".repeat(60);
    vi.mocked(repository.searchMessages).mockImplementation(
      async (_id, query) =>
        query === keyword
          ? [
              message(
                "long-match",
                `${"前文".repeat(40)}${keyword}${"后文".repeat(40)}`,
              ),
            ]
          : [],
    );
    const { view } = await mounted();
    await openHistory(view);
    await view.get('input[aria-label="搜索聊天记录"]').setValue(keyword);
    await flushPromises();
    expect(
      view.get('.history-result[data-message-id="long-match"] mark').text(),
    ).toBe(keyword);
  });

  it("返回最新消息在异步读取期间发生旧滚动事件后仍明确滚到底部", async () => {
    const old = message("old-scroll", "早期记录");
    vi.mocked(repository.searchMessages).mockResolvedValue([old]);
    vi.mocked(repository.messagesAround).mockResolvedValue([old]);
    const { view } = await mounted();
    await openHistory(view);
    await view
      .get('.history-result[data-message-id="old-scroll"]')
      .trigger("click");
    await flushPromises();
    const scroller = view.get<HTMLElement>(".messages-scroll");
    Object.defineProperty(scroller.element, "scrollHeight", {
      configurable: true,
      value: 1400,
    });
    Object.defineProperty(scroller.element, "clientHeight", {
      configurable: true,
      value: 400,
    });
    const scrollTo = vi.fn();
    Object.defineProperty(scroller.element, "scrollTo", {
      configurable: true,
      value: scrollTo,
    });
    scroller.element.scrollTop = 180;
    const latest = deferred<Message[]>();
    vi.mocked(repository.messages).mockReturnValueOnce(latest.promise);
    await view
      .findAll("button")
      .find((button) => button.text() === "返回最新消息")!
      .trigger("click");
    expect(scrollTo).toHaveBeenCalledWith({ top: 180, behavior: "instant" });
    scroller.element.scrollTop = 200;
    await scroller.trigger("scroll");
    latest.resolve([message("latest-scroll", "最新一条", "a", 100)]);
    await flushPromises();
    expect(view.find("#message-latest-scroll").exists()).toBe(true);
    expect(view.find(".message-found").exists()).toBe(false);
    expect(scroller.element.scrollTop).toBe(1400);
  });

  it("搜索全部历史并按ID载入上下文，重复文本只高亮被选择的原消息", async () => {
    const old = message("old-001", "重复关键词", "a", 1);
    const duplicate = message("old-002", "重复关键词", "a", 2);
    vi.mocked(repository.searchMessages).mockImplementation(
      async (_id, keyword) => (keyword ? [old, duplicate] : []),
    );
    vi.mocked(repository.messagesAround).mockResolvedValue([
      old,
      duplicate,
      message("after", "后续上下文", "a", 3),
    ]);
    const { view } = await mounted();
    await openHistory(view);
    await view.get('input[aria-label="搜索聊天记录"]').setValue("关键词");
    await flushPromises();
    expect(repository.searchMessages).toHaveBeenLastCalledWith(
      "a",
      "关键词",
      undefined,
      50,
    );
    await view
      .get('.history-result[data-message-id="old-001"]')
      .trigger("click");
    await flushPromises();
    expect(repository.messagesAround).toHaveBeenCalledWith("a", "old-001", 25);
    expect(view.find('[role="dialog"][aria-label="聊天记录"]').exists()).toBe(
      false,
    );
    expect(view.get("#message-old-001").classes()).toContain("message-found");
    expect(view.get("#message-old-002").classes()).not.toContain(
      "message-found",
    );
    expect(view.text()).toContain("后续上下文");
    expect(view.text()).toContain("返回最新消息");
    const scroller = view.get<HTMLElement>(".messages-scroll");
    scroller.element.scrollTop = 140;
    vi.mocked(getLiveMessages).mockReturnValue([
      message("stream-new", "直播更新", "a", 100),
    ]);
    chatRuntime.revision++;
    await flushPromises();
    expect(view.get("#message-old-001").classes()).toContain("message-found");
    expect(view.text()).toContain("直播更新");
    expect(scroller.element.scrollTop).toBe(140);
  });

  it("关键词安全高亮、无结果和清搜索都保留文本语义", async () => {
    const literal = "<img src=x onerror=alert(1)>";
    vi.mocked(repository.searchMessages).mockImplementation(
      async (_id, keyword) =>
        keyword === literal ? [message("literal", `前文 ${literal} 后文`)] : [],
    );
    const { view } = await mounted();
    await openHistory(view);
    expect(document.activeElement).toBe(
      view.get('input[aria-label="搜索聊天记录"]').element,
    );
    await view.get('input[aria-label="搜索聊天记录"]').setValue(literal);
    await flushPromises();
    expect(view.get(".history-result mark").text()).toBe(literal);
    expect(view.find(".history-result img").exists()).toBe(false);
    await view.get('input[aria-label="搜索聊天记录"]').setValue("不存在");
    await flushPromises();
    expect(view.get(".history-empty").text()).toContain("没有找到");
    await view.get('[aria-label="清除记录搜索"]').trigger("click");
    await flushPromises();
    expect(repository.searchMessages).toHaveBeenLastCalledWith(
      "a",
      "",
      undefined,
      50,
    );
    expect(view.get(".history-empty").text()).toBe("暂无聊天记录");
  });

  it("分页使用数据库命中游标，合并本会话未落盘消息且排除其它会话", async () => {
    const page = Array.from({ length: 50 }, (_, index) =>
      message(`hit-${index}`, "命中", "a", index + 10),
    );
    vi.mocked(repository.searchMessages)
      .mockResolvedValueOnce(page)
      .mockResolvedValueOnce([message("older", "更早命中", "a", 5)]);
    vi.mocked(getLiveMessages).mockReturnValue([
      message("local-old", "未落盘命中", "a", 1),
      message("foreign", "其它会话", "b", 2),
    ]);
    const { view } = await mounted();
    await openHistory(view);
    expect(
      view.find('.history-result[data-message-id="local-old"]').exists(),
    ).toBe(true);
    expect(
      view.find('.history-result[data-message-id="foreign"]').exists(),
    ).toBe(false);
    await view.get(".history-more").trigger("click");
    await flushPromises();
    expect(repository.searchMessages).toHaveBeenLastCalledWith(
      "a",
      "",
      { id: "hit-0", createdAt: 10 },
      50,
    );
    expect(view.find('.history-result[data-message-id="older"]').exists()).toBe(
      true,
    );
  });

  it("旧关键词和跨会话异步结果不能覆盖当前搜索或新会话", async () => {
    const oldSearch = deferred<Message[]>();
    vi.mocked(repository.searchMessages).mockImplementation(
      async (_id, keyword) =>
        keyword === "旧"
          ? oldSearch.promise
          : keyword === "新"
            ? [message("new-hit", "新的命中")]
            : [],
    );
    const { view, router } = await mounted();
    await openHistory(view);
    await view.get('input[aria-label="搜索聊天记录"]').setValue("旧");
    await view.get('input[aria-label="搜索聊天记录"]').setValue("新");
    await flushPromises();
    oldSearch.resolve([message("old-hit", "旧的命中")]);
    await flushPromises();
    expect(
      view.find('.history-result[data-message-id="new-hit"]').exists(),
    ).toBe(true);
    expect(
      view.find('.history-result[data-message-id="old-hit"]').exists(),
    ).toBe(false);
    const around = deferred<Message[]>();
    vi.mocked(repository.messagesAround).mockReturnValueOnce(around.promise);
    await view
      .get('.history-result[data-message-id="new-hit"]')
      .trigger("click");
    await router.push("/chats/b");
    around.resolve([message("new-hit", "旧会话的定位结果")]);
    await flushPromises();
    expect(view.text()).toContain("属于 b 的回复");
    expect(view.text()).not.toContain("旧会话的定位结果");
    expect(view.find(".history-dialog").exists()).toBe(false);
  });

  it("关闭历史界面合并仅当前会话的实时与临时消息", async () => {
    const { view } = await mounted();
    await openHistory(view);
    vi.mocked(getLiveMessages).mockReturnValue([
      message("live-a", "实时回复"),
      message("live-b", "不应出现", "b"),
    ]);
    vi.mocked(getEphemeralMessages).mockReturnValue([
      message("temp-a", "历史关闭时未落盘消息"),
    ]);
    await view
      .get('[role="dialog"][aria-label="聊天记录"]')
      .trigger("keydown", { key: "Escape" });
    expect(view.text()).toContain("实时回复");
    expect(view.text()).toContain("历史关闭时未落盘消息");
    expect(view.text()).not.toContain("不应出现");
  });

  it("关闭历史取消待完成定位，跨会话的待完成搜索也不能重新出现", async () => {
    const around = deferred<Message[]>();
    vi.mocked(repository.searchMessages).mockResolvedValue([
      message("pending", "待定位"),
    ]);
    vi.mocked(repository.messagesAround).mockReturnValueOnce(around.promise);
    const { view, router } = await mounted();
    await openHistory(view);
    await view
      .get('.history-result[data-message-id="pending"]')
      .trigger("click");
    await view.get('[aria-label="关闭聊天记录"]').trigger("click");
    around.resolve([message("pending", "取消后的旧定位")]);
    await flushPromises();
    expect(view.find("#message-pending").exists()).toBe(false);
    const search = deferred<Message[]>();
    vi.mocked(repository.searchMessages).mockReturnValueOnce(search.promise);
    await openHistory(view);
    await router.push("/chats/b");
    search.resolve([message("late-search", "旧会话的搜索结果")]);
    await flushPromises();
    expect(view.find(".history-dialog").exists()).toBe(false);
    expect(view.text()).not.toContain("旧会话的搜索结果");
    expect(view.text()).toContain("属于 b 的回复");
  });
});
