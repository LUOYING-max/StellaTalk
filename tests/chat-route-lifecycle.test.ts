import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import App from "../src/App.vue";
import ConversationView from "../src/views/chat/ConversationView.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import {
  cancelAll,
  chatRuntime,
  getLiveMessages,
  getReplyBatch,
  isConversationPending,
  replyNow,
  stopGeneration,
} from "../src/core/network/chat";
import type { AiConnection, Conversation, Persona } from "../src/data/models";

const background = vi.hoisted(() => ({
  native: false,
  platform: "web",
  install: vi.fn(() => vi.fn()),
  prepare: vi.fn(async () => {}),
  startScheduler: vi.fn(() => vi.fn()),
}));

vi.mock("element-plus", () => ({ ElMessageBox: { confirm: vi.fn() } }));
vi.mock("@capacitor/core", async (importOriginal) => {
  const original = await importOriginal<typeof import("@capacitor/core")>();
  return {
    ...original,
    Capacitor: {
      ...original.Capacitor,
      isNativePlatform: () => background.native,
      getPlatform: () => background.platform,
    },
  };
});
vi.mock("../src/core/platform/background", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/core/platform/background")>()),
  installBackgroundExecution: background.install,
  prepareChatBackground: background.prepare,
}));
vi.mock("../src/core/scheduler", () => ({
  schedulerRuntime: { revision: 0 },
  startScheduler: background.startScheduler,
  renewScheduleRuns: vi.fn(async () => {}),
  scanDueTasks: vi.fn(async () => {}),
}));
vi.mock("../src/core/auth/session", () => ({
  authState: { status: "authenticated" },
  initializeAuth: vi.fn(async () => "authenticated"),
  logoutAccount: vi.fn(async () => {}),
}));
vi.mock("../src/core/legal/consent", () => ({
  legalConsentState: { revision: 0 },
  hasLegalConsent: () => true,
}));

const connection: AiConnection = {
  id: "route-connection",
  providerType: "openai",
  displayName: "路由回归测试",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "route-test-key",
  defaultModel: "test-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona = (id: string): Persona => ({
  id,
  name: `伙伴 ${id}`,
  avatar: "测",
  description: "",
  systemPrompt: "你是助手。",
  connectionId: connection.id,
  model: "test-model",
  temperature: 0.7,
  maxOutputTokens: 128,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
});
const conversation = (id: string): Conversation => ({
  id,
  kind: "private",
  title: `会话 ${id}`,
  personaId: `persona-${id}`,
  createdAt: 1,
  lastMessageAt: 1,
});

let wrapper: VueWrapper | undefined;

beforeEach(async () => {
  vi.clearAllMocks();
  background.native = false;
  background.platform = "web";
  background.prepare.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  cancelAll();
  credentials.lock();
  localStorage.clear();
  setActivePinia(createPinia());
  await db.delete();
  await db.open();
  await repository.initialize();
  await repository.saveConnection(connection);
  for (const id of ["a", "b"]) {
    await repository.savePersona(persona(`persona-${id}`));
    await repository.createConversation(conversation(id));
  }
  await credentials.set(connection.apiKeyRef, "test-only-route-key");
  await repository.setSettings({
    historyEnabled: true,
    cancelWhenHidden: false,
  });
  await useWorkspaceStore().refresh();
});

afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  cancelAll();
  await vi.waitFor(() =>
    expect(Object.keys(chatRuntime.active)).toHaveLength(0),
  );
  credentials.lock();
  await db.delete();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

async function mounted(withApp = false) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/chats",
        component: { template: '<div data-testid="chat-list">消息首页</div>' },
      },
      { path: "/chats/:id", component: ConversationView },
      { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
    ],
  });
  await router.push("/chats/a");
  await router.isReady();
  if (withApp) {
    const store = useWorkspaceStore();
    store.ready = true;
    vi.spyOn(store, "init").mockResolvedValue(undefined);
    wrapper = mount(App, {
      attachTo: document.body,
      global: {
        plugins: [router],
        stubs: {
          ChatListPanel: true,
          MobilePagePreview: true,
          // The native update prompt makes an unrelated delayed /version
          // fetch. Keep this suite's deferred stream exclusively for chat.
          AppUpdatePrompt: true,
        },
      },
    });
  } else {
    wrapper = mount(
      { template: "<RouterView />" },
      { attachTo: document.body, global: { plugins: [router] } },
    );
  }
  await flushPromises();
  return { router, view: wrapper };
}

