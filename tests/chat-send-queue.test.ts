import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import { registerReplyPresenter } from "../src/core/network/reply-presentation";
import {
  cancelAll,
  chatRuntime,
  getEphemeralMessages,
  getReplyBatch,
  isConversationPending,
  retryMessage,
  replyNow,
  sendMessage,
  stopGeneration,
} from "../src/core/network/chat";
import {
  isMediaRetained,
  releaseAttachmentMedia,
  retainAttachmentMedia,
} from "../src/core/media/attachments";
import type { Conversation, Persona } from "../src/data/models";

const auth = vi.hoisted(() => ({ accessToken: "queue-account-token" }));
vi.mock("../src/core/auth/session", () => ({ authState: auth }));

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}
const response = (content: string) =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );
let chat: Conversation;
const connection = {
  id: "queue-connection",
  providerType: "openai" as const,
  displayName: "队列测试",
  baseUrl: "https://queue.example.test/v1",
  apiKeyRef: "queue-key",
  defaultModel: "queue-model",
  enabled: true,
  supportsImages: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona: Persona = {
  id: "queue-persona",
  name: "队列伙伴",
  avatar: "星",
  description: "",
  systemPrompt: "简洁回复。",
  connectionId: connection.id,
  model: connection.defaultModel,
  temperature: 0.7,
  maxOutputTokens: 128,
  memoryEnabled: false,
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("File", NodeFile);
  cancelAll();
  credentials.lock();
  auth.accessToken = "queue-account-token";
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await repository.saveConnection(connection);
  await repository.savePersona(persona);
  await credentials.set(connection.apiKeyRef, "test-only-queue-key");
  chat = await repository.createConversation({
    id: "queue-chat",
    kind: "private",
    title: "队列伙伴",
    personaId: persona.id,
    createdAt: 1,
    lastMessageAt: 1,
  });
});

