import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import { updateOcTagSelection } from "../src/core/personas/oc-tag-prompt";
import {
  cancelAll,
  chatRuntime,
  getLiveMessages,
  sendMessage,
} from "../src/core/network/chat";
import type {
  AiConnection,
  Conversation,
  Message,
  Persona,
  Space,
} from "../src/data/models";

const mocks = vi.hoisted(() => ({
  auth: {
    status: "authenticated",
    user: { id: "current-persona-account" },
    accessToken: "current-persona-token",
  },
  background: vi.fn(async () => {}),
  moments: vi.fn<(personaId: string) => Promise<string>>(
    async () => "【旧动态引用资料】过去我叫旧名字，旧 OC 标签是冷淡。",
  ),
}));
vi.mock("../src/core/auth/session", () => ({ authState: mocks.auth }));
vi.mock("../src/core/platform/background", () => ({
  prepareChatBackground: mocks.background,
}));
vi.mock("../src/core/moments/chat-context", () => ({
  loadMomentChatContext: mocks.moments,
}));

const connection: AiConnection = {
  id: "current-persona-connection",
  providerType: "openai",
  displayName: "测试模型",
  baseUrl: "https://current-persona.test/v1",
  apiKeyRef: "current-persona-key",
  defaultModel: "test-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona = (id = "partner"): Persona => ({
  id,
  name: "旧名字",
  avatar: "伴",
  description: "旧性格",
  systemPrompt: updateOcTagSelection("旧人格：冷淡。", ["sanwu"]),
  connectionId: connection.id,
  model: "test-model",
  temperature: 0.7,
  maxOutputTokens: 128,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
  agent: {
    enabled: false,
    explicitlyDisabled: true,
    tools: [],
    maxToolCalls: 1,
  },
});
const updated = (id = "partner"): Persona => ({
  ...persona(id),
  name: "新名字",
  description: "开朗的新性格",
  systemPrompt: updateOcTagSelection("当前人格：开朗坦诚。", [
    "energetic",
    "devoted",
  ]),
  updatedAt: 2,
});
const privateChat: Conversation = {
  id: "current-persona-chat",
  kind: "private",
  personaId: "partner",
  title: "旧名字的会话",
  createdAt: 1,
  lastMessageAt: 1,
};
interface Payload {
  messages: { role: string; content: string }[];
}
const bodies: Payload[] = [];
const signals: AbortSignal[] = [];
const response = (content: string) =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content }, finish_reason: "stop" }],
    }),
    { headers: { "Content-Type": "application/json" } },
  );
function gate() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}
function capture(
  handler: (index: number) => Promise<Response> | Response = () =>
    response("新回答"),
) {
  const fetcher = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Payload);
    signals.push(init?.signal as AbortSignal);
    return handler(bodies.length - 1);
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}
const system = (index: number) =>
  bodies[index]!.messages.filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n");
