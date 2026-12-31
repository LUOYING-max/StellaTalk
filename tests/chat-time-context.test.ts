import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import { buildMessageTimeContext } from "../src/core/network/time-context";
import { appendDailyMemory } from "../src/core/memory/daily-text";
import {
  cancelAll,
  chatRuntime,
  getEphemeralMessages,
  retryMessage,
  sendMessage,
} from "../src/core/network/chat";
import type {
  AiConnection,
  Conversation,
  Persona,
  Space,
} from "../src/data/models";

const connection: AiConnection = {
  id: "time-connection",
  providerType: "openai",
  displayName: "时间测试连接",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "time-key",
  defaultModel: "time-model",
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
  systemPrompt: `专属规则：${id}。`,
  connectionId: connection.id,
  model: "time-model",
  temperature: 0.7,
  maxOutputTokens: 128,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
});
const conversation = (group = false): Conversation => ({
  id: "time-chat",
  kind: group ? "group" : "private",
  title: "时间会话",
  createdAt: 1,
  lastMessageAt: 1,
  ...(group ? { spaceId: "time-space" } : { personaId: "p1" }),
});

interface Payload {
  messages: { role: string; content: string }[];
}
interface RequestCapture {
  body: Payload;
  at: Date;
  personaId: string;
}
const successResponse = (content = "收到") =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 2, completion_tokens: 1 } })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );
const brokenResponse = () =>
  new Response('data: {"choices":[{"delta":{"content":"未完成"}}]}\n\n', {
    headers: { "Content-Type": "text/event-stream" },
  });

function captureRequests(response = (_index: number) => successResponse()) {
  const calls: RequestCapture[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const index = calls.length;
      calls.push({
        body: JSON.parse(String(init.body)) as Payload,
        at: new Date(),
        personaId: chatRuntime.active["time-chat"]!.personaId,
      });
      return response(index);
    }),
  );
  return calls;
}

function localTimeLine(now: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `当前日期和时间：${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())} ` +
    `星期${"日一二三四五六"[now.getDay()]}`
  );
}

function expectTimeContext(call: RequestCapture) {
  const systems = call.body.messages.filter(
    (message) => message.role === "system",
  );
  expect(systems).toHaveLength(1);
  const system = systems[0]!.content;
  expect(system).toContain(localTimeLine(call.at));
  expect(system).toMatch(/时区：[^\n]+（UTC[+-]\d{2}:\d{2}）/);
  expect(system).toContain("不是用户要求报时");
  expect(system).toContain(
    "普通聊天直接回应消息内容，不主动报日期、时间、星期、时区",
  );
  expect(system).toContain(
    "只有用户明确询问或当前任务确实需要时才自然使用相关时间",
  );
  expect(system).toContain("【内部消息时间索引】");
  expect(system.match(/当前日期和时间：/g)).toHaveLength(1);
  expect(system).toContain(persona(call.personaId).systemPrompt);
  for (const message of call.body.messages.filter(
    (item) => item.role !== "system",
  )) {
    expect(message.content).not.toContain("当前日期和时间：");
    expect(message.content).not.toContain("消息发送时间");
    expect(message.content).not.toContain("内部消息时间索引");
  }
  return system;
}

async function groupConversation(maxCalls = 2) {
  const space: Space = {
    id: "time-space",
    name: "时间群聊",
    description: "",
    icon: "◈",
    color: "#888888",
    groupPrompt: "保留各自规则，依次讨论。",
    turnPolicy: "round_robin",
    maxRounds: 1,
    maxCalls,
    maxOutputTokens: 1000,
    createdAt: 1,
    updatedAt: 1,
  };
  await repository.saveSpace(
    space,
    ["p1", "p2"].map((id, index) => ({
      spaceId: space.id,
      personaId: id,
      sortOrder: index,
      isModerator: index === 0,
    })),
  );
  return repository.createConversation(conversation(true));
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-28T15:45:10Z"));
  vi.stubGlobal("crypto", webcrypto);
  cancelAll();
  credentials.lock();
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await repository.saveConnection(connection);
  await repository.savePersona(persona("p1"));
  await repository.savePersona(persona("p2"));
  await credentials.set("time-key", "test-private-key");
});

