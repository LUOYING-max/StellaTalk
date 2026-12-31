import { webcrypto } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import type {
  AiConnection,
  Conversation,
  Message,
  Persona,
} from "../src/data/models";
import { repository } from "../src/data/repositories";
import { AppError } from "../src/core/error";
import type { DailyMemoryInput } from "../src/core/memory/summarize";

const session = vi.hoisted(() => ({
  state: {
    status: "anonymous",
    user: null as { id: string } | null,
    accessToken: null as string | null,
  },
}));

vi.mock("../src/core/auth/session", () => ({ authState: session.state }));
vi.mock("../src/core/memory/summarize", () => ({
  summarizeDailyMemory: vi.fn(),
}));

import { summarizeDailyMemory } from "../src/core/memory/summarize";
import {
  getDailyMemorySettings,
  scanDailyMemories,
  setDailyMemoryEnabled,
  startDailyMemoryService,
} from "../src/core/memory/daily";

const localTime = (day: number, hour = 0, minute = 0, second = 0) =>
  new Date(2026, 10, day, hour, minute, second).getTime();
let now = localTime(12, 10);

const connection: AiConnection = {
  id: "daily-connection",
  providerType: "openai",
  displayName: "记忆测试连接",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "daily-credential",
  defaultModel: "test-model",
  enabled: true,
  requestTimeoutMs: 120_000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona: Persona = {
  id: "daily-persona",
  name: "暮星",
  avatar: "✦",
  description: "",
  systemPrompt: "保持原来的性格。",
  memory: "用户原先保存的长期记忆。",
  connectionId: connection.id,
  model: "test-model",
  temperature: 0.7,
  maxOutputTokens: 2048,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
const conversation: Conversation = {
  id: "daily-conversation",
  kind: "private",
  title: "与暮星的对话",
  personaId: persona.id,
  createdAt: 1,
  lastMessageAt: 1,
};
const groupConversation: Conversation = {
  id: "daily-group",
  kind: "group",
  title: "一起读书",
  spaceId: "daily-space",
  createdAt: 1,
  lastMessageAt: 1,
};

function message(
  id: string,
  day: number,
  overrides: Partial<Message> = {},
): Message {
  return {
    id,
    conversationId: conversation.id,
    senderType: "user",
    content: `${id}：今天一起聊了散步。`,
    status: "sent",
    createdAt: localTime(day, 12),
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function groupMessage(
  id: string,
  day: number,
  overrides: Partial<Message> = {},
) {
  return message(id, day, {
    conversationId: groupConversation.id,
    ...overrides,
  });
}

async function enabledGroupWithMessages(...messages: Message[]) {
  await db.conversations.put(groupConversation);
  await enabledWithMessages(...messages);
}

async function enabledWithMessages(...messages: Message[]) {
  await getDailyMemorySettings(persona.id);
  await db.messages.bulkPut(messages);
}

function pauseSummary() {
  const entered = deferred<DailyMemoryInput>();
  const result = deferred<string>();
  vi.mocked(summarizeDailyMemory).mockImplementationOnce(async (input) => {
    entered.resolve(input);
    return result.promise;
  });
  return { entered: entered.promise, resolve: result.resolve };
}

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  deactivateAccountDatabase();
  session.state.status = "anonymous";
  session.state.user = null;
  session.state.accessToken = null;
  localStorage.clear();
  now = localTime(12, 10);
  vi.spyOn(Date, "now").mockImplementation(() => now);
  await db.delete();
  await db.open();
  await db.ai_connections.put(connection);
  await db.personas.put(persona);
  await db.conversations.put(conversation);
  vi.mocked(summarizeDailyMemory).mockReset();
  vi.mocked(summarizeDailyMemory).mockResolvedValue(
    "- 用户今天分享了散步的经历。",
  );
});

afterAll(async () => {
  deactivateAccountDatabase();
  await db.delete();
  localStorage.setItem("stellatalk:db:legacy-claim:v1", "test-already-claimed");
  await activateAccountDatabase("daily-memory-switch-test");
  await db.delete();
  deactivateAccountDatabase();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("每日零点记忆归档", () => {
  it("首次默认启用，从当前本地日期开始，不追溯历史，也不提前归档当天", async () => {
    const settings = await getDailyMemorySettings(persona.id);
    expect(settings).toMatchObject({
      enabled: true,
      startedAt: now,
      nextDate: "2026-11-12",
    });
    await db.messages.bulkPut([
      message("before-feature", 11),
      message("today", 12),
    ]);

    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
  });

  it("午夜仅归档刚结束的一天，保留原记忆，不创建聊天、任务或未读", async () => {
    await enabledWithMessages(
      message("yesterday", 11),
      message("today-user", 12),
      message("today-reply", 12, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        createdAt: localTime(12, 12, 1),
      }),
      message("next-day", 13, { createdAt: localTime(13) }),
    );
    now = localTime(12, 23, 59, 59);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();

    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).toHaveBeenCalledOnce();
    const input = vi.mocked(summarizeDailyMemory).mock.calls[0]![0];
    expect(input.date).toBe("2026-11-12");
    expect(input.messages.map((item) => item.id)).toEqual([
      "today-user",
      "today-reply",
    ]);
    const saved = await db.personas.get(persona.id);
    expect(saved?.memory).toContain(persona.memory);
    expect(saved?.memory).toContain(
      "<!-- stellatalk:daily-memory:2026-11-12 -->",
    );
    expect(saved?.memory).toContain("用户今天分享了散步的经历");
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-13",
    });
    expect(await db.messages.count()).toBe(4);
    expect(await db.schedules.count()).toBe(0);
    expect(
      (await db.conversations.get(conversation.id))?.unread,
    ).toBeUndefined();
  });

  it("连续和并发扫描同一天只生成、写入一次", async () => {
    await enabledWithMessages(message("today", 12));
    now = localTime(13);
    const pending = pauseSummary();
    const first = scanDailyMemories({ force: true });
    await pending.entered;
    const concurrent = scanDailyMemories({ force: true });
    pending.resolve("- 今天约好周末一起读书。");
    await Promise.all([first, concurrent]);
    await scanDailyMemories({ force: true });

    expect(summarizeDailyMemory).toHaveBeenCalledOnce();
    const memory = (await db.personas.get(persona.id))?.memory ?? "";
    expect(memory.match(/stellatalk:daily-memory:2026-11-12/g)).toHaveLength(1);
  });

  it("应用错过零点后按日期补写多日，空白日期跳过，当天留待下一次午夜", async () => {
    await enabledWithMessages(
      message("day-12", 12),
      message("day-14", 14),
      message("day-15-current", 15),
    );
    vi.mocked(summarizeDailyMemory).mockImplementation(
      async ({ date }) => `- ${date} 的共同经历。`,
    );
    now = localTime(15, 8);
    await scanDailyMemories({ force: true });

    expect(
      vi.mocked(summarizeDailyMemory).mock.calls.map(([input]) => input.date),
    ).toEqual(["2026-11-12", "2026-11-14"]);
    const memory = (await db.personas.get(persona.id))?.memory ?? "";
    expect(memory).toContain("2026-11-12 的共同经历");
    expect(memory).toContain("2026-11-14 的共同经历");
    expect(memory).not.toContain("2026-11-15 的共同经历");
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-15",
    });
  });

  it("首次启用日按完整本地日归档当天消息", async () => {
    await enabledWithMessages(
      message("before-enable", 12, { createdAt: localTime(12, 9) }),
      message("after-enable", 12, { createdAt: localTime(12, 11) }),
    );
    now = localTime(13);
    await scanDailyMemories({ force: true });

    expect(summarizeDailyMemory).toHaveBeenCalledOnce();
    expect(
      vi
        .mocked(summarizeDailyMemory)
        .mock.calls[0]![0].messages.map((m) => m.id),
    ).toEqual(["before-enable", "after-enable"]);
  });

  it("关闭自动归档时不请求AI；重新启用从启用当天重新计时", async () => {
    await enabledWithMessages(message("disabled-day", 12));
    await setDailyMemoryEnabled(persona.id, false);
    now = localTime(14, 9);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();

    await setDailyMemoryEnabled(persona.id, true);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      enabled: true,
      startedAt: now,
      nextDate: "2026-11-14",
    });
    await db.messages.put(message("reenabled-day", 14));
    now = localTime(15);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).toHaveBeenCalledOnce();
    expect(vi.mocked(summarizeDailyMemory).mock.calls[0]![0].date).toBe(
      "2026-11-14",
    );
  });

  it("没有真实用户互动，或伙伴关闭记忆时，不生成日记", async () => {
    await enabledWithMessages(
      message("assistant-only", 12, {
        senderType: "assistant",
        senderPersonaId: persona.id,
      }),
      message("scheduled-input", 12, { hidden: true }),
      message("failed-input", 12, { status: "failed" }),
    );
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();

    await db.personas.update(persona.id, { memoryEnabled: false });
    await db.messages.put(message("memory-disabled", 13));
    now = localTime(14);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
  });

  it("忽略隐藏提示、失败和取消消息、系统消息、其他伙伴及日期外消息", async () => {
    const other: Persona = {
      ...persona,
      id: "other-persona",
      name: "另一位伙伴",
    };
    await db.personas.put(other);
    await db.conversations.put({
      ...conversation,
      id: "other-conversation",
      personaId: other.id,
    });
    await enabledWithMessages(
      message("valid-user", 12),
      message("valid-assistant", 12, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        createdAt: localTime(12, 12, 1),
      }),
      message("hidden", 12, { hidden: true }),
      message("failed", 12, { status: "failed" }),
      message("cancelled", 12, { status: "cancelled" }),
      message("system", 12, { senderType: "system" }),
      message("other-persona", 12, {
        senderType: "assistant",
        senderPersonaId: other.id,
      }),
      message("other-chat", 12, { conversationId: "other-conversation" }),
      message("before", 11),
      message("after", 13),
    );
    now = localTime(13);
    await scanDailyMemories({ force: true });

    const input = vi
      .mocked(summarizeDailyMemory)
      .mock.calls.find(([input]) => input.persona.id === persona.id)?.[0];
    expect(input?.messages.map((m) => m.id)).toEqual([
      "valid-user",
      "valid-assistant",
    ]);
  });

  it("跨午夜仍有进行中的回复时延期该日，完成后再归档", async () => {
    await enabledWithMessages(
      message("user", 12),
      message("streaming-reply", 12, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        status: "streaming",
        createdAt: localTime(12, 12, 1),
      }),
    );
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-12",
    });

    await db.messages.update("streaming-reply", { status: "sent" });
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).toHaveBeenCalledOnce();
    expect(
      vi
        .mocked(summarizeDailyMemory)
        .mock.calls[0]![0].messages.map((m) => m.id),
    ).toEqual(["user", "streaming-reply"]);
  });

  it("伙伴被移出群后，仍按真实回复归档历史互动，排除无关群消息", async () => {
    await db.space_members.put({
      spaceId: groupConversation.spaceId!,
      personaId: persona.id,
      sortOrder: 0,
      isModerator: false,
    });
    await enabledGroupWithMessages(
      groupMessage("our-prompt", 12),
      groupMessage("our-reply", 12, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        promptMessageId: "our-prompt",
        createdAt: localTime(12, 12, 1),
      }),
      groupMessage("unrelated-broadcast", 12, {
        createdAt: localTime(12, 13),
      }),
      groupMessage("other-prompt", 12, {
        mentionPersonaIds: ["other-persona"],
        createdAt: localTime(12, 14),
      }),
      groupMessage("other-reply", 12, {
        senderType: "assistant",
        senderPersonaId: "other-persona",
        promptMessageId: "other-prompt",
        createdAt: localTime(12, 14, 1),
      }),
    );
    await db.space_members.delete([groupConversation.spaceId!, persona.id]);
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).toHaveBeenCalledOnce();
    const input = vi.mocked(summarizeDailyMemory).mock.calls[0]![0];
    expect(input.messages.map((item) => item.id)).toEqual([
      "our-prompt",
      "our-reply",
    ]);
    expect(input.contextMessages).toEqual([]);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      lastWrittenDate: "2026-11-12",
      nextDate: "2026-11-13",
    });
  });

  it("未参与的群不会把广播或其他伙伴回复写入记忆", async () => {
    await enabledGroupWithMessages(
      groupMessage("broadcast", 12),
      groupMessage("other-target", 12, {
        mentionPersonaIds: ["other-persona"],
      }),
      groupMessage("other-only-reply", 12, {
        senderType: "assistant",
        senderPersonaId: "other-persona",
        promptMessageId: "broadcast",
        createdAt: localTime(12, 12, 1),
      }),
    );
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
  });

  it("明确提及该伙伴的群输入可归档，但不扩散到同日其他广播", async () => {
    await enabledGroupWithMessages(
      groupMessage("addressed", 12, {
        mentionPersonaIds: [persona.id],
      }),
      groupMessage("not-addressed", 12),
    );
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(
      vi
        .mocked(summarizeDailyMemory)
        .mock.calls[0]![0].messages.map((m) => m.id),
    ).toEqual(["addressed"]);
  });

  it("私聊触发当天摘要时，也不混入没有真实用户关联的群助理输出", async () => {
    await enabledGroupWithMessages(
      message("private-interaction", 12),
      groupMessage("hidden-task-input", 12, { hidden: true }),
      groupMessage("task-output", 12, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        promptMessageId: "hidden-task-input",
        createdAt: localTime(12, 12, 1),
      }),
      groupMessage("unlinked-output", 12, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        createdAt: localTime(12, 12, 2),
      }),
    );
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).toHaveBeenCalledOnce();
    expect(
      vi
        .mocked(summarizeDailyMemory)
        .mock.calls[0]![0].messages.map((m) => m.id),
    ).toEqual(["private-interaction"]);
  });

  it("跨午夜排队未轮到伙伴时保留日期，回复完成后按双方真实日期各写一次", async () => {
    await enabledGroupWithMessages(
      groupMessage("late-prompt", 12, {
        createdAt: localTime(12, 23, 59),
      }),
    );
    await db.settings.put({
      key: "runtime:job:queued-group",
      value: {
        kind: "chat",
        resourceId: groupConversation.id,
        owner: "another-tab",
        expiresAt: localTime(13, 0, 2),
      },
    });
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-12",
    });
    const reply = groupMessage("after-midnight-reply", 13, {
      senderType: "assistant",
      senderPersonaId: persona.id,
      promptMessageId: "late-prompt",
      createdAt: localTime(13, 0, 1),
      status: "streaming",
    });
    await db.messages.put(reply);
    await db.settings.delete("runtime:job:queued-group");
    now = localTime(13, 0, 1);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
    await db.messages.update(reply.id, { status: "sent" });
    await scanDailyMemories({ force: true });
    const first = vi.mocked(summarizeDailyMemory).mock.calls[0]![0];
    expect(first.date).toBe("2026-11-12");
    expect(first.messages.map((m) => m.id)).toEqual(["late-prompt"]);
    expect(first.contextMessages).toEqual([]);
    now = localTime(14);
    await scanDailyMemories({ force: true });
    await scanDailyMemories({ force: true });
    const second = vi.mocked(summarizeDailyMemory).mock.calls[1]![0];
    expect(second.date).toBe("2026-11-13");
    expect(second.messages.map((m) => [m.id, m.createdAt])).toEqual([
      [reply.id, reply.createdAt],
    ]);
    expect(second.contextMessages?.map((m) => [m.id, m.createdAt])).toEqual([
      ["late-prompt", localTime(12, 23, 59)],
    ]);
    expect(summarizeDailyMemory).toHaveBeenCalledTimes(2);
    const memory = (await db.personas.get(persona.id))?.memory ?? "";
    for (const date of ["2026-11-12", "2026-11-13"])
      expect(
        memory.split(`<!-- stellatalk:daily-memory:${date} -->`),
      ).toHaveLength(2);
  });

  it("群回复的跨会话、隐藏或失败输入不能证明用户参与", async () => {
    await enabledGroupWithMessages(
      message("foreign-prompt", 12),
      groupMessage("hidden-prompt", 12, { hidden: true }),
      groupMessage("failed-prompt", 12, { status: "failed" }),
      groupMessage("unanswered-broadcast", 12),
      ...["foreign-prompt", "hidden-prompt", "failed-prompt"].map(
        (promptMessageId, index) =>
          groupMessage(`invalid-proof-${index}`, 12, {
            senderType: "assistant",
            senderPersonaId: persona.id,
            promptMessageId,
            createdAt: localTime(12, 12, 1),
          }),
      ),
    );
    // The foreign prompt belongs to another partner's private chat.
    await db.conversations.update(conversation.id, {
      personaId: "someone-else",
    });
    now = localTime(13);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
  });

  it("失败或取消的跨日回复不能将未提及伙伴的群广播纳入记忆", async () => {
    await enabledGroupWithMessages(
      groupMessage("failed-turn-prompt", 12),
      groupMessage("failed-turn", 13, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        promptMessageId: "failed-turn-prompt",
        status: "failed",
      }),
      groupMessage("cancelled-turn", 13, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        promptMessageId: "failed-turn-prompt",
        status: "cancelled",
      }),
    );
    now = localTime(14);
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).not.toHaveBeenCalled();
  });

  it.each(["delete", "edit"])(
    "生成前日摘要期间%s跨日参与证明时丢弃结果并保留游标",
    async (mutation) => {
      await enabledGroupWithMessages(
        groupMessage("linked-prompt", 12),
        groupMessage("linked-future-reply", 13, {
          senderType: "assistant",
          senderPersonaId: persona.id,
          promptMessageId: "linked-prompt",
          createdAt: localTime(13, 0, 1),
        }),
      );
      now = localTime(13, 1);
      const pending = pauseSummary();
      const scan = scanDailyMemories({ force: true });
      await pending.entered;
      if (mutation === "delete")
        await db.messages.delete("linked-future-reply");
      else
        await db.messages.update("linked-future-reply", {
          content: "用户修改过的回复，不能提交旧快照。",
        });
      pending.resolve("- 不应提交的跨日旧记忆。");
      await scan;
      expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
      expect(await getDailyMemorySettings(persona.id)).toMatchObject({
        nextDate: "2026-11-12",
      });
    },
  );

  it("生成次日回复摘要期间删除前日上下文时丢弃结果", async () => {
    await getDailyMemorySettings(persona.id);
    const setting = (await db.settings.get(`memory:daily:${persona.id}`))!;
    await db.settings.put({
      ...setting,
      value: { ...(setting.value as object), nextDate: "2026-11-13" },
    });
    await enabledGroupWithMessages(
      groupMessage("context-prompt", 12),
      groupMessage("context-reply", 13, {
        senderType: "assistant",
        senderPersonaId: persona.id,
        promptMessageId: "context-prompt",
      }),
    );
    now = localTime(14);
    const pending = pauseSummary();
    const scan = scanDailyMemories({ force: true });
    const input = await pending.entered;
    expect(input.contextMessages?.map((m) => m.id)).toEqual(["context-prompt"]);
    await db.messages.delete("context-prompt");
    pending.resolve("- 不应保留已删除上下文的结果。");
    await scan;
    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-13",
    });
  });

  it("API失败保留原记忆及游标，强制重试成功后才推进", async () => {
    await enabledWithMessages(message("today", 12));
    now = localTime(13);
    vi.mocked(summarizeDailyMemory).mockRejectedValueOnce(
      new AppError("OFFLINE"),
    );
    await scanDailyMemories({ force: true });

    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-12",
    });
    await scanDailyMemories({ force: true });
    expect(summarizeDailyMemory).toHaveBeenCalledTimes(2);
    expect((await db.personas.get(persona.id))?.memory).toContain(
      "2026-11-12 · 相处记忆",
    );
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-13",
    });
  });

  it("当天只有寒暄而无值得记录的内容时跳过写入，不阻塞后续日期", async () => {
    await enabledWithMessages(
      message("greeting", 12),
      message("meaningful", 13),
    );
    vi.mocked(summarizeDailyMemory)
      .mockResolvedValueOnce("")
      .mockResolvedValueOnce("- 用户和伙伴约定周末一起读书。");
    now = localTime(14);
    await scanDailyMemories({ force: true });

    expect(
      vi.mocked(summarizeDailyMemory).mock.calls.map(([input]) => input.date),
    ).toEqual(["2026-11-12", "2026-11-13"]);
    const memory = (await db.personas.get(persona.id))?.memory ?? "";
    expect(memory).not.toContain("stellatalk:daily-memory:2026-11-12");
    expect(memory).toContain("stellatalk:daily-memory:2026-11-13");
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-14",
    });
  });

  it("已有日期标记时不重复生成，推进游标以接续下一天", async () => {
    await enabledWithMessages(message("today", 12));
    const memory = `${persona.memory}\n\n<!-- stellatalk:daily-memory:2026-11-12 -->\n### 2026-11-12 · 相处记忆\n- 已归档。\n<!-- /stellatalk:daily-memory -->`;
    await db.personas.update(persona.id, { memory });
    now = localTime(13);
    await scanDailyMemories({ force: true });

    expect(summarizeDailyMemory).not.toHaveBeenCalled();
    expect((await db.personas.get(persona.id))?.memory).toBe(memory);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-13",
    });
  });

  it("生成期间不改名的记忆与性格编辑，完成时仍追加到最新记忆", async () => {
    await enabledWithMessages(message("today", 12));
    now = localTime(13);
    const pending = pauseSummary();
    const scan = scanDailyMemories({ force: true });
    await pending.entered;
    await db.personas.update(persona.id, {
      memory: "用户刚刚手动修改的记忆。",
      systemPrompt: "用户刚刚修改的性格。",
      updatedAt: now + 1,
    });
    pending.resolve("- 与用户约好明天继续读书。");
    await scan;

    const saved = await db.personas.get(persona.id);
    expect(saved).toMatchObject({
      name: persona.name,
      systemPrompt: "用户刚刚修改的性格。",
    });
    expect(saved?.memory).toContain("用户刚刚手动修改的记忆");
    expect(saved?.memory).toContain("与用户约好明天继续读书");
    expect(saved?.memory).not.toContain(persona.memory);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-13",
    });
  });

  it("生成期间改名会丢弃迟到摘要并保留游标，重试时按当前名字归档", async () => {
    await db.personas.update(persona.id, { name: "铛铛" });
    await enabledWithMessages(message("today", 12));
    now = localTime(13);
    const pending = pauseSummary();
    const scan = scanDailyMemories({ force: true });
    const initial = await pending.entered;
    expect(initial.persona.name).toBe("铛铛");
    const edits = {
      name: "灵感",
      memory: "用户刚刚保存的记忆：小满是朋友，顾川是故事人物。",
      systemPrompt: "用户刚刚保存的性格原文：旧名是铛铛，待人温柔。",
      updatedAt: now + 1,
    };
    await db.personas.update(persona.id, edits);
    pending.resolve("- 铛铛与用户约好读书，这是改名前生成的迟到摘要。");
    await scan;

    expect(await db.personas.get(persona.id)).toEqual({ ...persona, ...edits });
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-12",
    });

    vi.mocked(summarizeDailyMemory).mockResolvedValueOnce(
      "- 灵感与用户约好给小满读顾川的故事。",
    );
    await scanDailyMemories({ force: true });

    expect(summarizeDailyMemory).toHaveBeenCalledTimes(2);
    const retry = vi.mocked(summarizeDailyMemory).mock.calls[1]![0];
    expect(retry.date).toBe("2026-11-12");
    expect(retry.persona).toMatchObject(edits);
    const saved = await db.personas.get(persona.id);
    expect(saved).toMatchObject({
      name: edits.name,
      systemPrompt: edits.systemPrompt,
    });
    expect(saved?.memory).toContain(edits.memory);
    expect(saved?.memory).toContain("灵感与用户约好给小满读顾川的故事");
    expect(saved?.memory).toContain("stellatalk:daily-memory:2026-11-12");
    expect(saved?.memory).not.toContain("改名前生成的迟到摘要");
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-13",
    });
  });

  it("生成中关闭自动归档，迟到结果不写入", async () => {
    await enabledWithMessages(message("today", 12));
    now = localTime(13);
    const pending = pauseSummary();
    const scan = scanDailyMemories({ force: true });
    await pending.entered;
    await setDailyMemoryEnabled(persona.id, false);
    pending.resolve("- 不应写入的迟到记忆。");
    await scan;

    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      enabled: false,
    });
  });

  it("生成中删除伙伴，完成后不重建伙伴或其记忆", async () => {
    await enabledWithMessages(message("today", 12));
    now = localTime(13);
    const pending = pauseSummary();
    const scan = scanDailyMemories({ force: true });
    await pending.entered;
    await repository.deletePersona(persona.id);
    pending.resolve("- 不应复活被删除的伙伴。");
    await scan;

    expect(await db.personas.get(persona.id)).toBeUndefined();
  });

  it("生成期间删除原消息，丢弃旧摘要并保留游标以重新读取", async () => {
    await enabledWithMessages(message("removed-source", 12));
    now = localTime(13);
    const pending = pauseSummary();
    const scan = scanDailyMemories({ force: true });
    await pending.entered;
    await db.messages.delete("removed-source");
    pending.resolve("- 已删除消息中的内容不应再存入长期记忆。");
    await scan;

    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-12",
    });
  });

  it("服务按下一次本地零点设定计时，停止后取消未完成的写入", async () => {
    await enabledWithMessages(message("today", 12));
    const timeouts = vi.spyOn(globalThis, "setTimeout");
    const stop = startDailyMemoryService();
    try {
      await scanDailyMemories();
      expect(timeouts).toHaveBeenCalledWith(
        expect.any(Function),
        localTime(13) - now,
      );
      now = localTime(13);
      const pending = pauseSummary();
      window.dispatchEvent(new Event("online"));
      const input = await pending.entered;
      const scan = scanDailyMemories({ force: true });
      stop();
      expect(input.signal.aborted).toBe(true);
      pending.resolve("- 服务停止后的迟到内容。");
      await scan;

      expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
    } finally {
      stop();
    }
  });

  it("生成中切换账号，迟到结果不污染新账号，也不回写旧账号", async () => {
    await enabledWithMessages(message("today", 12));
    now = localTime(13);
    const pending = pauseSummary();
    const scan = scanDailyMemories({ force: true });
    await pending.entered;
    localStorage.setItem(
      "stellatalk:db:legacy-claim:v1",
      "test-already-claimed",
    );
    await activateAccountDatabase("daily-memory-switch-test");
    await db.delete();
    await db.open();
    await db.personas.put({ ...persona, memory: "新账号独立记忆。" });
    session.state.status = "authenticated";
    session.state.user = { id: "daily-memory-switch-test" };
    session.state.accessToken = "new-account-token";
    pending.resolve("- 旧账号请求的迟到结果。");
    await scan;

    expect((await db.personas.get(persona.id))?.memory).toBe(
      "新账号独立记忆。",
    );
    expect(await db.settings.get(`memory:daily:${persona.id}`)).toBeUndefined();
    deactivateAccountDatabase();
    expect((await db.personas.get(persona.id))?.memory).toBe(persona.memory);
  });

  it("结果超过长期记忆容量时保留旧内容和待处理日期", async () => {
    await enabledWithMessages(message("today", 12));
    const memory = "原".repeat(99_990);
    await db.personas.update(persona.id, { memory });
    now = localTime(13);
    await scanDailyMemories({ force: true });

    expect((await db.personas.get(persona.id))?.memory).toBe(memory);
    expect(await getDailyMemorySettings(persona.id)).toMatchObject({
      nextDate: "2026-11-12",
    });
  });
});