describe("私聊合并回复", () => {
  it("生成已经保存但气泡还在展示时不启动下一批，新消息立即保存且前轮内容保持原样", async () => {
    const display = deferred();
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const index = bodies.push(JSON.parse(String(init?.body)));
        return response(
          index === 1 ? "前轮第一句。前轮第二句。" : "下一轮回答。",
        );
      }),
    );
    const presenter = vi.fn(async () => {
      if (presenter.mock.calls.length === 1) await display.promise;
    });
    const detach = registerReplyPresenter(chat.id, presenter);
    const first = sendMessage(chat, "第一轮问题", { batch: true });
    try {
      await vi.waitFor(() => expect(getReplyBatch(chat.id)).toBeDefined());
      replyNow(chat.id);
      await vi.waitFor(() => expect(presenter).toHaveBeenCalledOnce());
      const firstAnswer = (await repository.messages(chat.id)).find(
        (item) => item.senderType === "assistant",
      )!;
      expect(firstAnswer.status).toBe("sent");
      expect(isConversationPending(chat.id)).toBe(true);
      const later = ["后发补充一", "后发补充二"].map((text) =>
        sendMessage(chat, text, { batch: true }),
      );
      await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(2));
      replyNow(chat.id);
      expect(
        (await repository.messages(chat.id)).filter(
          (item) => item.senderType === "user",
        ),
      ).toHaveLength(3);
      expect(bodies).toHaveLength(1);
      expect(await db.messages.get(firstAnswer.id)).toEqual(firstAnswer);
      display.resolve();
      await Promise.all([first, ...later]);
      expect(bodies).toHaveLength(2);
      expect(
        bodies[0]!.messages
          .filter((item) => item.role === "user")
          .map((item) => item.content),
      ).toEqual(["第一轮问题"]);
      expect(
        bodies[1]!.messages
          .filter((item) => item.role === "user")
          .map((item) => item.content),
      ).toEqual(["第一轮问题", "后发补充一", "后发补充二"]);
      expect(
        (await repository.messages(chat.id)).filter(
          (item) => item.senderType === "assistant",
        ),
      ).toHaveLength(2);
      expect(isConversationPending(chat.id)).toBe(false);
    } finally {
      display.resolve();
      detach();
    }
  });

  it("展示停顿时停止释放当前轮并取消排队，已落盘回复不被改成失败且后续可以重新发", async () => {
    const presenter = vi.fn(() => new Promise<void>(() => {}));
    const detach = registerReplyPresenter(chat.id, presenter);
    const fetcher = vi.fn(async () => response("已经完整生成。等待展示。"));
    vi.stubGlobal("fetch", fetcher);
    const first = sendMessage(chat, "第一轮");
    try {
      await vi.waitFor(() => expect(presenter).toHaveBeenCalledOnce());
      const next = sendMessage(chat, "排队问题").catch(() => {});
      await vi.waitFor(async () =>
        expect(
          (await repository.messages(chat.id)).filter(
            (item) => item.senderType === "user",
          ),
        ).toHaveLength(2),
      );
      stopGeneration(chat.id);
      await Promise.all([first, next]);
      expect(fetcher).toHaveBeenCalledOnce();
      expect(
        (await repository.messages(chat.id)).find(
          (item) => item.senderType === "assistant",
        ),
      ).toMatchObject({ content: "已经完整生成。等待展示。", status: "sent" });
      expect(isConversationPending(chat.id)).toBe(false);
      detach();
      await sendMessage(chat, "重新发送");
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(
        (await repository.messages(chat.id)).filter(
          (item) => item.senderType === "assistant",
        ),
      ).toHaveLength(2);
    } finally {
      detach();
      stopGeneration(chat.id);
    }
  });

  it("五条短句各自立即保存且共享一次请求，以最后一条关联回复", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const fetcher = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return response("一起收到啦");
      },
    );
    vi.stubGlobal("fetch", fetcher);
    const accepted = vi.fn();
    const fragments = ["我。", "喜。", "欢。", "你。", "呀。"];
    const sends = fragments.map((text) =>
      sendMessage(chat, text, { batch: true, onAccepted: accepted }),
    );
    await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(5));
    expect(accepted).toHaveBeenCalledTimes(5);
    expect(fetcher).not.toHaveBeenCalled();
    const users = (await repository.messages(chat.id)).filter(
      (message) => message.senderType === "user",
    );
    expect(users.map((message) => message.content)).toEqual(fragments);
    expect(isConversationPending(chat.id)).toBe(true);
    replyNow(chat.id);
    await Promise.all(sends);
    expect(fetcher).toHaveBeenCalledOnce();
    expect(
      bodies[0]!.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content),
    ).toEqual(fragments);
    expect(
      (await repository.messages(chat.id)).find(
        (message) => message.senderType === "assistant",
      ),
    ).toMatchObject({
      content: "一起收到啦",
      promptMessageId: users.at(-1)!.id,
    });
    expect(getReplyBatch(chat.id)).toBeUndefined();
    expect(isConversationPending(chat.id)).toBe(false);
  });

  it("正在回复时不打断，期间两条新消息只合并为下一次请求", async () => {
    const gate = deferred();
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const index = bodies.push(JSON.parse(String(init?.body)));
        if (index === 1) await gate.promise;
        return response(`回答${index}`);
      }),
    );
    const first = sendMessage(chat, "第一轮", { batch: true });
    try {
      await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(1));
      replyNow(chat.id);
      await vi.waitFor(() => expect(bodies).toHaveLength(1));
      const second = sendMessage(chat, "第二轮", { batch: true });
      const third = sendMessage(chat, "补充第二轮", { batch: true });
      await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(2));
      expect(bodies).toHaveLength(1);
      replyNow(chat.id);
      gate.resolve();
      await Promise.all([first, second, third]);
      expect(bodies).toHaveLength(2);
      expect(
        bodies[1]!.messages
          .filter((message) => ["user", "assistant"].includes(message.role))
          .map((message) => message.content),
      ).toEqual(["第一轮", "回答1", "第二轮", "补充第二轮"]);
    } finally {
      gate.resolve();
    }
  });

  it("等待期停止立即结算所有成员，保留已发消息且可再次发送", async () => {
    const fetcher = vi.fn(async () => response("重新发送成功"));
    vi.stubGlobal("fetch", fetcher);
    const first = sendMessage(chat, "第一段", { batch: true }).catch(
      (error: unknown) => error,
    );
    const second = sendMessage(chat, "第二段", { batch: true }).catch(
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(2));
    stopGeneration(chat.id);
    expect(await first).toMatchObject({ code: "CANCELLED" });
    expect(await second).toMatchObject({ code: "CANCELLED" });
    expect(isConversationPending(chat.id)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    const next = sendMessage(chat, "继续", { batch: true });
    await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(1));
    replyNow(chat.id);
    await next;
    expect(fetcher).toHaveBeenCalledOnce();
    expect(
      (await repository.messages(chat.id))
        .filter((message) => message.senderType === "user")
        .map((message) => message.content),
    ).toEqual(["第一段", "第二段", "继续"]);
    expect(isConversationPending(chat.id)).toBe(false);
  });

  it("账号切换取消旧批次，同会话ID的新批次不受旧清理影响", async () => {
    const fetcher = vi.fn(async () => response("新账号回答"));
    vi.stubGlobal("fetch", fetcher);
    const old = sendMessage(chat, "旧账号", { batch: true }).catch(
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(1));
    auth.accessToken = "other-account-token";
    cancelAll();
    const next = sendMessage(chat, "新账号", { batch: true });
    expect(await old).toMatchObject({ code: "CANCELLED" });
    await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(1));
    expect(isConversationPending(chat.id)).toBe(true);
    replyNow(chat.id);
    await next;
    expect(fetcher).toHaveBeenCalledOnce();
    expect(
      (await repository.messages(chat.id)).filter(
        (message) => message.senderType === "assistant",
      ),
    ).toHaveLength(1);
  });

  it("关闭历史时保留独立临时消息并统一回复，失败重试不重复用户消息", async () => {
    await repository.setSettings({ historyEnabled: false });
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const index = bodies.push(JSON.parse(String(init?.body)));
        return index === 1
          ? new Response("{}", { status: 401 })
          : response("重试整批成功");
      }),
    );
    const first = sendMessage(chat, "一起处理A", { batch: true });
    const second = sendMessage(chat, "一起处理B", { batch: true });
    await vi.waitFor(() => expect(getReplyBatch(chat.id)?.count).toBe(2));
    replyNow(chat.id);
    await Promise.all([first, second]);
    expect(await db.messages.count()).toBe(0);
    const failed = getEphemeralMessages(chat.id).find(
      (message) => message.status === "failed",
    )!;
    await retryMessage(chat, failed);
    expect(bodies).toHaveLength(2);
    expect(
      bodies[1]!.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content),
    ).toEqual(["一起处理A", "一起处理B"]);
    expect(
      getEphemeralMessages(chat.id).filter(
        (message) => message.senderType === "user",
      ),
    ).toHaveLength(2);
    expect(isConversationPending(chat.id)).toBe(false);
  });

  it("即时发送在批次之后形成边界，混合调用仍保持接受顺序", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
        const index = bodies.push(JSON.parse(String(init?.body)));
        return response(`回答${index}`);
      }),
    );
    const first = sendMessage(chat, "先合并发送", { batch: true });
    const immediate = sendMessage(chat, "随后立即发送");
    await Promise.all([first, immediate]);
    expect(bodies).toHaveLength(2);
    expect(
      bodies[0]!.messages
        .filter((message) => message.role === "user")
        .map((message) => message.content),
    ).toEqual(["先合并发送"]);
    expect(
      bodies[1]!.messages
        .filter((message) => ["user", "assistant"].includes(message.role))
        .map((message) => message.content),
    ).toEqual(["先合并发送", "回答1", "随后立即发送"]);
  });
});

