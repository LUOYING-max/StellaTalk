import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import { registerConversationReader } from "../src/core/network/conversation-reading";
import { INCOMING_MESSAGE_EVENT } from "../src/core/network/incoming-messages";
import {
  getLiveMessages,
  getEphemeralMessages,
  retryMessage,
  sendMessage,
  stopGeneration,
  skipCurrent,
  chatRuntime,
  cancelAll,
} from "../src/core/network/chat";
import type {
  AiConnection,
  Conversation,
  Message,
  Persona,
  Space,
} from "../src/data/models";

const encoder = new TextEncoder();
const connection: AiConnection = {
  id: "connection",
  providerType: "openai",
  displayName: "测试连接",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "ref",
  defaultModel: "test-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona = (id: string): Persona => ({
  id,
  name: id,
  avatar: "✦",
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
const space = (maxCalls = 2): Space => ({
  id: "space",
  name: "讨论",
  description: "",
  icon: "◈",
  color: "#888888",
  groupPrompt: "依次讨论",
  turnPolicy: "round_robin",
  maxRounds: 3,
  maxCalls,
  createdAt: 1,
  updatedAt: 1,
});
const conversation = (group = false): Conversation => ({
  id: "chat",
  kind: group ? "group" : "private",
  title: "会话",
  createdAt: 1,
  lastMessageAt: 1,
  ...(group ? { spaceId: "space" } : { personaId: "p1" }),
});
const successResponse = (content = "回复", outputTokens = 1) =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 2, completion_tokens: outputTokens } })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );

