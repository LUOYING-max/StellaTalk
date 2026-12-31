import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DOMWrapper,
  flushPromises,
  mount,
  type VueWrapper,
} from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import { ElMessageBox } from "element-plus";
import ConversationView from "../src/views/chat/ConversationView.vue";
import ContextActionMenu from "../src/components/ContextActionMenu.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { repository } from "../src/data/repositories";
import {
  chatRuntime,
  deleteMessage,
  getEphemeralMessages,
  getLiveMessages,
  retryMessage,
} from "../src/core/network/chat";
import type { Message, Persona } from "../src/data/models";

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
    deleteMessage: vi.fn(),
    sendMessage: vi.fn(),
    retryMessage: vi.fn(),
    stopGeneration: vi.fn(),
    skipCurrent: vi.fn(),
  };
});

function message(
  id: string,
  senderType: Message["senderType"] = "assistant",
  conversationId = "a",
): Message {
  return {
    id,
    conversationId,
    senderType,
    senderPersonaId: senderType === "assistant" ? "one" : undefined,
    content: `Text for ${id}`,
    status: "sent",
    createdAt: 1,
  };
}

let wrapper: VueWrapper | undefined;
const clipboardDescriptor = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);
beforeEach(() => {
  vi.clearAllMocks();
  chatRuntime.active = {};
  chatRuntime.revision = 0;
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  store.conversations = ["a", "b"].map((id) => ({
    id,
    kind: "private",
    personaId: "one",
    title: `Conversation ${id}`,
    unread: false,
    createdAt: 1,
    lastMessageAt: 1,
  }));
  store.personas = [
    {
      id: "one",
      name: "Companion",
      avatar: "C",
      description: "Test companion",
      systemPrompt: "Be concise",
      connectionId: "connection",
      model: "test",
      temperature: 0.7,
      maxOutputTokens: 1024,
      memoryEnabled: true,
      createdAt: 1,
      updatedAt: 1,
    } satisfies Persona,
  ];
  vi.spyOn(store, "refresh").mockResolvedValue(undefined);
  vi.spyOn(store, "notify").mockImplementation(() => undefined);
  vi.spyOn(repository, "markConversationRead").mockResolvedValue(true);
  vi.spyOn(repository, "messages").mockImplementation(async (id) => [
    message(`own-${id}`, "user", id),
    message(`reply-${id}`, "assistant", id),
  ]);
  vi.spyOn(repository, "searchMessages").mockResolvedValue([]);
  vi.spyOn(repository, "messagesAround").mockResolvedValue([]);
  vi.mocked(getLiveMessages).mockReturnValue(undefined);
  vi.mocked(getEphemeralMessages).mockReturnValue([]);
  vi.mocked(deleteMessage).mockResolvedValue(true);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.useRealTimers();
  document.body.innerHTML = "";
  if (clipboardDescriptor)
    Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
  else Reflect.deleteProperty(navigator, "clipboard");
});

async function mounted() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats", component: { template: "<div />" } },
      { path: "/chats/:id", component: ConversationView },
      { path: "/settings/:tab", component: { template: "<div />" } },
      { path: "/spaces/:id/edit", component: { template: "<div />" } },
    ],
  });
  await router.push("/chats/a");
  await router.isReady();
  wrapper = mount(ConversationView, {
    attachTo: document.body,
    global: { plugins: [router] },
  });
  await flushPromises();
  return { view: wrapper, router };
}
async function pointer(
  target: Element,
  name: string,
  options: { pointerType?: string; clientX?: number; clientY?: number } = {},
) {
  const event = new MouseEvent(name, {
    bubbles: true,
    cancelable: true,
    button: 0,
    clientX: 100,
    clientY: 140,
    ...options,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: options.pointerType ?? "touch" },
    isPrimary: { value: true },
  });
  target.dispatchEvent(event);
  await wrapper?.vm.$nextTick();
}
const menu = () =>
  document.querySelector('[role="menu"][aria-label="消息操作"]');