afterEach(async () => {
  cancelAll();
  releaseAttachmentMedia("queue-draft");
  credentials.lock();
  await db.delete();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("连续发送队列", () => {
  it("后续消息立即保存，AI 串行接收正确的当前问题和前一轮答案", async () => {
    const gate = deferred();
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const fetcher = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        if (bodies.length === 1) await gate.promise;
        return response(`回答${bodies.length}`);
      },
    );
    vi.stubGlobal("fetch", fetcher);
    const first = sendMessage(chat, "问题一");
    const acceptedSecond = vi.fn(),
      acceptedThird = vi.fn();
    try {
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      const second = sendMessage(chat, "问题二", {
        onAccepted: acceptedSecond,
      });
      const third = sendMessage(chat, "问题三", { onAccepted: acceptedThird });
      const done = Promise.all([first, second, third]);
      await vi.waitFor(() => {
        expect(acceptedSecond).toHaveBeenCalledOnce();
        expect(acceptedThird).toHaveBeenCalledOnce();
      });
      expect(fetcher).toHaveBeenCalledOnce();
      expect(
        (await repository.messages(chat.id))
          .filter((m) => m.senderType === "user")
          .map((m) => m.content),
      ).toEqual(["问题一", "问题二", "问题三"]);
      gate.resolve();
      await done;
      expect(bodies).toHaveLength(3);
      const dialogue = (index: number) =>
        bodies[index]!.messages.filter(
          (m) => m.role === "user" || m.role === "assistant",
        ).map((m) => m.content);
      expect(dialogue(0)).toEqual(["问题一"]);
      expect(dialogue(1)).toEqual(["问题一", "回答1", "问题二"]);
      expect(dialogue(2)).toEqual([
        "问题一",
        "回答1",
        "问题二",
        "回答2",
        "问题三",
      ]);
      expect(Object.keys(chatRuntime.active)).toHaveLength(0);
    } finally {
      gate.resolve();
    }
  });

  it("保存期间停止保留已入库消息，取消当前与已排队回复且仍能再次发送", async () => {
    const gate = deferred();
    const save = repository.saveMessage.bind(repository);
    const saving = vi
      .spyOn(repository, "saveMessage")
      .mockImplementationOnce(async (message) => {
        await gate.promise;
        return save(message);
      });
    const fetcher = vi.fn(async () => response("重新回复"));
    vi.stubGlobal("fetch", fetcher);
    const accepted = vi.fn();
    const first = sendMessage(chat, "正在保存", { onAccepted: accepted });
    const done = first.catch((error: unknown) => error);
    try {
      await vi.waitFor(() => expect(saving).toHaveBeenCalledOnce());
      stopGeneration(chat.id);
      gate.resolve();
      await done;
      expect(fetcher).not.toHaveBeenCalled();
      expect(accepted).toHaveBeenCalledOnce();
      expect(
        (await repository.messages(chat.id)).map((m) => m.content),
      ).toEqual(["正在保存"]);
      await sendMessage(chat, "继续发送");
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      gate.resolve();
    }
  });

  it("等待其他标签页释放会话锁时停止立即结束，之后可重新发送", async () => {
    const lockGate = deferred();
    let locked = true,
      waiting = false,
      settled = false;
    const request = vi.fn(
      async (
        name: string,
        optionsOrCallback: unknown,
        callback?: () => Promise<unknown>,
      ) => {
        const action =
          typeof optionsOrCallback === "function"
            ? (optionsOrCallback as () => Promise<unknown>)
            : callback!;
        if (name === `stellatalk:chat:${chat.id}` && locked) {
          waiting = true;
          const options =
            typeof optionsOrCallback === "object"
              ? (optionsOrCallback as { signal?: AbortSignal })
              : {};
          await new Promise<void>((resolve, reject) => {
            const abort = () =>
              reject(new DOMException("aborted", "AbortError"));
            if (options.signal?.aborted) {
              abort();
              return;
            }
            options.signal?.addEventListener("abort", abort, { once: true });
            void lockGate.promise.then(resolve);
          });
        }
        return action();
      },
    );
    const originalLocks = Object.getOwnPropertyDescriptor(navigator, "locks");
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: { request },
    });
    const fetcher = vi.fn(async () => response("锁已释放"));
    vi.stubGlobal("fetch", fetcher);
    const pending = sendMessage(chat, "等待其他页面")
      .catch((error: unknown) => error)
      .finally(() => {
        settled = true;
      });
    try {
      await vi.waitFor(() => expect(waiting).toBe(true));
      stopGeneration(chat.id);
      await vi.waitFor(() => expect(settled).toBe(true), { timeout: 1000 });
      expect(fetcher).not.toHaveBeenCalled();
      expect(
        (await repository.messages(chat.id)).map((m) => m.content),
      ).toEqual(["等待其他页面"]);
      locked = false;
      await sendMessage(chat, "继续发送");
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      locked = false;
      lockGate.resolve();
      await pending;
      if (originalLocks)
        Object.defineProperty(navigator, "locks", originalLocks);
      else Reflect.deleteProperty(navigator, "locks");
    }
  });

  it("先前回复失败不会阻断后续已保存消息", async () => {
    const gate = deferred();
    const fetcher = vi
      .fn()
      .mockImplementationOnce(async () => {
        await gate.promise;
        return new Response('{"error":{"message":"invalid key"}}', {
          status: 401,
        });
      })
      .mockImplementation(async () => response("下一轮正常"));
    vi.stubGlobal("fetch", fetcher);
    const first = sendMessage(chat, "失败的一轮").catch(
      (error: unknown) => error,
    );
    try {
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      const accepted = vi.fn();
      const second = sendMessage(chat, "后续消息", { onAccepted: accepted });
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledOnce());
      gate.resolve();
      await Promise.all([first, second]);
      expect(fetcher).toHaveBeenCalledTimes(2);
      expect(
        (await repository.messages(chat.id)).filter(
          (m) => m.senderType === "user",
        ),
      ).toHaveLength(2);
      const history = await repository.messages(chat.id);
      const failedPrompt = history.find((m) => m.content === "失败的一轮")!;
      const nextPrompt = history.find((m) => m.content === "后续消息")!;
      expect(history.find((m) => m.status === "failed")).toMatchObject({
        promptMessageId: failedPrompt.id,
      });
      expect(history.find((m) => m.content === "下一轮正常")).toMatchObject({
        status: "sent",
        promptMessageId: nextPrompt.id,
      });
      expect(isConversationPending(chat.id)).toBe(false);
      expect(chatRuntime.active[chat.id]).toBeUndefined();
    } finally {
      gate.resolve();
    }
  });

  it("最后一轮失败后发布队列释放状态，后续发送与旧消息重试不重复用户消息或串上下文", async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const retryGate = deferred();
    const fetcher = vi.fn(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        const index = bodies.push(JSON.parse(String(init?.body)));
        if (index === 1) return new Response("{}", { status: 401 });
        if (index === 3) await retryGate.promise;
        return response(`成功回复${index}`);
      },
    );
    vi.stubGlobal("fetch", fetcher);
    const pendingStates: boolean[] = [];
    const observe = () => pendingStates.push(isConversationPending(chat.id));
    window.addEventListener("stellatalk:changed", observe);
    try {
      await sendMessage(chat, "原始失败问题");
      expect(pendingStates.at(-1)).toBe(false);
      const failed = (await repository.messages(chat.id)).find(
        (m) => m.status === "failed",
      )!;
      await sendMessage(chat, "失败后新发问题");
      const retried = retryMessage(chat, failed);
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(3));
      const accepted = vi.fn();
      const next = sendMessage(chat, "重试期间新发问题", {
        onAccepted: accepted,
      });
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledOnce());
      expect(fetcher).toHaveBeenCalledTimes(3);
      retryGate.resolve();
      await Promise.all([retried, next]);
      const dialogue = (index: number) =>
        bodies[index]!.messages.filter(
          (m) => m.role === "user" || m.role === "assistant",
        ).map((m) => m.content);
      expect(dialogue(2)).toEqual(["原始失败问题"]);
      expect(dialogue(3)).toEqual([
        "原始失败问题",
        "失败后新发问题",
        "成功回复2",
        "成功回复3",
        "重试期间新发问题",
      ]);
      const history = await repository.messages(chat.id);
      expect(
        history.filter((m) => m.senderType === "user").map((m) => m.content),
      ).toEqual(["原始失败问题", "失败后新发问题", "重试期间新发问题"]);
      expect(
        history.find((m) => m.content === "成功回复3")?.promptMessageId,
      ).toBe(failed.promptMessageId);
      expect(
        history.find((m) => m.content === "成功回复4")?.promptMessageId,
      ).toBe(history.find((m) => m.content === "重试期间新发问题")?.id);
      expect(isConversationPending(chat.id)).toBe(false);
      expect(pendingStates.at(-1)).toBe(false);
    } finally {
      retryGate.resolve();
      window.removeEventListener("stellatalk:changed", observe);
    }
  });

  it("供应商忽略取消且永久无响应时超时释放队列，后续消息仍可完成", async () => {
    await repository.saveConnection({ ...connection, requestTimeoutMs: 1000 });
    const firstGate = deferred();
    const fetcher = vi
      .fn()
      .mockImplementationOnce(async () => {
        await firstGate.promise;
        return response("超时后迟到的回答");
      })
      .mockImplementation(async () => response("超时后的下一轮"));
    vi.stubGlobal("fetch", fetcher);
    const first = sendMessage(chat, "不会响应的问题");
    try {
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      const next = sendMessage(chat, "不应被阻塞的新问题");
      await Promise.all([first, next]);
      expect(fetcher).toHaveBeenCalledTimes(2);
      const history = await repository.messages(chat.id);
      expect(history.find((m) => m.status === "failed")).toMatchObject({
        errorCode: "TIMEOUT",
      });
      expect(history.find((m) => m.content === "超时后的下一轮")).toMatchObject(
        { status: "sent" },
      );
      expect(isConversationPending(chat.id)).toBe(false);
      firstGate.resolve();
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(
        (await repository.messages(chat.id)).some(
          (m) => m.content === "超时后迟到的回答",
        ),
      ).toBe(false);
      expect(chatRuntime.active[chat.id]).toBeUndefined();
    } finally {
      firstGate.resolve();
    }
  });

  it("账号凭据切换后等待配置的旧消息不写入也不请求", async () => {
    const gate = deferred();
    const settings = repository.getSettings.bind(repository);
    const loading = vi
      .spyOn(repository, "getSettings")
      .mockImplementationOnce(async () => {
        await gate.promise;
        return settings();
      });
    const fetcher = vi.fn(),
      accepted = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const pending = sendMessage(chat, "旧账号消息", {
      onAccepted: accepted,
    }).catch((error: unknown) => error);
    try {
      await vi.waitFor(() => expect(loading).toHaveBeenCalledOnce());
      auth.accessToken = "new-account-token";
      cancelAll();
      gate.resolve();
      await pending;
      expect(await db.messages.count()).toBe(0);
      expect(fetcher).not.toHaveBeenCalled();
      expect(accepted).not.toHaveBeenCalled();
    } finally {
      gate.resolve();
    }
  });

  it("旧失败消息重试读取期间切换账号凭据，不把旧问题发进新会话", async () => {
    const fetcher = vi.fn(async () => new Response("{}", { status: 401 }));
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "只属于旧账号的问题");
    const failed = (await repository.messages(chat.id)).find(
      (m) => m.status === "failed",
    )!;
    const gate = deferred();
    const read = db.messages.get.bind(db.messages);
    const reading = vi
      .spyOn(db.messages, "get")
      .mockImplementationOnce((id) =>
        read(id).then((message) => gate.promise.then(() => message)),
      );
    const retried = retryMessage(chat, failed).catch((error: unknown) => error);
    try {
      await vi.waitFor(() => expect(reading).toHaveBeenCalledOnce());
      auth.accessToken = "different-account-token";
      cancelAll();
      gate.resolve();
      expect(await retried).toMatchObject({ code: "CANCELLED" });
      expect(fetcher).toHaveBeenCalledOnce();
      expect(
        (await repository.messages(chat.id)).filter(
          (m) => m.senderType === "user",
        ),
      ).toHaveLength(1);
      expect(isConversationPending(chat.id)).toBe(false);
    } finally {
      gate.resolve();
    }
  });

  it("页面释放草稿后发送仍持有图片，保存成功后由消息引用保留", async () => {
    const bytes = Uint8Array.from(
      atob(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      ),
      (c) => c.charCodeAt(0),
    );
    const attachment = await repository.saveMedia(
      new File([bytes], "queue.png", { type: "image/png" }),
      { kind: "image", name: "测试图片" },
    );
    retainAttachmentMedia("queue-draft", [attachment]);
    const gate = deferred();
    const settings = repository.getSettings.bind(repository);
    const loading = vi
      .spyOn(repository, "getSettings")
      .mockImplementationOnce(async () => {
        await gate.promise;
        return settings();
      });
    const fetcher = vi.fn(async () => response("图片已收到"));
    vi.stubGlobal("fetch", fetcher);
    const pending = sendMessage(chat, "切页前发出的图片", {
      attachments: [attachment],
    });
    try {
      await vi.waitFor(() => expect(loading).toHaveBeenCalledOnce());
      releaseAttachmentMedia("queue-draft");
      await repository.cleanupMedia([attachment.id]);
      expect(isMediaRetained(attachment.id)).toBe(true);
      expect(await repository.getMedia(attachment.id)).toBeDefined();
      gate.resolve();
      await pending;
      expect(isMediaRetained(attachment.id)).toBe(false);
      expect(await repository.getMedia(attachment.id)).toBeDefined();
      expect(
        (await repository.messages(chat.id))[0]?.attachments?.[0]?.id,
      ).toBe(attachment.id);
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      gate.resolve();
    }
  });
});