describe("按稳定 ID 提及私聊和群聊成员", () => {
  const saveGroup = async (overrides: Partial<Space> = {}) => {
    await repository.saveSpace(
      { ...space(10), ...overrides },
      ["p1", "p2", "p3"].map((id, index) => ({
        spaceId: "space",
        personaId: id,
        sortOrder: index,
        isModerator: index === 0,
      })),
    );
    return repository.createConversation(conversation(true));
  };

  it.each(["round_robin", "moderator", "mention"] as const)(
    "%s 群聊只按提及顺序回复一次，去重且不自动补充其他成员或总结",
    async (turnPolicy) => {
      const chat = await saveGroup({ turnPolicy });
      const fetcher = vi.fn(async () => successResponse());
      vi.stubGlobal("fetch", fetcher);
      await sendMessage(chat, "@p2 @p1 请回答", {
        mentionPersonaIds: ["p2", "p1", "p2"],
      });
      const saved = await repository.messages(chat.id);
      expect(
        saved.find((item) => item.senderType === "user")?.mentionPersonaIds,
      ).toEqual(["p2", "p1"]);
      expect(
        saved
          .filter((item) => item.senderType === "assistant")
          .map((item) => item.senderPersonaId),
      ).toEqual(["p2", "p1"]);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );

  it("未提及成员缺少连接不会阻止有效的指定回复，兼容旧单成员参数", async () => {
    const chat = await saveGroup();
    await repository.savePersona({
      ...persona("p3"),
      connectionId: "",
      model: "",
    });
    const fetcher = vi.fn(async () => successResponse());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "@p2 你好", { mentionPersonaId: "p2" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(
      (await repository.messages(chat.id))
        .map((item) => item.senderPersonaId)
        .filter(Boolean),
    ).toEqual(["p2"]);
    expect((await repository.messages(chat.id))[0]?.mentionPersonaIds).toEqual([
      "p2",
    ]);
  });

  it("群内无效提及或指定模式没有目标时先拒绝，不产生用户消息或请求", async () => {
    const chat = await saveGroup({ turnPolicy: "mention" });
    const fetcher = vi.fn(async () => successResponse());
    vi.stubGlobal("fetch", fetcher);
    await expect(sendMessage(chat, "无目标")).rejects.toMatchObject({
      code: "CONFIGURATION",
    });
    await expect(
      sendMessage(chat, "无效", { mentionPersonaIds: ["outsider"] }),
    ).rejects.toMatchObject({ code: "CONFIGURATION" });
    await expect(
      sendMessage(chat, "无效", { mentionPersonaIds: [""] }),
    ).rejects.toMatchObject({ code: "CONFIGURATION" });
    expect(await db.messages.count()).toBe(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("私聊接受对方的提及，拒绝其他角色并保留已保存记录", async () => {
    const chat = await repository.createConversation(conversation());
    const fetcher = vi.fn(async () => successResponse());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "@p1 你好", { mentionPersonaIds: ["p1"] });
    expect((await repository.messages(chat.id))[0]?.mentionPersonaIds).toEqual([
      "p1",
    ]);
    await expect(
      sendMessage(chat, "@p2", { mentionPersonaIds: ["p2"] }),
    ).rejects.toMatchObject({ code: "CONFIGURATION" });
    expect(await db.messages.count()).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each([
    { maxCalls: 1, maxOutputTokens: 1000, expectedIds: ["p2"] },
    { maxCalls: 10, maxOutputTokens: 2, expectedIds: ["p2", "p1"] },
  ])("多选提及保留调用上限并忽略旧输出总额：%j", async (limits) => {
    const chat = await saveGroup(limits);
    await db.spaces.update("space", {
      maxOutputTokens: limits.maxOutputTokens,
    });
    const fetcher = vi.fn(async () => successResponse("回复", 2));
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "@p2 @p1", { mentionPersonaIds: ["p2", "p1"] });
    expect(fetcher).toHaveBeenCalledTimes(limits.expectedIds.length);
    expect(
      (await repository.messages(chat.id))
        .filter((item) => item.senderType === "assistant")
        .map((item) => item.senderPersonaId),
    ).toEqual(limits.expectedIds);
  });

  it("重试多选提及中的一条回复不会重发用户消息或其他成员", async () => {
    const chat = await saveGroup();
    const fetcher = vi.fn(async () => successResponse());
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "@p1 @p2", { mentionPersonaIds: ["p1", "p2"] });
    const response = (await repository.messages(chat.id)).find(
      (item) => item.senderPersonaId === "p2",
    )!;
    await retryMessage(chat, response);
    const saved = await repository.messages(chat.id);
    expect(saved.filter((item) => item.senderType === "user")).toHaveLength(1);
    expect(saved.filter((item) => item.senderPersonaId === "p1")).toHaveLength(
      1,
    );
    expect(saved.filter((item) => item.senderPersonaId === "p2")).toHaveLength(
      2,
    );
    expect(fetcher).toHaveBeenCalledTimes(3);
  });
});

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  cancelAll();
  credentials.lock();
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await repository.saveConnection(connection);
  for (const id of ["p1", "p2", "p3"])
    await repository.savePersona(persona(id));
  await credentials.set("ref", "test-private-key");
});
afterAll(async () => {
  cancelAll();
  credentials.lock();
  await db.delete();
  vi.unstubAllGlobals();
});

describe("回复完成后的未读和即时通知", () => {
  function deliveries() {
    const dispatch = vi.spyOn(window, "dispatchEvent");
    return () =>
      dispatch.mock.calls
        .map(([event]) => event)
        .filter(
          (event) => event.type === INCOMING_MESSAGE_EVENT,
        ) as CustomEvent[];
  }

  it("离开会话后每条完成回复都更新未读版本并立即发布通知事件", async () => {
    const chat = await repository.createConversation(conversation());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => successResponse()),
    );
    const events = deliveries();
    await sendMessage(chat, "第一条");
    expect(await db.conversations.get(chat.id)).toMatchObject({
      unread: true,
      unreadRevision: 1,
    });
    expect(events()).toHaveLength(1);
    expect(events()[0]?.detail).toMatchObject({
      message: { status: "sent", content: "回复", conversationId: chat.id },
      sender: { name: "p1", avatar: "✦" },
    });
    await sendMessage(chat, "第二条");
    expect(await db.conversations.get(chat.id)).toMatchObject({
      unread: true,
      unreadRevision: 2,
    });
    expect(events()).toHaveLength(2);
    expect(await repository.markConversationRead(chat.id, Date.now(), 1)).toBe(
      false,
    );
  });

  it.each([false, true])(
    "只在真正阅读当前聊天时保持已读（页面隐藏：%s）",
    async (hidden) => {
      vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
      const chat = await repository.createConversation(conversation());
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => successResponse()),
      );
      const stop = registerConversationReader(chat.id, () => true);
      try {
        await sendMessage(chat, "你好");
        expect(await db.conversations.get(chat.id)).toMatchObject({
          unread: hidden,
          unreadRevision: 1,
        });
      } finally {
        stop();
      }
    },
  );

  it("等待回复时不提前标未读，失败回复不发送通知", async () => {
    const chat = await repository.createConversation(conversation());
    let respond!: (response: Response) => void;
    let requested!: () => void;
    const request = new Promise<void>((resolve) => (requested = resolve));
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        requested();
        return new Promise<Response>((resolve) => (respond = resolve));
      }),
    );
    const events = deliveries();
    const pending = sendMessage(chat, "你好");
    await request;
    expect((await db.conversations.get(chat.id))?.unread).toBeFalsy();
    expect(events()).toHaveLength(0);
    respond(new Response("unavailable", { status: 503 }));
    await pending;
    expect((await db.conversations.get(chat.id))?.unread).toBeFalsy();
    expect(events()).toHaveLength(0);
  });

  it("定时任务保留未读，使用任务自己的通知设置以免重复提醒", async () => {
    const chat = await repository.createConversation(conversation());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => successResponse()),
    );
    const events = deliveries();
    await sendMessage(chat, "定时内容", { hidePrompt: true });
    expect((await db.conversations.get(chat.id))?.unread).toBe(true);
    expect(events()).toHaveLength(0);
  });

  it("关闭历史也更新未读并发出通知，不持久化消息正文", async () => {
    const chat = await repository.createConversation(conversation());
    await repository.setSettings({ historyEnabled: false });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => successResponse()),
    );
    const events = deliveries();
    await sendMessage(chat, "临时消息");
    expect(await db.messages.count()).toBe(0);
    expect(await db.conversations.get(chat.id)).toMatchObject({
      unread: true,
      unreadRevision: 1,
    });
    expect(events()).toHaveLength(1);
  });
});