afterEach(async () => {
  cancelAll();
  credentials.lock();
  await db.delete();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("AI 请求自动附带设备日期时间", () => {
  it("DeepSeek 私聊把变化资料放在本轮输入，已完成的历史前缀保持一致", async () => {
    await repository.saveConnection({
      ...connection,
      baseUrl: "https://api.deepseek.com/v1",
    });
    const chat = await repository.createConversation(conversation());
    const calls = captureRequests();
    await sendMessage(chat, "第一轮");
    vi.setSystemTime(new Date("2026-10-28T15:45:20Z"));
    await sendMessage(chat, "第二轮");
    vi.setSystemTime(new Date("2026-10-28T15:45:30Z"));
    await sendMessage(chat, "第三轮");
    const first = calls[0]!.body.messages;
    const second = calls[1]!.body.messages;
    const third = calls[2]!.body.messages;
    expect(second[0]).toEqual(first[0]);
    expect(third.slice(0, 3)).toEqual(second.slice(0, 3));
    expect(second.slice(1, 3)).toEqual([
      { role: "user", content: "第一轮" },
      { role: "assistant", content: "收到" },
    ]);
    expect(third[0]!.content).toContain("专属规则：p1");
    expect(third[0]!.content).not.toContain("当前日期和时间：");
    expect(third.at(-1)!.content).toContain(localTimeLine(calls[2]!.at));
    expect(third.at(-1)!.content).toContain("【内部消息时间索引】");
    expect(third.at(-1)!.content).toContain("【本轮用户消息】\n第三轮");
    expect((await repository.messages(chat.id)).at(-2)!.content).toBe("第三轮");
  });

  it("DeepSeek 长私聊多轮沿用历史起点，超过上限才批量向前移动", async () => {
    await repository.saveConnection({
      ...connection,
      baseUrl: "https://api.deepseek.com/v1",
    });
    const chat = await repository.createConversation(conversation());
    const calls = captureRequests();
    await db.messages.bulkPut(
      Array.from({ length: 200 }, (_, index) => ({
        id: `seed-${index}`,
        conversationId: chat.id,
        senderType: index % 2 ? "assistant" : "user",
        content: `历史记录 ${index}`,
        status: "sent",
        createdAt: index + 1,
        ...(index % 2
          ? { senderPersonaId: "p1", promptMessageId: `seed-${index - 1}` }
          : {}),
      })),
    );
    const firstHistory = (index: number) => calls[index]!.body.messages[1];
    await sendMessage(chat, "对话一");
    await sendMessage(chat, "对话二");
    expect(firstHistory(1)).toEqual(firstHistory(0));
    const savedHistoryPrefix = calls[0]!.body.messages.slice(0, -1);
    expect(calls[1]!.body.messages.slice(0, -3)).toEqual(savedHistoryPrefix);

    const firstReply = (await db.messages.get("seed-3"))!;
    await retryMessage(chat, firstReply);
    expect(calls[2]!.body.messages.at(-1)!.content).toContain("历史记录 2");

    await db.messages.bulkPut(
      Array.from({ length: 24 }, (_, index) => ({
        id: `additional-${index}`,
        conversationId: chat.id,
        senderType: index % 2 ? "assistant" : "user",
        content: `后续记录 ${index}`,
        status: "sent",
        createdAt: Date.now() + 100 + index,
        ...(index % 2 ? { senderPersonaId: "p1" } : {}),
      })),
    );
    await sendMessage(chat, "对话三");
    await sendMessage(chat, "对话四");
    expect(firstHistory(3)).not.toEqual(firstHistory(0));
    expect(calls[3]!.body.messages).toHaveLength(201);
    expect(firstHistory(4)).toEqual(firstHistory(3));
    expect(await db.messages.get("seed-0")).toBeDefined();
  });

  it("DeepSeek 私聊按话题附上旧记忆，保留原文和系统提示前缀", async () => {
    await repository.saveConnection({
      ...connection,
      baseUrl: "https://api.deepseek.com/v1",
    });
    const partner = persona("p1");
    const memory = appendDailyMemory(
      appendDailyMemory(
        "称呼用户为小舟。",
        "2026-10-13",
        "- 看过蓝鲸纪录片。\n- 约好周末一起散步。",
      ),
      "2026-10-26",
      "- 开始看一本漫画。",
    );
    await repository.savePersona({ ...partner, memory });
    const chat = await repository.createConversation(conversation());
    const calls = captureRequests();
    await sendMessage(chat, "晚上好");
    await sendMessage(chat, "你还记得蓝鲸纪录片吗？");
    const first = calls[0]!.body.messages;
    const second = calls[1]!.body.messages;
    expect(second[0]).toEqual(first[0]);
    expect(second[0]!.content).toContain("称呼用户为小舟");
    expect(second[0]!.content).toContain("约好周末一起散步");
    expect(second[0]!.content).toContain("开始看一本漫画");
    expect(JSON.stringify(first)).not.toContain("蓝鲸纪录片");
    expect(second.at(-1)!.content).toContain("> - 看过蓝鲸纪录片。");
    expect((await db.personas.get(partner.id))!.memory).toBe(memory);
  });

  it("普通闲聊只附内部时间规则，用户询问时间时保留正常回答而不删内容", async () => {
    const chat = await repository.createConversation(conversation());
    const replies = ["你好，今天过得怎么样？", "现在是 23:45，早点休息。"];
    const calls = captureRequests((index) => successResponse(replies[index]!));
    await sendMessage(chat, "你好呀");
    await sendMessage(chat, "现在几点了？");
    for (const call of calls) {
      const system = expectTimeContext(call);
      expect(system).toContain("不属于用户发言或回复示例");
      expect(system).toContain("也不要解释时间元数据");
    }
    expect(calls[0]!.body.messages.at(-1)).toEqual({
      role: "user",
      content: "你好呀",
    });
    expect(calls[1]!.body.messages.at(-1)).toEqual({
      role: "user",
      content: "现在几点了？",
    });
    expect(
      (await repository.messages(chat.id))
        .filter((item) => item.senderType === "assistant")
        .map((item) => item.content),
    ).toEqual(replies);
  });

  it("每次发送刷新最终 HTTP payload，用户正文与角色规则不被改写", async () => {
    const chat = await repository.createConversation(conversation());
    const calls = captureRequests();
    const firstText = "今天做什么？\n保留这行原始正文。";
    await sendMessage(chat, firstText);
    vi.setSystemTime(new Date("2026-10-29T16:02:03Z"));
    await sendMessage(chat, "那明天呢？");
    expect(calls).toHaveLength(2);
    calls.forEach(expectTimeContext);
    expect(calls[1]!.body.messages[0]!.content).not.toContain(
      localTimeLine(calls[0]!.at),
    );
    expect(
      calls[0]!.body.messages.find((item) => item.role === "user")?.content,
    ).toBe(firstText);
    const secondUsers = calls[1]!.body.messages.filter(
      (item) => item.role === "user",
    );
    expect(secondUsers.map((item) => item.content)).toEqual([
      firstText,
      "那明天呢？",
    ]);
    expect(calls[1]!.body.messages[0]!.content).toContain(
      `1. user | ${buildMessageTimeContext(calls[0]!.at.getTime())}`,
    );
    expect(calls[1]!.body.messages[0]!.content).toContain(
      `3. user | ${buildMessageTimeContext(calls[1]!.at.getTime())}`,
    );
    expect(
      calls[1]!.body.messages.find((item) => item.role === "assistant")
        ?.content,
    ).toBe("收到");
    const saved = await repository.messages(chat.id);
    expect(
      saved
        .filter((item) => item.senderType === "user")
        .map((item) => item.content),
    ).toEqual([firstText, "那明天呢？"]);
    expect(saved.some((item) => item.senderType === "system")).toBe(false);
    expect(
      saved.some((item) => item.content.includes("当前日期和时间：")),
    ).toBe(false);
    expect((await db.personas.get("p1"))?.systemPrompt).toBe(
      persona("p1").systemPrompt,
    );
  });

  it("手动重试在新时刻重建时间，不重复用户消息", async () => {
    const chat = await repository.createConversation(conversation());
    const calls = captureRequests((index) =>
      index === 0 ? brokenResponse() : successResponse(),
    );
    await sendMessage(chat, "昨天有什么安排？");
    const failed = (await repository.messages(chat.id)).find(
      (item) => item.senderType === "assistant",
    )!;
    expect(failed.status).toBe("failed");
    const originalUser = (await repository.messages(chat.id)).find(
      (item) => item.senderType === "user",
    )!;
    vi.setSystemTime(new Date("2026-10-29T03:04:05Z"));
    await retryMessage(chat, failed);
    expect(calls).toHaveLength(2);
    calls.forEach(expectTimeContext);
    expect(
      calls[1]!.body.messages.find((item) => item.role === "user")?.content,
    ).toBe(originalUser.content);
    expect(calls[1]!.body.messages[0]!.content).toContain(
      `1. user | ${buildMessageTimeContext(originalUser.createdAt)}`,
    );
    expect(calls[1]!.body.messages[0]!.content).not.toContain(
      localTimeLine(calls[0]!.at),
    );
    expect(
      (await repository.messages(chat.id)).filter(
        (item) => item.senderType === "user",
      ),
    ).toHaveLength(1);
  });

  it("群聊每位伙伴请求各自保留角色规则，轮次之间刷新时间", async () => {
    const chat = await groupConversation();
    const calls = captureRequests(() => {
      vi.setSystemTime(new Date(Date.now() + 5_000));
      return successResponse();
    });
    await sendMessage(chat, "请讨论今天与明天的安排。");
    expect(calls.map((call) => call.personaId)).toEqual(["p1", "p2"]);
    calls.forEach((call) => {
      expect(expectTimeContext(call)).toContain(
        "群规则：保留各自规则，依次讨论。",
      );
    });
    expect(calls[1]!.at.getTime() - calls[0]!.at.getTime()).toBe(5_000);
    expect(
      (await repository.messages(chat.id)).some(
        (item) => item.senderType === "system",
      ),
    ).toBe(false);
  });

  it("群聊自动重试同一伙伴时重新读取时间", async () => {
    const chat = await groupConversation(3);
    const calls = captureRequests((index) => {
      vi.setSystemTime(new Date(Date.now() + 5_000));
      return index === 0 ? brokenResponse() : successResponse();
    });
    await sendMessage(chat, "依次讨论今天的安排。");
    expect(calls.map((call) => call.personaId)).toEqual(["p1", "p1", "p2"]);
    calls.forEach(expectTimeContext);
    expect(calls[1]!.body.messages[0]!.content).not.toContain(
      localTimeLine(calls[0]!.at),
    );
  });

  it.each([false, true])(
    "总结请求仍携带本次时间（群聊：%s）",
    async (group) => {
      const chat = group
        ? await groupConversation()
        : await repository.createConversation(conversation());
      await repository.saveMessage({
        id: "summary-user",
        conversationId: chat.id,
        senderType: "user",
        content: "今天完成了讨论。",
        status: "sent",
        createdAt: 1,
      });
      const calls = captureRequests();
      await sendMessage(chat, "", { summary: true });
      expect(calls).toHaveLength(1);
      expect(expectTimeContext(calls[0]!)).toContain("请总结");
      const saved = await repository.messages(chat.id);
      expect(saved.filter((item) => item.senderType === "user")).toHaveLength(
        1,
      );
      expect(saved.some((item) => item.senderType === "system")).toBe(false);
    },
  );

  it("关闭历史仍逐次携带时间，时间上下文不写入数据库或可见临时消息", async () => {
    await repository.setSettings({ historyEnabled: false });
    const chat = await repository.createConversation(conversation());
    const calls = captureRequests();
    await sendMessage(chat, "今天的临时问题");
    vi.setSystemTime(new Date("2026-10-29T16:02:03Z"));
    await sendMessage(chat, "明天继续");
    expect(calls).toHaveLength(2);
    calls.forEach(expectTimeContext);
    expect(await db.messages.count()).toBe(0);
    const memory = getEphemeralMessages(chat.id);
    expect(
      memory
        .filter((item) => item.senderType === "user")
        .map((item) => item.content),
    ).toEqual(["今天的临时问题", "明天继续"]);
    expect(
      memory.some(
        (item) =>
          item.senderType === "system" ||
          item.content.includes("当前日期和时间："),
      ),
    ).toBe(false);
  });

  it("长历史默认完整保留，系统中的当前时间和角色规则仍完整保留", async () => {
    const chat = await repository.createConversation(conversation());
    await repository.saveMessage({
      id: "oversized-history",
      conversationId: chat.id,
      senderType: "assistant",
      senderPersonaId: "p1",
      content: "极长旧记录".repeat(4000),
      status: "sent",
      createdAt: 1,
    });
    const calls = captureRequests();
    await sendMessage(chat, "只看今天的问题。");
    expect(calls).toHaveLength(1);
    expectTimeContext(calls[0]!);
    expect(JSON.stringify(calls[0]!.body)).toContain("极长旧记录");
    expect(calls[0]!.body.messages.at(-1)).toEqual({
      role: "user",
      content: "只看今天的问题。",
    });
    expect(calls[0]!.body.messages[0]!.content).toContain(
      `2. user | ${buildMessageTimeContext(calls[0]!.at.getTime())}`,
    );
    expect(calls[0]!.body.messages[0]!.content).toContain(
      buildMessageTimeContext(1),
    );
  });
});