function actionButton(name: string) {
  const button = [
    ...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []),
  ].find((item) => item.textContent?.trim() === name);
  expect(button).not.toBeNull();
  expect(button).toBeDefined();
  return button!;
}
function deleteButton() {
  return actionButton("删除");
}
async function clickAction(name: string) {
  await new DOMWrapper(actionButton(name)).trigger("click");
  await flushPromises();
}
async function hold(target: Element) {
  await pointer(target, "pointerdown");
  await vi.advanceTimersByTimeAsync(550);
}

describe("single-message delete card", () => {
  it("moves copy, quote and delete into a shared menu and preserves assistant retry", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { view } = await mounted();
    expect(view.find(".message-tools button").exists()).toBe(false);
    const bubble = view.get("#message-reply-a .message-body");
    await bubble.trigger("keydown", { key: "ContextMenu" });
    expect(
      [...menu()!.querySelectorAll("button")].map((item) =>
        item.textContent?.trim(),
      ),
    ).toEqual(["复制", "引用", "删除", "重新生成"]);
    await clickAction("复制");
    expect(writeText).toHaveBeenCalledExactlyOnceWith("Text for reply-a");
    expect(useWorkspaceStore().notify).toHaveBeenCalledWith(
      "已复制",
      "success",
    );
    expect(menu()).toBeNull();
    await bubble.trigger("contextmenu");
    await clickAction("引用");
    expect(view.get(".composer-reply p").text()).toBe("Text for reply-a");
    expect(menu()).toBeNull();
    await bubble.trigger("contextmenu");
    await clickAction("重新生成");
    expect(retryMessage).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "a" }),
      expect.objectContaining({ id: "reply-a" }),
    );
  });

  it("preserves editing in the user's menu and focuses the draft", async () => {
    const { view } = await mounted();
    await view.get("#message-own-a .message-body").trigger("contextmenu");
    expect(
      [...menu()!.querySelectorAll("button")].map((item) =>
        item.textContent?.trim(),
      ),
    ).toEqual(["复制", "引用", "删除", "编辑"]);
    await clickAction("编辑");
    const input = view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]');
    expect(input.element.value).toBe("Text for own-a");
    expect(document.activeElement).toBe(input.element);
    expect(menu()).toBeNull();
  });

  it("keeps editing and regeneration out of system message menus", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      message("system-a", "system"),
    ]);
    const { view } = await mounted();
    await view.get("#message-system-a .message-body").trigger("contextmenu");
    expect(
      [...menu()!.querySelectorAll("button")].map((item) =>
        item.textContent?.trim(),
      ),
    ).toEqual(["复制", "引用", "删除"]);
  });

  it("copies a desktop selection from the same message and reports clipboard failures", async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Clipboard denied"));
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const { view } = await mounted();
    const bubble = view.get("#message-reply-a .message-body");
    const text = bubble.get(".message-content p").element.firstChild!;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 4);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    await bubble.trigger("keydown", { key: "ContextMenu" });
    await clickAction("复制");
    expect(writeText).toHaveBeenLastCalledWith("Text");
    selection.removeAllRanges();
    await bubble.trigger("contextmenu");
    await clickAction("复制");
    expect(useWorkspaceStore().notify).toHaveBeenLastCalledWith(
      "复制失败，请重试或检查剪贴板权限。",
      "error",
    );
    expect(view.get("#message-reply-a").text()).toContain("Text for reply-a");
  });

  it("prevents native touch selection locally while retaining desktop and composer selection", async () => {
    const { view } = await mounted();
    vi.useFakeTimers();
    const bubble = view.get("#message-reply-a .message-body");
    const select = (target: Element) => {
      const event = new Event("selectstart", {
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(select(bubble.get(".message-content p").element)).toBe(false);
    await pointer(bubble.element, "pointerdown");
    expect(bubble.classes()).toContain("touch-actions");
    expect(select(bubble.get(".message-content p").element)).toBe(true);
    expect(select(view.get('[aria-label="聊天消息"]').element)).toBe(false);
    await vi.advanceTimersByTimeAsync(550);
    expect(select(actionButton("复制"))).toBe(true);
    const nativeMenu = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    menu()!.parentElement!.dispatchEvent(nativeMenu);
    await pointer(bubble.element, "pointerup");
    const compatibilityClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    menu()!.parentElement!.dispatchEvent(compatibilityClick);
    await view.vm.$nextTick();
    expect(nativeMenu.defaultPrevented).toBe(true);
    expect(compatibilityClick.defaultPrevented).toBe(true);
    expect(menu()).not.toBeNull();
    await new DOMWrapper(menu()!).trigger("keydown", { key: "Escape" });
    await pointer(bubble.element, "pointerdown", { pointerType: "mouse" });
    expect(bubble.classes()).not.toContain("touch-actions");
    expect(select(bubble.get(".message-content p").element)).toBe(false);
  });

  it("anchors pointer actions to the pressed bubble and restores focus to its message", async () => {
    const { view } = await mounted();
    const body = view.get("#message-reply-a .message-body");
    const bubble = body.get(".message-content");
    await bubble.get("p").trigger("contextmenu");
    expect(view.findComponent(ContextActionMenu).props("anchor")).toBe(
      bubble.element,
    );
    await new DOMWrapper(menu()!).trigger("keydown", { key: "Escape" });
    expect(document.activeElement).toBe(body.element);
    await body.trigger("keydown", { key: "ContextMenu" });
    expect(view.findComponent(ContextActionMenu).props("anchor")).toBe(
      body.element,
    );
  });

  it.each(["own-a", "reply-a"])(
    "long-press deletes %s immediately and leaves the other bubble",
    async (id) => {
      const { view } = await mounted();
      vi.useFakeTimers();
      const bubble = view.get(`#message-${id} .message-body`);
      await pointer(bubble.element, "pointerdown");
      await vi.advanceTimersByTimeAsync(549);
      expect(menu()).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(menu()).not.toBeNull();
      expect(deleteButton().textContent).toContain("删除");
      await flushPromises();
      expect(document.activeElement).toBe(actionButton("复制"));
      await pointer(bubble.element, "pointerup");
      deleteButton().click();
      await flushPromises();
      expect(deleteMessage).toHaveBeenCalledExactlyOnceWith("a", id);
      expect(ElMessageBox.confirm).not.toHaveBeenCalled();
      expect(view.find(`#message-${id}`).exists()).toBe(false);
      expect(view.findAll("article.message")).toHaveLength(1);
      expect(menu()).toBeNull();
      expect(useWorkspaceStore().refresh).toHaveBeenCalled();
    },
  );

  it("supports desktop and keyboard menus, Escape, and outside dismissal", async () => {
    const { view } = await mounted();
    const bubble = view.get("#message-reply-a .message-body");
    await bubble.trigger("contextmenu", { clientX: 100, clientY: 140 });
    expect(menu()).not.toBeNull();
    deleteButton().dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await view.vm.$nextTick();
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(bubble.element);
    await bubble.trigger("keydown", { key: "F10", shiftKey: true });
    expect(menu()).not.toBeNull();
    const backdrop = menu()!.parentElement!;
    backdrop.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await view.vm.$nextTick();
    expect(menu()).toBeNull();
    expect(deleteMessage).not.toHaveBeenCalled();
  });

  it("short taps, swipes, scrolling, pointer cancellation, and mouse holds do not open it", async () => {
    const { view } = await mounted();
    vi.useFakeTimers();
    const bubble = view.get("#message-reply-a .message-body").element;
    for (const cancellation of ["short", "move", "scroll", "cancel", "mouse"]) {
      await pointer(bubble, "pointerdown", {
        pointerType: cancellation === "mouse" ? "mouse" : "touch",
      });
      if (cancellation === "short") {
        await vi.advanceTimersByTimeAsync(120);
        await pointer(bubble, "pointerup");
      } else if (cancellation === "move") {
        await pointer(bubble, "pointermove", { clientX: 107 });
      } else if (cancellation === "scroll") {
        await view.get(".messages-scroll").trigger("scroll");
      } else if (cancellation === "cancel") {
        await pointer(bubble, "pointercancel");
      }
      await vi.advanceTimersByTimeAsync(600);
      expect(menu(), cancellation).toBeNull();
    }
    expect(deleteMessage).not.toHaveBeenCalled();
  });

  it("route changes cancel pending holds and close an open card; unmount clears timers", async () => {
    const { view, router } = await mounted();
    vi.useFakeTimers();
    await pointer(
      view.get("#message-reply-a .message-body").element,
      "pointerdown",
    );
    await router.push("/chats/b");
    await flushPromises();
    await vi.advanceTimersByTimeAsync(600);
    expect(menu()).toBeNull();
    const bubble = view.get("#message-reply-b .message-body");
    await hold(bubble.element);
    expect(menu()).not.toBeNull();
    await router.push("/chats/a");
    await flushPromises();
    expect(menu()).toBeNull();
    await pointer(
      view.get("#message-reply-a .message-body").element,
      "pointerdown",
    );
    view.unmount();
    wrapper = undefined;
    await vi.advanceTimersByTimeAsync(600);
    expect(menu()).toBeNull();
    expect(deleteMessage).not.toHaveBeenCalled();
  });

  it("failed deletion preserves the message and reports the failure", async () => {
    vi.mocked(deleteMessage).mockRejectedValueOnce(
      new Error("Storage unavailable"),
    );
    const { view } = await mounted();
    await view.get("#message-own-a .message-body").trigger("contextmenu");
    deleteButton().click();
    await flushPromises();
    expect(deleteMessage).toHaveBeenCalledExactlyOnceWith("a", "own-a");
    expect(view.get("#message-own-a").text()).toContain("Text for own-a");
    expect(useWorkspaceStore().notify).toHaveBeenCalledWith(
      "Storage unavailable",
      "error",
    );
    expect(menu()).toBeNull();
  });

  it("blocks streaming messages and closes the card when generation starts", async () => {
    vi.mocked(repository.messages).mockResolvedValue([
      message("own-a", "user"),
      { ...message("stream-a"), status: "streaming" },
    ]);
    const { view } = await mounted();
    const streaming = view.get("#message-stream-a .message-body");
    await streaming.trigger("contextmenu");
    await streaming.trigger("keydown", { key: "F10", shiftKey: true });
    expect(menu()).toBeNull();
    const own = view.get("#message-own-a .message-body");
    await own.trigger("contextmenu");
    expect(menu()).not.toBeNull();
    chatRuntime.active.a = {
      personaId: "one",
      round: 1,
      calls: 1,
      tokens: 0,
      phase: "Generating",
    };
    await view.vm.$nextTick();
    expect(menu()).toBeNull();
    await own.trigger("contextmenu");
    expect(menu()).toBeNull();
    vi.useFakeTimers();
    await hold(own.element);
    expect(menu()).toBeNull();
    expect(deleteMessage).not.toHaveBeenCalled();
  });

  it("a pending deletion cannot remove a message from the next conversation", async () => {
    let finish!: (deleted: boolean) => void;
    vi.mocked(deleteMessage).mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    const { view, router } = await mounted();
    await view.get("#message-reply-a .message-body").trigger("contextmenu");
    deleteButton().click();
    await view.vm.$nextTick();
    await router.push("/chats/b");
    await flushPromises();
    finish(true);
    await flushPromises();
    expect(deleteMessage).toHaveBeenCalledExactlyOnceWith("a", "reply-a");
    expect(view.get("#message-reply-b").text()).toContain("Text for reply-b");
    expect(view.findAll("article.message")).toHaveLength(2);
    expect(menu()).toBeNull();
  });

  it("keeps expanded older pages and scroll position through deletion and later metadata refreshes", async () => {
    let stored = Array.from({ length: 100 }, (_, index) => ({
      ...message(`page-${String(index + 1).padStart(3, "0")}`),
      createdAt: index + 1,
    }));
    vi.mocked(repository.messages).mockImplementation(
      async (_id, cursor, limit = 50) =>
        stored
          .filter(
            (item) =>
              !cursor ||
              item.createdAt <
                (typeof cursor === "number" ? cursor : cursor.createdAt),
          )
          .slice(-limit),
    );
    const store = useWorkspaceStore();
    vi.mocked(store.refresh).mockImplementation(async () => {
      store.conversations = store.conversations.map((item) => ({ ...item }));
    });
    vi.mocked(deleteMessage).mockImplementation(async (_id, messageId) => {
      stored = stored.filter((item) => item.id !== messageId);
      chatRuntime.revision++;
      await Promise.resolve();
      return true;
    });
    const { view } = await mounted();
    expect(view.findAll("article.message")).toHaveLength(50);
    expect(view.find("#message-page-001").exists()).toBe(false);
    await view.get(".load-older").trigger("click");
    await flushPromises();
    expect(view.findAll("article.message")).toHaveLength(100);
    const scroller = view.get<HTMLElement>(".messages-scroll");
    Object.defineProperty(scroller.element, "scrollHeight", {
      configurable: true,
      value: 4000,
    });
    Object.defineProperty(scroller.element, "clientHeight", {
      configurable: true,
      value: 500,
    });
    scroller.element.scrollTop = 1200;
    await scroller.trigger("scroll");
    vi.mocked(repository.messages).mockClear();
    await view.get("#message-page-020 .message-body").trigger("contextmenu");
    deleteButton().click();
    await flushPromises();
    expect(deleteMessage).toHaveBeenCalledExactlyOnceWith("a", "page-020");
    expect(repository.messages).not.toHaveBeenCalled();
    expect(view.findAll("article.message")).toHaveLength(99);
    expect(view.find("#message-page-020").exists()).toBe(false);
    expect(view.find("#message-page-001").exists()).toBe(true);
    expect(view.find("#message-page-100").exists()).toBe(true);
    expect(scroller.element.scrollTop).toBe(1200);

    // App refreshes metadata again after the deletion operation has settled.
    await store.refresh();
    await flushPromises();
    expect(repository.messages).toHaveBeenCalledExactlyOnceWith(
      "a",
      undefined,
      99,
    );
    expect(view.findAll("article.message")).toHaveLength(99);
    expect(view.find("#message-page-020").exists()).toBe(false);
    expect(view.find("#message-page-001").exists()).toBe(true);
    expect(view.find("#message-page-019").exists()).toBe(true);
    expect(view.find("#message-page-021").exists()).toBe(true);
    expect(scroller.element.scrollTop).toBe(1200);
  });

  it("deleting a located history result retains its surrounding messages", async () => {
    const context = [
      message("before-result"),
      message("located-result"),
      message("after-result"),
    ];
    vi.mocked(repository.searchMessages).mockResolvedValue([context[1]!]);
    vi.mocked(repository.messagesAround).mockResolvedValue(context);
    const store = useWorkspaceStore();
    vi.mocked(store.refresh).mockImplementation(async () => {
      store.conversations = store.conversations.map((item) => ({ ...item }));
    });
    vi.mocked(deleteMessage).mockImplementation(async () => {
      chatRuntime.revision++;
      return true;
    });
    const { view } = await mounted();
    await view.vm.$router.push({
      path: "/chats/a",
      query: { action: "history" },
    });
    await flushPromises();
    await view
      .get('.history-result[data-message-id="located-result"]')
      .trigger("click");
    await flushPromises();
    expect(view.get("#message-located-result").classes()).toContain(
      "message-found",
    );
    const scroller = view.get<HTMLElement>(".messages-scroll");
    scroller.element.scrollTop = 160;
    vi.mocked(repository.messages).mockClear();
    await view
      .get("#message-located-result .message-body")
      .trigger("contextmenu");
    deleteButton().click();
    await flushPromises();
    await store.refresh();
    await flushPromises();
    expect(deleteMessage).toHaveBeenCalledExactlyOnceWith(
      "a",
      "located-result",
    );
    expect(repository.messages).not.toHaveBeenCalled();
    expect(view.find("#message-located-result").exists()).toBe(false);
    expect(view.find("#message-before-result").exists()).toBe(true);
    expect(view.find("#message-after-result").exists()).toBe(true);
    expect(view.findAll("article.message")).toHaveLength(2);
    expect(scroller.element.scrollTop).toBe(160);
  });
});