describe("本地消息接受确认", () => {
  it("本地持久化完成前不确认，完成后只确认一次并继续回复", async () => {
    const chat = await repository.createConversation(conversation());
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const save = repository.saveMessage.bind(repository);
    const saving = vi
      .spyOn(repository, "saveMessage")
      .mockImplementationOnce(async (message) => {
        await gate;
        return save(message);
      });
    const accepted = vi.fn();
    const fetcher = vi.fn(async () => {
      expect(accepted).toHaveBeenCalledTimes(1);
      return successResponse();
    });
    vi.stubGlobal("fetch", fetcher);
    try {
      const pending = sendMessage(chat, "先保存在本地", {
        onAccepted: accepted,
      });
      await vi.waitFor(() => expect(saving).toHaveBeenCalledTimes(1));
      expect(accepted).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
      release();
      await pending;
      expect(accepted).toHaveBeenCalledTimes(1);
      expect(fetcher).toHaveBeenCalledTimes(1);
      expect((await repository.messages(chat.id))[0]?.content).toBe(
        "先保存在本地",
      );
    } finally {
      release();
      saving.mockRestore();
    }
  });

  it("本地写入失败不确认也不发起AI请求", async () => {
    const chat = await repository.createConversation(conversation());
    const saving = vi
      .spyOn(repository, "saveMessage")
      .mockRejectedValueOnce(new Error("quota"));
    const accepted = vi.fn();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    try {
      await expect(
        sendMessage(chat, "不能丢失的草稿", { onAccepted: accepted }),
      ).rejects.toMatchObject({ code: "STORAGE" });
      expect(accepted).not.toHaveBeenCalled();
      expect(fetcher).not.toHaveBeenCalled();
      expect(await db.messages.count()).toBe(0);
    } finally {
      saving.mockRestore();
    }
  });

  it("页面确认回调异常不会阻断已保存消息的AI回复", async () => {
    const chat = await repository.createConversation(conversation());
    const accepted = vi.fn(() => {
      throw new Error("view gone");
    });
    const fetcher = vi.fn(async () => successResponse());
    vi.stubGlobal("fetch", fetcher);
    await expect(
      sendMessage(chat, "继续正常回复", { onAccepted: accepted }),
    ).resolves.toBeUndefined();
    expect(accepted).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(
      (await repository.messages(chat.id)).find(
        (message) => message.senderType === "assistant",
      ),
    ).toMatchObject({ content: "回复", status: "sent" });
  });
});