function deferredReply() {
  const encoder = new TextEncoder();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  let signal: AbortSignal | undefined;
  let finished = false;
  const fetcher = vi.fn(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(_input)).toBe("https://example.test/v1/chat/completions");
      signal = init?.signal ?? undefined;
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller;
            signal?.addEventListener(
              "abort",
              () => {
                if (!finished) {
                  finished = true;
                  controller.error(new DOMException("aborted", "AbortError"));
                }
              },
              { once: true },
            );
          },
        }),
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  );
  vi.stubGlobal("fetch", fetcher);
  return {
    fetcher,
    isAborted: () => signal?.aborted,
    chunk(content: string) {
      stream.enqueue(
        encoder.encode(
          `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`,
        ),
      );
    },
    finish() {
      stream.enqueue(encoder.encode("data: [DONE]\n\n"));
      finished = true;
      stream.close();
    },
  };
}

async function replyWithoutWaiting(view: VueWrapper) {
  await vi.waitFor(() => expect(getReplyBatch("a")?.count).toBeGreaterThan(0));
  expect(
    view.findAll("button").some((item) => item.text() === "立即回复"),
  ).toBe(false);
  replyNow("a");
}

describe("真实聊天请求跨会话页面生命周期", () => {
  it.each([
    ["返回消息首页并卸载会话页面", "/chats"],
    ["切换到另一个会话", "/chats/b"],
  ])("%s 后仍接收后续分片并保存完整回复", async (_label, target) => {
    const reply = deferredReply();
    const { router, view } = await mounted();
    await view.get('[aria-label="聊天消息"]').setValue("请继续回复");
    await view.get("form.composer").trigger("submit");
    await replyWithoutWaiting(view);
    await vi.waitFor(() => expect(reply.fetcher).toHaveBeenCalledOnce());
    reply.chunk("离开前的内容，");
    await vi.waitFor(() =>
      expect(getLiveMessages("a")?.at(-1)?.content).toBe("离开前的内容，"),
    );

    await router.push(target);
    await flushPromises();
    if (target === "/chats") {
      expect(view.findComponent(ConversationView).exists()).toBe(false);
      expect(view.get('[data-testid="chat-list"]').text()).toBe("消息首页");
    } else {
      expect(view.get(".conversation-title").text()).toContain(
        "伙伴 persona-b",
      );
    }
    expect(reply.isAborted()).toBe(false);
    expect(chatRuntime.active.a).toBeDefined();

    reply.chunk("离开后也完整接收。");
    reply.finish();
    await vi.waitFor(async () => {
      expect(chatRuntime.active.a).toBeUndefined();
      expect((await repository.messages("a")).at(-1)).toMatchObject({
        conversationId: "a",
        senderType: "assistant",
        content: "离开前的内容，离开后也完整接收。",
        status: "sent",
      });
    });
    expect(await repository.messages("b")).toEqual([]);
    expect(reply.fetcher).toHaveBeenCalledOnce();

    await router.push("/chats/a");
    await flushPromises();
    expect(view.get(".message-assistant .message-content").text()).toBe(
      "离开前的内容，离开后也完整接收。",
    );
    expect(view.find(".message-failed").exists()).toBe(false);
  });

  it("Android 旧版取消偏好为 true 时，离开会话后隐藏真实 App 仍完成回复", async () => {
    await repository.setSettings({ cancelWhenHidden: true });
    await useWorkspaceStore().refresh();
    // Fixture credentials were saved on the web path; only lifecycle and request
    // execution below emulate Android, without accessing a native credential API.
    background.native = true;
    background.platform = "android";
    const reply = deferredReply();
    const { router, view } = await mounted(true);
    // Credential restore may fall back to local decryption before the app
    // finishes activating its background services.
    await vi.waitFor(() => expect(background.install).toHaveBeenCalledOnce());
    await view.get('[aria-label="聊天消息"]').setValue("回到桌面也请回复");
    await view.get("form.composer").trigger("submit");
    await replyWithoutWaiting(view);
    await vi.waitFor(() => expect(reply.fetcher).toHaveBeenCalledOnce());
    reply.chunk("前台已收到，");
    await vi.waitFor(() =>
      expect(getLiveMessages("a")?.at(-1)?.content).toBe("前台已收到，"),
    );

    await router.push("/chats");
    await flushPromises();
    expect(view.findComponent(ConversationView).exists()).toBe(false);
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(useWorkspaceStore().settings.cancelWhenHidden).toBe(true);
    expect(reply.isAborted()).toBe(false);
    expect(chatRuntime.active.a).toBeDefined();

    reply.chunk("后台继续完整收到。");
    reply.finish();
    // Native App lifecycle updates and the final IndexedDB write may contend
    // with other suites. Assert completion without a one-second latency limit.
    await vi.waitFor(
      async () => {
        expect(chatRuntime.active.a).toBeUndefined();
        expect((await repository.messages("a")).at(-1)).toMatchObject({
          content: "前台已收到，后台继续完整收到。",
          status: "sent",
        });
      },
      { timeout: 5000 },
    );
    expect(background.prepare).toHaveBeenCalledOnce();
    expect(reply.fetcher).toHaveBeenCalledOnce();
    expect(await repository.messages("b")).toEqual([]);
  }, 10000);

  it("准备后台运行失败时仍能完成真实前台发送", async () => {
    background.prepare.mockRejectedValueOnce(
      new Error("test service unavailable"),
    );
    const reply = deferredReply();
    const { view } = await mounted();
    await view.get('[aria-label="聊天消息"]').setValue("仍然正常发送");
    await view.get("form.composer").trigger("submit");
    await replyWithoutWaiting(view);
    await vi.waitFor(() => expect(reply.fetcher).toHaveBeenCalledOnce());
    reply.chunk("后台服务失败也保留前台回复。");
    reply.finish();
    await vi.waitFor(
      async () => {
        expect(chatRuntime.active.a).toBeUndefined();
        expect((await repository.messages("a")).at(-1)).toMatchObject({
          content: "后台服务失败也保留前台回复。",
          status: "sent",
        });
      },
      { timeout: 5000 },
    );
    expect(background.prepare).toHaveBeenCalledOnce();
    expect(view.find('[role="alert"]').exists()).toBe(false);
  });

  it("后台准备时显示回复状态并隐藏停止按钮，切换页面后核心取消仍能阻止迟到请求", async () => {
    let resolvePreparation!: () => void;
    const preparation = new Promise<void>((resolve) => {
      resolvePreparation = resolve;
    });
    background.prepare.mockReturnValueOnce(preparation);
    const reply = deferredReply();
    const { router, view } = await mounted();
    try {
      await view.get('[aria-label="聊天消息"]').setValue("准备时停止这轮回复");
      await view.get("form.composer").trigger("submit");
      await replyWithoutWaiting(view);
      await vi.waitFor(() => {
        expect(background.prepare).toHaveBeenCalledOnce();
        expect(chatRuntime.active.a).toBeDefined();
      });
      expect(reply.fetcher).not.toHaveBeenCalled();
      expect(await repository.messages("a")).toEqual([
        expect.objectContaining({
          senderType: "user",
          content: "准备时停止这轮回复",
          status: "sent",
        }),
      ]);

      expect(view.get('.conversation-typing[role="status"]').text()).toContain(
        "对方正在输入…",
      );
      expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
      expect(isConversationPending("a")).toBe(true);
      await router.push("/chats/b");
      await flushPromises();
      await view.get('[aria-label="聊天消息"]').setValue("其他会话的新草稿");
      expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
        false,
      );
      expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
      stopGeneration("a");
      await vi.waitFor(() => {
        expect(chatRuntime.active.a).toBeUndefined();
        expect(isConversationPending("a")).toBe(false);
        expect(
          view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element
            .disabled,
        ).toBe(false);
      });
      expect(getLiveMessages("a")).toBeUndefined();
      expect(reply.fetcher).not.toHaveBeenCalled();
      resolvePreparation();
      await preparation;
      await flushPromises();
      expect(reply.fetcher).not.toHaveBeenCalled();
      expect(chatRuntime.active.a).toBeUndefined();
      expect(await repository.messages("a")).toHaveLength(1);
      expect(await repository.messages("b")).toEqual([]);
      expect(
        view.get<HTMLTextAreaElement>('[aria-label="聊天消息"]').element.value,
      ).toBe("其他会话的新草稿");
      await router.push("/chats/a");
      await flushPromises();
      expect(view.find('.conversation-typing[role="status"]').exists()).toBe(
        false,
      );
      expect(view.find('[aria-label="停止生成"]').exists()).toBe(false);
    } finally {
      resolvePreparation();
      await preparation;
      await flushPromises();
    }
  });
});