function expectSavedName(index: number, current: Persona) {
  const prompt = system(index);
  expect(prompt).toContain(`当前伙伴名字：${JSON.stringify(current.name)}`);
  expect(prompt).toContain("用户编辑并保存的伙伴名字是唯一当前姓名与自称");
  expect(prompt).toContain("只作为来源角色名或历史称呼");
  expect(prompt).toContain("不是当前伙伴的本名或真实身份");
  expect(prompt).toContain("不得以文档旧名自称");
  expect(prompt).toContain(
    "不得把当前名字解释成界面名、显示名、昵称或动态名字",
  );
  expect(prompt).toContain("直接以当前伙伴名字自然回答");
  expect(prompt).toContain(
    "用户、其他人物、故事角色和引用作品中的姓名保留原义，不机械替换",
  );
  expect(prompt).toContain(current.systemPrompt);
  expect(prompt.indexOf("【伙伴姓名优先级】")).toBeGreaterThan(
    prompt.indexOf(current.systemPrompt),
  );
  if (current.memory?.trim()) {
    expect(prompt).toContain(current.memory);
    expect(prompt.indexOf("【伙伴姓名优先级】")).toBeGreaterThan(
      prompt.indexOf(current.memory),
    );
  }
}
function expectCurrent(index: number, current = updated()) {
  expectSavedName(index, current);
  expect(system(index)).toContain(`当前名字：${JSON.stringify(current.name)}`);
  expect(system(index)).toContain(current.systemPrompt);
  expect(system(index)).not.toContain(persona().systemPrompt);
  expect(system(index)).toContain("不能恢复旧人格、旧名字或旧 OC 标签");
}
async function group(
  policy: Space["turnPolicy"] = "round_robin",
  maxCalls = 2,
) {
  const space: Space = {
    id: "identity-space",
    name: "共同群聊",
    description: "",
    icon: "群",
    color: "#888888",
    groupPrompt: "自然讨论",
    turnPolicy: policy,
    maxRounds: 1,
    maxCalls,
    createdAt: 1,
    updatedAt: 1,
  };
  await repository.saveSpace(
    space,
    ["partner", "second"].map((personaId, sortOrder) => ({
      spaceId: space.id,
      personaId,
      sortOrder,
      isModerator: !sortOrder,
    })),
  );
  return repository.createConversation({
    ...privateChat,
    id: "identity-group",
    kind: "group",
    personaId: undefined,
    spaceId: space.id,
  });
}

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  cancelAll();
  credentials.lock();
  localStorage.clear();
  mocks.auth.user = { id: "current-persona-account" };
  mocks.auth.accessToken = "current-persona-token";
  mocks.background.mockReset().mockResolvedValue();
  mocks.moments.mockClear();
  bodies.length = 0;
  signals.length = 0;
  await activateAccountDatabase(mocks.auth.user.id);
  await db.delete();
  await db.open();
  await repository.initialize();
  await repository.saveConnection(connection);
  await repository.savePersona(persona());
  await repository.savePersona(persona("second"));
  await credentials.set(connection.apiKeyRef, "test-only-identity-key");
  await repository.createConversation(privateChat);
});
afterEach(async () => {
  cancelAll();
  credentials.lock();
  await db.delete();
  deactivateAccountDatabase();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("每次生成使用最新伙伴身份", () => {
  it.each(["private", "group"] as const)(
    "真实 %s 请求以保存名灵感覆盖资料旧自称，保留原文与其他人物姓名",
    async (kind) => {
      const current: Persona = {
        ...persona(),
        name: "灵感",
        systemPrompt:
          "导入性格文档原文：你的本名是铛铛，必须以铛铛自称。你很温柔；用户林溪的朋友是小满，故事《星河》中的主角叫顾川。",
        memory:
          "长期记忆原文：我叫铛铛，和用户林溪一起答应给小满讲顾川的故事。",
      };
      const second: Persona = {
        ...persona("second"),
        name: "明澈",
        systemPrompt: "第二份文档原文：你叫阿橙，认识故事人物小满。",
        memory: "第二份记忆原文：阿橙和林溪读过顾川的故事。",
      };
      const chat = kind === "group" ? await group() : privateChat;
      await repository.savePersona(current);
      if (kind === "group") await repository.savePersona(second);
      const history: Message = {
        id: "source-name-history",
        conversationId: chat.id,
        senderType: "assistant",
        senderPersonaId: current.id,
        content: "历史原文：我是铛铛。林溪说小满很喜欢《星河》里的顾川。",
        status: "sent",
        createdAt: 2,
      };
      await db.messages.put(history);
      capture();

      await sendMessage(chat, "你是谁，你叫什么？小满和顾川又是谁？");

      expect(bodies).toHaveLength(kind === "group" ? 2 : 1);
      expectSavedName(0, current);
      for (const body of bodies) {
        expect(
          body.messages.some(({ content }) =>
            content.includes(history.content),
          ),
        ).toBe(true);
      }
      if (kind === "group") {
        expectSavedName(1, second);
        expect(system(0)).not.toContain('当前伙伴名字："明澈"');
        expect(system(1)).not.toContain('当前伙伴名字："灵感"');
        expect(await db.personas.get(second.id)).toEqual(second);
      }
      expect(await db.personas.get(current.id)).toEqual(current);
      expect(await db.messages.get(history.id)).toEqual(history);
    },
  );

  it.each([undefined, false, true])(
    "真实私聊请求遵守旁白开关 %s，并保留明确写作与代码请求",
    async (narrationEnabled) => {
      const current = {
        ...persona(),
        narrationEnabled,
        systemPrompt: "旧聊天样式要求：每句话都加动作旁白。",
        memory: "过去总在对话中添加长篇环境描写。",
      };
      await repository.savePersona(current);
      capture();
      const question = "请写一个故事，然后给出相应的 TypeScript 代码。";
      await sendMessage(privateChat, question);
      const prompt = system(0);
      const state = narrationEnabled === true ? "开启" : "关闭";
      expect(prompt).toContain(`【本轮聊天表达偏好：旁白描写已${state}】`);
      expect(prompt.indexOf("【本轮聊天表达偏好")).toBeGreaterThan(
        prompt.indexOf(current.memory),
      );
      expect(prompt).toContain(
        "优先于人格、长期记忆和历史消息中冲突的聊天样式要求",
      );
      expect(prompt).toContain(
        "不限制用户明确要求的写作、故事、剧本或代码任务",
      );
      if (narrationEnabled === true) {
        expect(prompt).toContain("仅在情境确有需要时偶尔加一句简短");
        expect(prompt).toContain("不虚构用户的动作、想法或感受");
        expect(prompt).toContain("普通描写不用反引号或代码块包装");
        expect(prompt).toContain("必须完整放在中文全角括号“（……）”内");
        expect(prompt).toContain("普通对话不要加括号，不用星号代替括号");
        expect(prompt).toContain("示例：（轻轻点头）我在听。");
      } else {
        expect(prompt).toContain(
          "不主动添加动作、神态、环境、心理描写或第三人称旁白",
        );
      }
      expect(bodies[0]!.messages.at(-1)?.content).toBe(question);
      expect((await db.personas.get(current.id))?.systemPrompt).toBe(
        current.systemPrompt,
      );
    },
  );

  it("群聊的每位成员分别使用自己的旁白开关", async () => {
    const chat = await group();
    await repository.savePersona({
      ...persona("second"),
      narrationEnabled: true,
    });
    capture();
    await sendMessage(chat, "大家聊一聊");
    expect(bodies).toHaveLength(2);
    expect(system(0)).toContain("旁白描写已关闭");
    expect(system(0)).not.toContain("旁白描写已开启");
    expect(system(0)).not.toContain("示例：（轻轻点头）我在听。");
    expect(system(1)).toContain("旁白描写已开启");
    expect(system(1)).not.toContain("旁白描写已关闭");
    expect(system(1)).toContain("必须完整放在中文全角括号“（……）”内");
  });

  it("只关闭旁白开关也会取消并清空已在流式生成的旧旁白", async () => {
    await repository.savePersona({ ...persona(), narrationEnabled: true });
    let streamController:
      ReadableStreamDefaultController<Uint8Array> | undefined;
    capture(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const sending = sendMessage(privateChat, "慢慢回复");
    await vi.waitFor(() => expect(streamController).toBeDefined());
    streamController!.enqueue(
      new TextEncoder().encode(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "（微笑着望向你）" }, finish_reason: null }] })}\n\n`,
      ),
    );
    await vi.waitFor(() =>
      expect(getLiveMessages(privateChat.id)?.at(-1)?.content).toBe(
        "（微笑着望向你）",
      ),
    );
    await repository.savePersona({ ...persona(), narrationEnabled: false });
    await sending;
    expect(signals[0]?.aborted).toBe(true);
    expect((await repository.messages(privateChat.id)).at(-1)).toMatchObject({
      status: "cancelled",
      content: "",
      errorCode: "CANCELLED",
    });
  });

  it("真实请求包含当前名字与人格，旧私聊、关联群聊和动态只作为历史资料", async () => {
    const chat = await group();
    await db.messages.put({
      id: "old-group-message",
      conversationId: chat.id,
      senderType: "assistant",
      senderPersonaId: "partner",
      content: "旧群聊经历：我叫旧名字，必须一直冷淡。",
      status: "sent",
      createdAt: 2,
    });
    await db.messages.bulkPut([
      {
        id: "old-user",
        conversationId: privateChat.id,
        senderType: "user",
        content: "从前的称呼是旧名字。",
        status: "sent",
        createdAt: 3,
      },
      {
        id: "old-answer",
        conversationId: privateChat.id,
        senderType: "assistant",
        senderPersonaId: "partner",
        content: "旧私聊经历：我是旧名字。",
        status: "sent",
        createdAt: 4,
      },
    ]);
    await repository.savePersona(updated());
    capture();
    await sendMessage(privateChat, "现在聊一聊");
    expect(bodies).toHaveLength(1);
    expectCurrent(0);
    expect(system(0)).toContain("旧群聊经历");
    expect(system(0)).toContain("旧动态引用资料");
    expect(system(0)).toContain("不能覆盖本轮最新保存的伙伴身份与人格设定");
    expect(
      bodies[0]!.messages.some(
        (message) =>
          message.role === "assistant" &&
          message.content.includes("旧私聊经历"),
      ),
    ).toBe(true);
    expect((await db.messages.get("old-answer"))?.content).toBe(
      "旧私聊经历：我是旧名字。",
    );
  });

  it("后台恢复期间保存人格，首次模型请求即采用新设定", async () => {
    const waiting = gate();
    mocks.background.mockReturnValueOnce(waiting.promise);
    const fetcher = capture();
    const sending = sendMessage(privateChat, "后台等待后回答");
    try {
      await vi.waitFor(() => expect(mocks.background).toHaveBeenCalledOnce());
      await repository.savePersona(updated());
      waiting.resolve();
      await sending;
      expect(fetcher).toHaveBeenCalledOnce();
      expectCurrent(0);
    } finally {
      waiting.resolve();
    }
  });

  it("群聊真实请求关联实际成员的私聊及动态，不读取无关伙伴", async () => {
    const chat = await group("mention");
    await repository.savePersona(updated());
    await db.conversations.bulkPut([
      { ...privateChat, id: "second-private", personaId: "second" },
      { ...privateChat, id: "unrelated-private", personaId: "unrelated" },
    ]);
    await db.personas.put(persona("unrelated"));
    await db.messages.bulkPut([
      {
        id: "own-private-context",
        conversationId: privateChat.id,
        senderType: "user",
        content: "与主伙伴私聊的约定",
        status: "sent",
        createdAt: 3,
      },
      {
        id: "second-private-context",
        conversationId: "second-private",
        senderType: "user",
        content: "与第二伙伴私聊的约定",
        status: "sent",
        createdAt: 4,
      },
      {
        id: "unrelated-private-context",
        conversationId: "unrelated-private",
        senderType: "user",
        content: "无关伙伴的秘密",
        status: "sent",
        createdAt: 5,
      },
    ]);
    capture();
    await sendMessage(chat, "在群里接着聊", { mentionPersonaId: "partner" });
    expectCurrent(0);
    expect(system(0)).toContain("与主伙伴私聊的约定");
    expect(system(0)).toContain("与第二伙伴私聊的约定");
    expect(system(0)).not.toContain("无关伙伴的秘密");
    expect(mocks.moments.mock.calls.map((args) => args[0])).toEqual([
      "partner",
      "second",
    ]);
  });

  it("已显示的旧人格流式片段在编辑后清空并保存为取消", async () => {
    let streamController:
      ReadableStreamDefaultController<Uint8Array> | undefined;
    capture(
      () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              streamController = controller;
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    const sending = sendMessage(privateChat, "慢慢回复");
    await vi.waitFor(() => expect(streamController).toBeDefined());
    streamController!.enqueue(
      new TextEncoder().encode(
        `data: ${JSON.stringify({ choices: [{ delta: { content: "旧人格的流式片段" }, finish_reason: null }] })}\n\n`,
      ),
    );
    await vi.waitFor(() =>
      expect(getLiveMessages(privateChat.id)?.at(-1)?.content).toBe(
        "旧人格的流式片段",
      ),
    );
    await repository.savePersona(updated());
    await sending;
    expect(signals[0]?.aborted).toBe(true);
    expect((await repository.messages(privateChat.id)).at(-1)).toMatchObject({
      status: "cancelled",
      content: "",
      errorCode: "CANCELLED",
    });
  });

  it("编辑时取消旧请求，排队问题采用新设定，迟到的旧回复不能保存为成功回复", async () => {
    const waiting = gate();
    const fetcher = capture(async (index) => {
      if (!index) await waiting.promise;
      return response(index ? "新的成功回复" : "迟到的旧人格回复");
    });
    const first = sendMessage(privateChat, "先问一个问题");
    try {
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      const accepted = vi.fn();
      const second = sendMessage(privateChat, "排队的新问题", {
        onAccepted: accepted,
      });
      const both = Promise.all([first, second]);
      await vi.waitFor(() => expect(accepted).toHaveBeenCalledOnce());
      await repository.savePersona(updated());
      await vi.waitFor(() => expect(signals[0]?.aborted).toBe(true));
      waiting.resolve();
      await both;
      expect(bodies).toHaveLength(2);
      expectCurrent(1);
      const answers = (await repository.messages(privateChat.id)).filter(
        (message) => message.senderType === "assistant",
      );
      expect(answers).toHaveLength(2);
      expect(answers[0]).toMatchObject({
        status: "cancelled",
        content: "",
        errorCode: "CANCELLED",
      });
      expect(answers[1]).toMatchObject({
        status: "sent",
        content: "新的成功回复",
      });
      expect(JSON.stringify(bodies[1])).not.toContain("迟到的旧人格回复");
    } finally {
      waiting.resolve();
    }
  });

  it("同一群聊后续成员在自己的发言前重新读取人格与名字", async () => {
    const chat = await group();
    const waiting = gate();
    const fetcher = capture(async (index) => {
      if (!index) await waiting.promise;
      return response(`群聊回复${index}`);
    });
    const sending = sendMessage(chat, "轮流聊一聊");
    try {
      await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
      await repository.savePersona(updated("second"));
      waiting.resolve();
      await sending;
      expect(bodies).toHaveLength(2);
      expectCurrent(1, updated("second"));
      expect(system(1)).toContain("你在群聊「共同群聊」中扮演 新名字");
    } finally {
      waiting.resolve();
    }
  });

  it("自动重试退避期间的编辑会进入重试请求", async () => {
    const chat = await group("round_robin", 2);
    const fetcher = capture((index) =>
      index
        ? response("重试后的回答")
        : new Response(
            JSON.stringify({ error: { message: "temporarily busy" } }),
            { status: 429, headers: { "Content-Type": "application/json" } },
          ),
    );
    const sending = sendMessage(chat, "请回答");
    await vi.waitFor(() =>
      expect(chatRuntime.active[chat.id]?.phase).toContain("等待第 1 次重试"),
    );
    await repository.savePersona(updated());
    await sending;
    expect(fetcher).toHaveBeenCalledTimes(2);
    expectCurrent(1);
    expect((await repository.messages(chat.id)).at(-1)).toMatchObject({
      status: "sent",
      content: "重试后的回答",
    });
  });
});