describe("轮流发言失败自动重试", () => {
  async function saveGroup(overrides: Partial<Space> = {}) {
    await repository.saveSpace(
      { ...space(10), maxRounds: 1, ...overrides },
      ["p1", "p2", "p3"].map((id, index) => ({
        spaceId: "space",
        personaId: id,
        sortOrder: index,
        isModerator: index === 0,
      })),
    );
    return repository.createConversation(conversation(true));
  }
  const brokenResponse = (content = "失败残留") =>
    new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
      { headers: { "Content-Type": "text/event-stream" } },
    );

  it.each([true, false])(
    "重试同一成员并复用消息，不重复已成功成员或污染后续上下文（保存历史：%s）",
    async (historyEnabled) => {
      const chat = await saveGroup();
      await repository.setSettings({ historyEnabled });
      const turns: string[] = [];
      const bodies: string[] = [];
      const ids: string[] = [];
      const calls: number[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: RequestInit) => {
          const runtime = chatRuntime.active[chat.id]!;
          turns.push(runtime.personaId);
          calls.push(runtime.calls);
          ids.push(getLiveMessages(chat.id)!.at(-1)!.id);
          bodies.push(String(init.body));
          if (turns.length === 2) return brokenResponse();
          return successResponse(`成功回复 ${runtime.personaId}`);
        }),
      );
      await sendMessage(chat, "请依次讨论");
      const saved = historyEnabled
        ? await repository.messages(chat.id)
        : getEphemeralMessages(chat.id);
      expect(turns).toEqual(["p1", "p2", "p2", "p3"]);
      expect(calls).toEqual([1, 2, 3, 4]);
      expect(ids[1]).toBe(ids[2]);
      const replies = saved.filter((item) => item.senderType === "assistant");
      expect(replies.map((item) => item.senderPersonaId)).toEqual([
        "p1",
        "p2",
        "p3",
      ]);
      expect(replies.every((item) => item.status === "sent")).toBe(true);
      expect(replies.every((item) => item.errorCode === undefined)).toBe(true);
      expect(saved.filter((item) => item.senderType === "user")).toHaveLength(
        1,
      );
      expect(bodies[2]).toContain("成功回复 p1");
      expect(bodies[2]).not.toContain("失败残留");
      expect(bodies[3]).toContain("成功回复 p2");
      expect(bodies[3]).not.toContain("失败残留");
      if (!historyEnabled) expect(await db.messages.count()).toBe(0);
      expect(chatRuntime.active[chat.id]).toBeUndefined();
    },
  );

  it("一个成员最多尝试三次，耗尽后继续下一位且只留一条失败记录", async () => {
    const chat = await saveGroup();
    const turns: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const current = chatRuntime.active[chat.id]!.personaId;
        turns.push(current);
        return current === "p1" ? brokenResponse() : successResponse();
      }),
    );
    await sendMessage(chat, "讨论");
    expect(turns).toEqual(["p1", "p1", "p1", "p2", "p3"]);
    const replies = (await repository.messages(chat.id)).filter(
      (item) => item.senderType === "assistant",
    );
    expect(replies).toHaveLength(3);
    expect(replies[0]).toMatchObject({
      senderPersonaId: "p1",
      status: "failed",
      content: "失败残留",
      errorCode: "NETWORK",
    });
    expect(replies.slice(1).every((item) => item.status === "sent")).toBe(true);
  });

  it.each([
    {
      maxCalls: 2,
      maxOutputTokens: 1000,
      expectedCalls: 2,
      expectedReplies: 1,
    },
    { maxCalls: 4, maxOutputTokens: 2, expectedCalls: 4, expectedReplies: 2 },
  ])("重试保留总调用上限并忽略旧输出总额：%j", async (limits) => {
    const chat = await saveGroup(limits);
    await db.spaces.update("space", {
      maxOutputTokens: limits.maxOutputTokens,
    });
    const fetcher = vi.fn(async () => brokenResponse("残留"));
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "讨论");
    expect(fetcher).toHaveBeenCalledTimes(limits.expectedCalls);
    const replies = (await repository.messages(chat.id)).filter(
      (item) => item.senderType === "assistant",
    );
    expect(replies).toHaveLength(limits.expectedReplies);
    expect(replies[0]?.senderPersonaId).toBe("p1");
  });

  it.each([401, 402, 400])(
    "不可恢复的 HTTP %s 错误不会自动重复请求同一成员",
    async (status) => {
      const chat = await saveGroup();
      const fetcher = vi.fn(async () => new Response("{}", { status }));
      vi.stubGlobal("fetch", fetcher);
      await sendMessage(chat, "讨论");
      expect(fetcher).toHaveBeenCalledTimes(3);
      expect(
        (await repository.messages(chat.id))
          .filter((item) => item.senderType === "assistant")
          .map((item) => item.senderPersonaId),
      ).toEqual(["p1", "p2", "p3"]);
    },
  );

  it("空回复也会自动重新生成一次", async () => {
    const chat = await saveGroup();
    const fetcher = vi
      .fn(async () => successResponse())
      .mockResolvedValueOnce(
        new Response("data: [DONE]\n\n", {
          headers: { "Content-Type": "text/event-stream" },
        }),
      );
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "讨论");
    expect(fetcher).toHaveBeenCalledTimes(4);
    expect(
      (await repository.messages(chat.id))
        .filter((item) => item.senderType === "assistant")
        .every((item) => item.status === "sent"),
    ).toBe(true);
  });

  it.each(["stop", "skip"] as const)(
    "等待重试时 %s 立即生效，不重新请求已失败成员",
    async (action) => {
      const chat = await saveGroup();
      const turns: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          const current = chatRuntime.active[chat.id]!.personaId;
          turns.push(current);
          return current === "p1" ? brokenResponse() : successResponse();
        }),
      );
      const pending = sendMessage(chat, "讨论");
      await vi.waitFor(() =>
        expect(chatRuntime.active[chat.id]?.phase).toContain("等待第 1 次重试"),
      );
      if (action === "stop") stopGeneration(chat.id);
      else skipCurrent(chat.id);
      await pending;
      expect(turns).toEqual(action === "stop" ? ["p1"] : ["p1", "p2", "p3"]);
      expect((await repository.messages(chat.id))[1]).toMatchObject({
        senderPersonaId: "p1",
        content: "失败残留",
        status: "failed",
      });
      expect(chatRuntime.active[chat.id]).toBeUndefined();
    },
  );

  it("重试重新检查连接期间跳过当前成员，不会因重新初始化而忽略跳过", async () => {
    const chat = await saveGroup();
    let skipOnConfiguration = false;
    const hasCredentials = credentials.has.bind(credentials);
    vi.spyOn(credentials, "has").mockImplementation((ref) => {
      if (skipOnConfiguration) {
        skipOnConfiguration = false;
        skipCurrent(chat.id);
      }
      return hasCredentials(ref);
    });
    const turns: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const current = chatRuntime.active[chat.id]!.personaId;
        turns.push(current);
        return current === "p1" ? brokenResponse() : successResponse();
      }),
    );
    const pending = sendMessage(chat, "讨论");
    await vi.waitFor(() =>
      expect(chatRuntime.active[chat.id]?.phase).toContain("等待第 1 次重试"),
    );
    skipOnConfiguration = true;
    await pending;
    expect(turns).toEqual(["p1", "p2", "p3"]);
  });

  it("重试流式生成中停止会取消请求，并保留当前收到的内容", async () => {
    const chat = await saveGroup();
    const aborted = vi.fn();
    const fetcher = vi
      .fn(
        async (_url: string, init: RequestInit) =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'data: {"choices":[{"delta":{"content":"重试中收到的内容"}}]}\n\n',
                  ),
                );
                init.signal!.addEventListener("abort", () => {
                  aborted();
                  controller.error(new DOMException("aborted", "AbortError"));
                });
              },
            }),
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      )
      .mockResolvedValueOnce(brokenResponse());
    vi.stubGlobal("fetch", fetcher);
    const pending = sendMessage(chat, "讨论");
    await vi.waitFor(() =>
      expect(getLiveMessages(chat.id)?.at(-1)?.content).toBe(
        "重试中收到的内容",
      ),
    );
    stopGeneration(chat.id);
    await pending;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(aborted).toHaveBeenCalled();
    const saved = await repository.messages(chat.id);
    expect(saved).toHaveLength(2);
    expect(saved[1]).toMatchObject({
      content: "重试中收到的内容",
      status: "cancelled",
      errorCode: "CANCELLED",
    });
  });

  it("遵守服务要求的长退避时间，不立即重试或阻塞整场讨论", async () => {
    const chat = await saveGroup();
    const fetcher = vi.fn(
      async () =>
        new Response("{}", { status: 429, headers: { "Retry-After": "60" } }),
    );
    vi.stubGlobal("fetch", fetcher);
    await sendMessage(chat, "讨论");
    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(chatRuntime.active[chat.id]).toBeUndefined();
  });
});

describe("私聊与群聊编排", () => {
  it("旧回复去掉内部角色标签后进入私聊上下文，新分片回复也不再保存标签", async () => {
    const chat = await repository.createConversation(conversation());
    const legacy: Message = {
      id: "old-tagged-reply",
      conversationId: chat.id,
      senderType: "assistant",
      senderPersonaId: "p1",
      content: "[角色：p1]\n旧回复正文",
      status: "sent",
      createdAt: 1,
    };
    await repository.saveMessage(legacy);
    expect((await db.messages.get(legacy.id))?.content).toBe(legacy.content);
    expect((await repository.messages(chat.id))[0]?.content).toBe("旧回复正文");
    expect((await repository.conversationPreviews([chat.id]))[chat.id]).toBe(
      "旧回复正文",
    );
    const requests: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        const events =
          ["[角", "色：p", "1]", "\n新的回复正文"]
            .map(
              (content) =>
                `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`,
            )
            .join("") + "data: [DONE]\n\n";
        return new Response(events, {
          headers: { "Content-Type": "text/event-stream" },
        });
      }),
    );
    await sendMessage(chat, "继续聊");
    expect(
      requests[0]!.messages.find((item) => item.role === "assistant")?.content,
    ).toBe("旧回复正文");
    expect((await repository.messages(chat.id)).at(-1)?.content).toBe(
      "新的回复正文",
    );
    expect(
      (
        await db.messages.where("conversationId").equals(chat.id).toArray()
      ).find((item) => item.id !== legacy.id && item.senderType === "assistant")
        ?.content,
    ).toBe("新的回复正文");
    await sendMessage(chat, "下一轮");
    for (const item of requests[1]!.messages.filter(
      (item) => item.role === "assistant",
    )) {
      expect(item.content).not.toContain("[角色");
      expect(item.content).not.toContain("p1");
    }
  });

  it("群聊使用伙伴名称区分其他成员，不将内部编号包装到历史正文", async () => {
    await repository.savePersona({ ...persona("p1"), name: "小春" });
    await repository.savePersona({ ...persona("p2"), name: "小夏" });
    await repository.saveSpace({ ...space(), maxRounds: 1 }, [
      { spaceId: "space", personaId: "p1", sortOrder: 0, isModerator: false },
      { spaceId: "space", personaId: "p2", sortOrder: 1, isModerator: false },
    ]);
    const chat = await repository.createConversation(conversation(true));
    const requests: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return successResponse(
          "[角色：" + (requests.length === 1 ? "p1" : "p2") + "]\n成员回复",
        );
      }),
    );
    await sendMessage(chat, "一起聊聊");
    const history = requests[1]!.messages.find(
      (item) => item.role === "assistant",
    )!.content;
    expect(history).toContain("小春");
    expect(history).toContain("成员回复");
    expect(history).not.toContain("[角色");
    expect(history).not.toContain("p1");
    expect(
      (await repository.messages(chat.id))
        .filter((item) => item.senderType === "assistant")
        .map((item) => item.content),
    ).toEqual(["成员回复", "成员回复"]);
  });

  it("连续多轮保留历史，引用单独持久化并提供给 AI", async () => {
    const chat = await repository.createConversation(conversation());
    const requests: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return successResponse("记住了");
      }),
    );
    await sendMessage(chat, "我喜欢樱花");
    const firstReply = (await repository.messages(chat.id)).find(
      (item) => item.senderType === "assistant",
    )!;
    await sendMessage(chat, "请展开这个建议", {
      replyTo: {
        messageId: firstReply.id,
        senderName: "测试角色",
        content: "去公园散步",
      },
    });
    const request = requests[1]!.messages;
    expect(request.some((item) => item.content === "我喜欢樱花")).toBe(true);
    expect(request.some((item) => item.content.includes("记住了"))).toBe(true);
    expect(request.at(-1)?.content).toContain("引用消息（测试角色）");
    expect(request.at(-1)?.content).toContain("去公园散步");
    expect(request.at(-1)?.content).toContain("请展开这个建议");
    const latestUser = (await repository.messages(chat.id))
      .filter((item) => item.senderType === "user")
      .at(-1)!;
    expect(latestUser.content).toBe("请展开这个建议");
    expect(latestUser.replyTo).toEqual({
      messageId: firstReply.id,
      senderName: "测试角色",
      content: "去公园散步",
    });
    await sendMessage(chat, "再补充一点");
    expect(
      requests[2]!.messages.some((item) => item.content.includes("去公园散步")),
    ).toBe(true);
  });

  it("旧伙伴关闭记忆标志时仍保留当前会话历史及引用原文", async () => {
    await repository.savePersona({ ...persona("p1"), memoryEnabled: false });
    const chat = await repository.createConversation(conversation());
    const requests: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return successResponse();
      }),
    );
    await sendMessage(chat, "应保留的上一轮问题");
    await sendMessage(chat, "本轮问题", {
      replyTo: { messageId: "source", senderName: "用户", content: "引用正文" },
    });
    expect(
      requests[1]!.messages.some((item) =>
        item.content.includes("应保留的上一轮问题"),
      ),
    ).toBe(true);
    expect(requests[1]!.messages.at(-1)?.content).toContain("引用正文");
  });

  it("新回复按原用户 ID 重试，引用快照保持独立并排除后续轮次", async () => {
    const chat = await repository.createConversation(conversation());
    const requests: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return successResponse();
      }),
    );
    await sendMessage(chat, "最初的问题", {
      replyTo: {
        messageId: "quoted-source",
        senderName: "伙伴",
        content: "引用材料",
      },
    });
    const original = await repository.messages(chat.id);
    const reply = original.find(
      (message) => message.senderType === "assistant",
    )!;
    const user = original.find((message) => message.senderType === "user")!;
    expect(reply.promptMessageId).toBe(user.id);
    expect(reply.replyTo).toBeUndefined();
    await sendMessage(chat, "后续轮次的问题");
    await retryMessage(chat, reply);
    expect(requests.at(-1)!.messages.at(-1)?.content).toContain("最初的问题");
    expect(requests.at(-1)!.messages.at(-1)?.content).toContain("引用材料");
    expect(
      requests
        .at(-1)!
        .messages.some((message) => message.content.includes("后续轮次")),
    ).toBe(false);
    expect((await repository.messages(chat.id)).at(-1)?.promptMessageId).toBe(
      user.id,
    );
  });

  it("旧任务与私聊历史交错时，合并前关联原提问，重试不会错用另一会话的问题", async () => {
    const chat = await repository.createConversation(conversation());
    await db.conversations.add({
      ...chat,
      id: "legacy-task",
      kind: "task_run",
    } as unknown as Conversation);
    await repository.saveMessages([
      {
        id: "task-user",
        conversationId: "legacy-task",
        senderType: "user",
        content: "任务原问题",
        status: "sent",
        createdAt: 10,
      },
      {
        id: "private-user",
        conversationId: chat.id,
        senderType: "user",
        content: "私聊原问题",
        status: "sent",
        createdAt: 20,
      },
      {
        id: "private-answer",
        conversationId: chat.id,
        senderType: "assistant",
        senderPersonaId: "p1",
        content: "私聊旧回答",
        status: "sent",
        createdAt: 25,
      },
      {
        id: "task-answer",
        conversationId: "legacy-task",
        senderType: "assistant",
        senderPersonaId: "p1",
        content: "任务旧回答",
        status: "sent",
        createdAt: 30,
      },
    ]);
    await repository.initialize();
    expect(await db.conversations.count()).toBe(1);
    const taskReply = (await db.messages.get("task-answer"))!;
    const privateReply = (await db.messages.get("private-answer"))!;
    expect(taskReply).toMatchObject({
      conversationId: chat.id,
      promptMessageId: "task-user",
    });
    expect(privateReply).toMatchObject({
      conversationId: chat.id,
      promptMessageId: "private-user",
    });
    const requests: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        requests.push(JSON.parse(String(init.body)));
        return successResponse();
      }),
    );
    await retryMessage(chat, taskReply);
    expect(requests.at(-1)!.messages.at(-1)?.content).toBe("任务原问题");
    expect(
      requests
        .at(-1)!
        .messages.some((message) => message.content.includes("私聊原问题")),
    ).toBe(false);
    await retryMessage(chat, privateReply);
    expect(requests.at(-1)!.messages.at(-1)?.content).toBe("私聊原问题");
  });

  it("原提问已删除时保留可恢复备份，但不错误重试其他提问", async () => {
    const chat = await repository.createConversation(conversation());
    await repository.saveMessages([
      {
        id: "unrelated",
        conversationId: chat.id,
        senderType: "user",
        content: "其他问题",
        status: "sent",
        createdAt: 10,
      },
      {
        id: "orphan-answer",
        conversationId: chat.id,
        senderType: "assistant",
        senderPersonaId: "p1",
        promptMessageId: "deleted-source",
        content: "保留的回复",
        status: "sent",
        createdAt: 20,
      },
    ]);
    const reply = (await db.messages.get("orphan-answer"))!;
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    await expect(retryMessage(chat, reply)).rejects.toMatchObject({
      code: "CONFIGURATION",
    });
    expect(fetch).not.toHaveBeenCalled();
    const backup = await repository.exportData();
    await repository.importData(backup);
    expect((await db.messages.get(reply.id))?.promptMessageId).toBe(
      "deleted-source",
    );
  });
  it("旧记忆开关关闭时仍发送已导入的性格和长期记忆", async () => {
    await repository.savePersona({
      ...persona("p1"),
      systemPrompt: "性格：直率简洁",
      memory: "私聊长期记忆：用户喜欢樱花",
      memoryEnabled: false,
    });
    const chat = conversation();
    await repository.createConversation(chat);
    const bodies: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        return successResponse();
      }),
    );
    await sendMessage(chat, "你好");
    const body = JSON.parse(bodies[0]!) as {
      messages: { role: string; content: string }[];
    };
    expect(body.messages.find((m) => m.role === "system")?.content).toContain(
      "性格：直率简洁",
    );
    expect(body.messages.find((m) => m.role === "system")?.content).toContain(
      "私聊长期记忆：用户喜欢樱花",
    );
  });
  it("群聊中每个 AI 只携带自己的长期记忆", async () => {
    await repository.savePersona({
      ...persona("p1"),
      memory: "甲角色的独有记忆",
    });
    await repository.savePersona({
      ...persona("p2"),
      memory: "乙角色的独有记忆",
    });
    await repository.saveSpace({ ...space(), maxRounds: 1 }, [
      { spaceId: "space", personaId: "p1", sortOrder: 0, isModerator: false },
      { spaceId: "space", personaId: "p2", sortOrder: 1, isModerator: false },
    ]);
    const chat = conversation(true);
    await repository.createConversation(chat);
    const prompts: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as {
          messages: { role: string; content: string }[];
        };
        prompts.push(
          body.messages.find((m) => m.role === "system")?.content || "",
        );
        return successResponse();
      }),
    );
    await sendMessage(chat, "一起聊聊");
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("甲角色的独有记忆");
    expect(prompts[0]).not.toContain("乙角色的独有记忆");
    expect(prompts[1]).toContain("乙角色的独有记忆");
    expect(prompts[1]).not.toContain("甲角色的独有记忆");
  });
  it("二百条以前的助理记录可按目标上下文重试，不混入后续轮次", async () => {
    const chat = conversation();
    await repository.createConversation(chat);
    const records: Message[] = Array.from({ length: 240 }, (_, index) => ({
      id: "history-" + String(index).padStart(3, "0"),
      conversationId: chat.id,
      senderType: index % 2 ? "assistant" : "user",
      ...(index % 2 ? { senderPersonaId: "p1" } : {}),
      content:
        index === 0
          ? "最早的目标问题"
          : index === 1
            ? "目标旧回答"
            : "后续记录" + index,
      status: "sent",
      createdAt: 100 + index,
    }));
    await repository.saveMessages(records);
    let body = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        body = String(init.body);
        return successResponse("旧问题的新回答");
      }),
    );
    await retryMessage(chat, records[1]!);
    expect(body).toContain("最早的目标问题");
    expect(body).not.toMatch(/目标旧回答|后续记录/);
    expect((await repository.messages(chat.id)).at(-1)?.content).toBe(
      "旧问题的新回答",
    );
    expect(await db.messages.count()).toBe(241);
  });

  it("超过二百条连续助理发言时按游标找到最近用户，不全库读取", async () => {
    const chat = conversation();
    await repository.createConversation(chat);
    const user: Message = {
      id: "u",
      conversationId: chat.id,
      senderType: "user",
      content: "长讨论的原问题",
      status: "sent",
      createdAt: 100,
    };
    const replies: Message[] = Array.from({ length: 220 }, (_, index) => ({
      id: "reply-" + String(index).padStart(3, "0"),
      conversationId: chat.id,
      senderType: "assistant",
      senderPersonaId: "p1",
      content: "讨论发言" + index,
      status: "sent",
      createdAt: 101 + index,
    }));
    await repository.saveMessages([user, ...replies]);
    const read = vi.spyOn(repository, "messages");
    let body = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        body = String(init.body);
        return successResponse();
      }),
    );
    await retryMessage(chat, replies.at(-1)!);
    expect(body).toContain("长讨论的原问题");
    expect(body).not.toContain("讨论发言");
    expect(
      read.mock.calls.every((call) => call[2] === undefined || call[2] === 200),
    ).toBe(true);
    expect(read.mock.calls.some((call) => typeof call[1] === "object")).toBe(
      true,
    );
  });

  it("关闭历史后仍可读取旧数据库上下文与重试，所有新内容只保留内存", async () => {
    const chat = conversation();
    await repository.createConversation({ ...chat, summary: "旧摘要" });
    const original: Message[] = [
      {
        id: "u1",
        conversationId: chat.id,
        senderType: "user",
        content: "旧历史问题",
        status: "sent",
        createdAt: 100,
      },
      {
        id: "a1",
        conversationId: chat.id,
        senderType: "assistant",
        senderPersonaId: "p1",
        content: "旧历史回答",
        status: "sent",
        createdAt: 101,
      },
    ];
    await repository.saveMessages(original);
    await repository.setSettings({ historyEnabled: false });
    const bodies: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        return successResponse("新的内存回答");
      }),
    );
    await sendMessage(chat, "当前的新问题");
    expect(bodies[0]).toContain("旧历史问题");
    expect(bodies[0]).toContain("旧历史回答");
    await retryMessage(chat, original[1]!);
    expect(bodies[1]).toContain("旧历史问题");
    expect(bodies[1]).not.toMatch(/旧历史回答|当前的新问题|新的内存回答/);
    const memory = getEphemeralMessages(chat.id);
    expect(
      memory.some((message) => message.id === "u1" || message.id === "a1"),
    ).toBe(false);
    expect(
      memory.filter((message) => message.senderType === "assistant"),
    ).toHaveLength(2);
    await sendMessage(chat, "", { summary: true });
    expect(bodies[2]).toContain("当前的新问题");
    expect((await db.conversations.get(chat.id))?.summary).toBe("旧摘要");
    expect(
      (await db.messages.toArray()).sort((a, b) => a.createdAt - b.createdAt),
    ).toEqual(original);
  });

  it("主动总结成功后更新会话摘要，不增加重复用户消息", async () => {
    const chat = conversation();
    await repository.createConversation(chat);
    await repository.saveMessage({
      id: "question",
      conversationId: chat.id,
      senderType: "user",
      content: "今天安排什么",
      status: "sent",
      createdAt: 2,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => successResponse("先完成项目，再休息。")),
    );
    await sendMessage(chat, "", { summary: true });
    expect((await db.conversations.get(chat.id))?.summary).toBe(
      "先完成项目，再休息。",
    );
    const messages = await repository.messages(chat.id);
    expect(messages.filter((m) => m.senderType === "user")).toHaveLength(1);
    expect(messages.at(-1)).toMatchObject({
      status: "sent",
      content: "先完成项目，再休息。",
    });
  });

  it("失败总结保留部分文本但不覆盖上次完整摘要", async () => {
    const chat = conversation();
    await repository.createConversation({ ...chat, summary: "完整的旧摘要" });
    await repository.saveMessage({
      id: "question",
      conversationId: chat.id,
      senderType: "user",
      content: "请整理",
      status: "sent",
      createdAt: 2,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            'data: {"choices":[{"delta":{"content":"半截总结"}}]}\n\n',
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      ),
    );
    await sendMessage(chat, "", { summary: true });
    expect((await db.conversations.get(chat.id))?.summary).toBe("完整的旧摘要");
    expect((await repository.messages(chat.id)).at(-1)).toMatchObject({
      status: "failed",
      content: "半截总结",
      errorCode: "NETWORK",
    });
  });

  it("关闭历史时成功总结仅留在内存，不写入业务摘要或消息", async () => {
    const chat = conversation();
    await repository.createConversation({ ...chat, summary: "原摘要" });
    await repository.setSettings({ historyEnabled: false });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => successResponse("当前页面总结")),
    );
    await sendMessage(chat, "仅本页的问题");
    await sendMessage(chat, "", { summary: true });
    expect((await db.conversations.get(chat.id))?.summary).toBe("原摘要");
    expect(await db.messages.count()).toBe(0);
  });

  it("流式内容实时可读，停止保留部分文本且底层请求取消", async () => {
    const chat = conversation();
    await repository.createConversation(chat);
    const aborted = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: string, init: RequestInit) =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(
                  encoder.encode(
                    'data: {"choices":[{"delta":{"content":"保留内容"}}]}\n\n',
                  ),
                );
                init.signal!.addEventListener("abort", () => {
                  aborted();
                  controller.error(new DOMException("aborted", "AbortError"));
                });
              },
            }),
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      ),
    );
    const pending = sendMessage(chat, "请回复");
    await vi.waitFor(() =>
      expect(getLiveMessages(chat.id)?.at(-1)?.content).toBe("保留内容"),
    );
    expect(chatRuntime.active[chat.id]).toBeDefined();
    stopGeneration(chat.id);
    await pending;
    const saved = await repository.messages(chat.id);
    expect(saved.at(-1)).toMatchObject({
      content: "保留内容",
      status: "cancelled",
      errorCode: "CANCELLED",
    });
    expect(aborted).toHaveBeenCalled();
    expect(chatRuntime.active[chat.id]).toBeUndefined();
    expect(getLiveMessages(chat.id)).toBeUndefined();
  });

  it("群聊串行遵守总调用上限，不再自动调用额外角色", async () => {
    await repository.saveSpace(
      space(2),
      ["p1", "p2", "p3"].map((id, i) => ({
        spaceId: "space",
        personaId: id,
        sortOrder: i,
        isModerator: i === 0,
      })),
    );
    const chat = conversation(true);
    await repository.createConversation(chat);
    const mock = vi.fn(async () => successResponse());
    vi.stubGlobal("fetch", mock);
    await sendMessage(chat, "讨论这个问题");
    expect(mock).toHaveBeenCalledTimes(2);
    const saved = await repository.messages(chat.id);
    expect(
      saved
        .filter((m) => m.senderType === "assistant")
        .map((m) => m.senderPersonaId),
    ).toEqual(["p1", "p2"]);
    expect(saved.every((m) => m.status === "sent")).toBe(true);
  });

  it("旧群聊的输出总额不再中断成员回复，单次模型输出上限保留", async () => {
    await repository.saveSpace(
      { ...space(10), maxRounds: 1 },
      ["p1", "p2", "p3"].map((id, i) => ({
        spaceId: "space",
        personaId: id,
        sortOrder: i,
        isModerator: i === 0,
      })),
    );
    await db.spaces.update("space", { maxOutputTokens: 2 });
    const chat = conversation(true);
    await repository.createConversation(chat);
    const outputLimits: number[] = [];
    const mock = vi.fn(async (_url: string, init: RequestInit) => {
      outputLimits.push(JSON.parse(String(init.body)).max_tokens);
      return successResponse("回复", 2);
    });
    vi.stubGlobal("fetch", mock);
    await sendMessage(chat, "讨论");
    expect(mock).toHaveBeenCalledTimes(3);
    expect(outputLimits).toEqual([undefined, undefined, undefined]);
  });

  it("重试产生新记录，上下文排除旧回复与后续轮次", async () => {
    const chat = conversation();
    await repository.createConversation(chat);
    await repository.saveMessages([
      {
        id: "u1",
        conversationId: chat.id,
        senderType: "user",
        content: "原始问题",
        status: "sent",
        createdAt: 100,
      },
      {
        id: "a1",
        conversationId: chat.id,
        senderType: "assistant",
        senderPersonaId: "p1",
        content: "旧回复",
        status: "sent",
        createdAt: 101,
      },
      {
        id: "u2",
        conversationId: chat.id,
        senderType: "user",
        content: "后续问题",
        status: "sent",
        createdAt: 102,
      },
      {
        id: "a2",
        conversationId: chat.id,
        senderType: "assistant",
        senderPersonaId: "p1",
        content: "失败残留",
        status: "failed",
        createdAt: 103,
      },
    ]);
    let body = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        body = String(init.body);
        return successResponse("重新生成");
      }),
    );
    const original = (await repository.messages(chat.id)).find(
      (m) => m.id === "a1",
    )!;
    await retryMessage(chat, original);
    expect(body).toContain("原始问题");
    expect(body).not.toMatch(/旧回复|后续问题|失败残留/);
    const saved = await repository.messages(chat.id);
    expect(saved.find((m) => m.id === "a1")?.content).toBe("旧回复");
    expect(saved.at(-1)?.content).toBe("重新生成");
    expect(saved.filter((m) => m.senderType === "user")).toHaveLength(2);
  });

  it("关闭历史记录后仅在内存保留消息", async () => {
    const chat = conversation();
    await repository.createConversation(chat);
    await repository.setSettings({ historyEnabled: false });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => successResponse()),
    );
    await sendMessage(chat, "不落库");
    expect(await db.messages.count()).toBe(0);
  });

  it("主持人忽略旧输出总额，选人失败时按固定顺序回退并预留总结次数", async () => {
    await repository.saveSpace(
      { ...space(3), turnPolicy: "moderator", maxRounds: 1 },
      ["p1", "p2", "p3"].map((id, i) => ({
        spaceId: "space",
        personaId: id,
        sortOrder: i,
        isModerator: i === 0,
      })),
    );
    await db.spaces.update("space", { maxOutputTokens: 1 });
    const chat = conversation(true);
    await repository.createConversation(chat);
    const mock = vi.fn(async () => successResponse("无效调度文本"));
    vi.stubGlobal("fetch", mock);
    await sendMessage(chat, "讨论");
    expect(mock).toHaveBeenCalledTimes(3);
    const saved = await repository.messages(chat.id);
    expect(
      saved
        .filter((m) => m.senderType === "assistant")
        .map((m) => m.senderPersonaId),
    ).toEqual(["p1", "p1"]);
    const last = mock.mock.calls.at(-1) as unknown as [string, RequestInit];
    expect(String(last[1].body)).toContain("总结");
  });
});
