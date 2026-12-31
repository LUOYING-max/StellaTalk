import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { credentials } from "../src/core/security/credentials";
import {
  runScheduleNow,
  scanDueTasks,
  schedulerRuntime,
} from "../src/core/scheduler";
import type { AiConnection, Persona, Schedule } from "../src/data/models";
import {
  cancelAll,
  getEphemeralMessages,
  retryMessage,
  sendMessage,
} from "../src/core/network/chat";
import * as taskNotifications from "../src/core/platform/notifications";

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
const persona: Persona = {
  id: "persona",
  name: "测试角色",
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
};
const schedule = (overrides: Partial<Schedule> = {}): Schedule => ({
  id: "schedule",
  name: "测试任务",
  enabled: true,
  scheduleType: "once",
  localTime: "08:00",
  weekdays: [],
  nextRunAt: Date.now() - 1000,
  timezone: "Asia/Shanghai",
  targetType: "persona",
  targetId: persona.id,
  prompt: "制定计划",
  notificationEnabled: false,
  missedPolicy: "skip",
  createdAt: 1,
  updatedAt: 1,
  ...overrides,
});
const response = (content = "任务回答") =>
  new Response(
    `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`,
    { headers: { "Content-Type": "text/event-stream" } },
  );

beforeEach(async () => {
  cancelAll();
  vi.restoreAllMocks();
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("Notification", undefined);
  credentials.lock();
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await repository.saveConnection(connection);
  await repository.savePersona(persona);
  await credentials.set("ref", "test-private-key");
  schedulerRuntime.error = "";
});
afterAll(async () => {
  credentials.lock();
  await db.delete();
  vi.unstubAllGlobals();
});

describe("定时任务执行与补偿", () => {
  it("立即运行避开同毫秒已删除的运行时点，仍发送新请求并保存结果", async () => {
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now);
    const task = schedule();
    await repository.saveSchedule(task);
    const removed = (await repository.claimRun(task.id, now))!;
    await repository.saveRun({
      ...removed,
      status: "success",
      finishedAt: now,
      leaseExpiresAt: 0,
    });
    await repository.deleteRun(removed.id);
    const fetch = vi.fn(async () => response("重新手动运行的回复"));
    vi.stubGlobal("fetch", fetch);
    await runScheduleNow(task);
    expect(fetch).toHaveBeenCalledOnce();
    const runs = await db.schedule_runs.toArray();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({
      scheduledFor: now + 1,
      status: "success",
    });
    expect(runs[0]!.id).not.toBe(removed.id);
    expect(schedulerRuntime.error).toBe("");
  });

  it("私聊通知只展示本次真实回复、角色名字和头像，不泄漏任务提示词", async () => {
    const notify = vi
      .spyOn(taskNotifications, "showTaskCompletionNotification")
      .mockResolvedValue(true);
    const conversation = await repository.createConversation({
      id: "notification-private",
      kind: "private",
      title: "已有私聊",
      personaId: persona.id,
      createdAt: 1,
      lastMessageAt: 1,
    });
    await repository.saveMessages([
      {
        id: "old-notification-reply",
        conversationId: conversation.id,
        senderType: "assistant",
        senderPersonaId: persona.id,
        content: "旧回复不能再次通知",
        status: "sent",
        createdAt: 2,
      },
    ]);
    const content = "早上好，今天先完成你的阅读计划。";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(content)),
    );
    const task = schedule({
      notificationEnabled: true,
      prompt: "私密提示词：读取我的私人日记并安排今天",
    });
    await repository.saveSchedule(task);
    await runScheduleNow(task);
    const run = (await db.schedule_runs.toArray())[0]!;
    const reply = (await repository.messages(conversation.id)).find(
      (message) =>
        message.senderType === "assistant" &&
        message.id !== "old-notification-reply",
    )!;
    expect(run.status).toBe("success");
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      task.name,
      `${run.id}:${reply.id}`,
      conversation.id,
      { senderName: persona.name, content, avatar: persona.avatar },
    );
    const preview = notify.mock.calls[0]![3];
    expect(JSON.stringify(preview)).not.toContain(task.prompt);
    expect(JSON.stringify(preview)).not.toContain("旧回复不能再次通知");
  });

  it("群任务逐条通知真实发言者与回复，使用独立通知标识", async () => {
    const notify = vi
      .spyOn(taskNotifications, "showTaskCompletionNotification")
      .mockResolvedValue(true);
    const secondPersona: Persona = {
      ...persona,
      id: "second-persona",
      name: "另一位角色",
      avatar: "🌙",
    };
    await repository.savePersona(secondPersona);
    await repository.saveSpace(
      {
        id: "notification-space",
        name: "今日讨论群",
        description: "",
        icon: "群",
        color: "#888888",
        groupPrompt: "讨论计划",
        turnPolicy: "round_robin",
        maxRounds: 1,
        maxCalls: 2,
        maxOutputTokens: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
      [persona, secondPersona].map((member, sortOrder) => ({
        spaceId: "notification-space",
        personaId: member.id,
        sortOrder,
        isModerator: false,
      })),
    );
    const contents = ["我建议上午先读书。", "我建议下午一起复盘。"];
    let responseIndex = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(contents[responseIndex++]!)),
    );
    const task = schedule({
      targetType: "space",
      targetId: "notification-space",
      notificationEnabled: true,
      prompt: "群任务私密提示词",
    });
    await repository.saveSchedule(task);
    await runScheduleNow(task);
    const run = (await db.schedule_runs.toArray())[0]!;
    const replies = (await repository.messages(run.conversationId!)).filter(
      (message) => message.senderType === "assistant",
    );
    expect(run.status).toBe("success");
    expect(replies).toHaveLength(2);
    expect(notify).toHaveBeenCalledTimes(2);
    for (const [index, sender] of [persona, secondPersona].entries()) {
      expect(notify).toHaveBeenNthCalledWith(
        index + 1,
        task.name,
        `${run.id}:${replies[index]!.id}`,
        run.conversationId,
        {
          senderName: sender.name,
          content: contents[index],
          avatar: sender.avatar,
          conversationTitle: "今日讨论群",
        },
      );
    }
    expect(new Set(notify.mock.calls.map((call) => call[1])).size).toBe(2);
    expect(
      JSON.stringify(notify.mock.calls.map((call) => call[3])),
    ).not.toContain(task.prompt);
  });

  it.each(["returns-false", "throws"] as const)(
    "通知发送 %s 时已保存回复仍记为任务成功",
    async (failureMode) => {
      const notify = vi.spyOn(
        taskNotifications,
        "showTaskCompletionNotification",
      );
      if (failureMode === "throws") {
        notify.mockRejectedValue(new Error("notification unavailable"));
      } else {
        notify.mockResolvedValue(false);
      }
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => response()),
      );
      const task = schedule({ notificationEnabled: true });
      await repository.saveSchedule(task);
      await runScheduleNow(task);
      const run = (await db.schedule_runs.toArray())[0]!;
      expect(run).toMatchObject({ status: "success", leaseExpiresAt: 0 });
      expect(schedulerRuntime.error).toBe("");
      expect(notify).toHaveBeenCalledOnce();
      expect(
        (await repository.messages(run.conversationId!)).at(-1)?.content,
      ).toBe("任务回答");
    },
  );

  it.each(["denied", "granted"])(
    "通知权限为 %s 或系统发送失败时任务仍成功",
    async (permission) => {
      const notification = vi.fn(() => {
        throw new Error("notification unavailable");
      });
      const requestPermission = vi.fn();
      vi.stubGlobal(
        "Notification",
        Object.assign(notification, { permission, requestPermission }),
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => response()),
      );
      const task = schedule({ notificationEnabled: true });
      await repository.saveSchedule(task);
      await runScheduleNow(task);
      expect((await db.schedule_runs.toArray())[0]).toMatchObject({
        status: "success",
        leaseExpiresAt: 0,
      });
      expect(schedulerRuntime.error).toBe("");
      expect(requestPermission).not.toHaveBeenCalled();
      expect(notification).toHaveBeenCalledTimes(
        permission === "granted" ? 1 : 0,
      );
    },
  );

  it("到期一次性任务执行并保存普通私聊，只执行一次", async () => {
    await repository.saveSchedule(schedule());
    const mock = vi.fn(async () => response());
    vi.stubGlobal("fetch", mock);
    await scanDueTasks();
    await scanDueTasks();
    expect(mock).toHaveBeenCalledOnce();
    expect((await db.schedules.get("schedule"))?.enabled).toBe(false);
    const run = (await db.schedule_runs.toArray())[0]!;
    expect(run).toMatchObject({ status: "success", leaseExpiresAt: 0 });
    expect((await db.conversations.get(run.conversationId!))?.kind).toBe(
      "private",
    );
    expect(
      (await repository.messages(run.conversationId!)).at(-1)?.content,
    ).toBe("任务回答");
  });

  it("任务复用角色私聊，忽略旧失败回复，后续人工对话继续携带历史", async () => {
    const conversation = await repository.createConversation({
      id: "existing-chat",
      kind: "private",
      title: "已有私聊",
      personaId: persona.id,
      createdAt: 1,
      lastMessageAt: 1,
    });
    await repository.saveMessages([
      {
        id: "old-user",
        conversationId: conversation.id,
        senderType: "user",
        content: "旧问题",
        status: "sent",
        createdAt: 2,
      },
      {
        id: "old-failed",
        conversationId: conversation.id,
        senderType: "assistant",
        senderPersonaId: persona.id,
        content: "旧失败残留",
        status: "failed",
        createdAt: 3,
      },
    ]);
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return response();
      }),
    );
    const task = schedule();
    await repository.saveSchedule(task);
    await runScheduleNow(task);
    await runScheduleNow(task);
    expect(await db.conversations.count()).toBe(1);
    const runs = await db.schedule_runs.toArray();
    expect(runs).toHaveLength(2);
    expect(
      runs.every(
        (run) =>
          run.status === "success" && run.conversationId === conversation.id,
      ),
    ).toBe(true);
    await sendMessage(conversation, "基于刚才的计划继续");
    const latest = bodies.at(-1)!.messages;
    expect(
      latest.some((message) => message.content.includes(task.prompt)),
    ).toBe(true);
    expect(latest.some((message) => message.content.includes("任务回答"))).toBe(
      true,
    );
    expect(latest.at(-1)?.content).toBe("基于刚才的计划继续");
    expect(
      latest.some((message) => message.content.includes("旧失败残留")),
    ).toBe(false);
  });

  it.each([true, false])(
    "任务触发输入隐藏，仍用于请求与重新生成，人工消息正常显示（保存历史：%s）",
    async (historyEnabled) => {
      await repository.setSettings({ historyEnabled });
      const requests: { messages: { role: string; content: string }[] }[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: RequestInit) => {
          requests.push(JSON.parse(String(init.body)));
          return response();
        }),
      );
      const task = schedule();
      await repository.saveSchedule(task);
      await scanDueTasks();
      const run = (await db.schedule_runs.toArray())[0]!;
      expect(run.status).toBe("success");
      const conversation = (await db.conversations.get(run.conversationId!))!;
      const records = () =>
        historyEnabled
          ? repository.messages(conversation.id)
          : Promise.resolve(getEphemeralMessages(conversation.id));
      const messages = await records();
      const prompt = messages.find((message) => message.senderType === "user")!;
      const reply = messages.find(
        (message) => message.senderType === "assistant",
      )!;
      expect(prompt).toMatchObject({ hidden: true, content: task.prompt });
      expect(reply.hidden).not.toBe(true);
      expect(reply.promptMessageId).toBe(prompt.id);
      expect(requests[0]!.messages.at(-1)?.content).toBe(task.prompt);

      await retryMessage(conversation, reply);
      expect(requests.at(-1)!.messages.at(-1)?.content).toBe(task.prompt);
      expect(
        (await records()).filter((message) => message.hidden),
      ).toHaveLength(1);

      await sendMessage(conversation, "我手动发送的消息");
      expect(
        (await records()).find(
          (message) => message.content === "我手动发送的消息",
        )?.hidden,
      ).not.toBe(true);
      if (!historyEnabled) expect(await db.messages.count()).toBe(0);
    },
  );

  it("群任务连续执行复用现有群会话", async () => {
    await repository.saveSpace(
      {
        id: "task-space",
        name: "讨论群",
        description: "",
        icon: "群",
        color: "#888888",
        groupPrompt: "讨论计划",
        turnPolicy: "round_robin",
        maxRounds: 1,
        maxCalls: 2,
        maxOutputTokens: 1000,
        createdAt: 1,
        updatedAt: 1,
      },
      [
        {
          spaceId: "task-space",
          personaId: persona.id,
          sortOrder: 0,
          isModerator: false,
        },
      ],
    );
    const chat = await repository.createConversation({
      id: "existing-group",
      kind: "group",
      title: "讨论群",
      spaceId: "task-space",
      createdAt: 1,
      lastMessageAt: 1,
    });
    const task = schedule({ targetType: "space", targetId: "task-space" });
    await repository.saveSchedule(task);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response()),
    );
    await runScheduleNow(task);
    await runScheduleNow(task);
    expect(await db.conversations.count()).toBe(1);
    expect(
      (await db.schedule_runs.toArray()).every(
        (run) => run.status === "success" && run.conversationId === chat.id,
      ),
    ).toBe(true);
    expect(
      (await repository.messages(chat.id)).filter(
        (message) => message.senderType === "assistant",
      ),
    ).toHaveLength(2);
  });

  it("错过的默认策略只记录跳过，不调用模型", async () => {
    await repository.saveSchedule(
      schedule({ nextRunAt: Date.now() - 3600000 }),
    );
    const mock = vi.fn();
    vi.stubGlobal("fetch", mock);
    await scanDueTasks();
    expect(mock).not.toHaveBeenCalled();
    expect((await db.schedule_runs.toArray())[0]).toMatchObject({
      status: "skipped",
      errorCode: "MISSED",
    });
    expect((await db.schedules.get("schedule"))?.enabled).toBe(false);
  });

  it("周期任务仅补最近一次，推进到未来而不积压历史调用", async () => {
    await repository.saveSchedule(
      schedule({
        scheduleType: "daily",
        localTime: "00:00",
        nextRunAt: Date.now() - 4 * 86400000,
        missedPolicy: "latest",
      }),
    );
    const mock = vi.fn(async () => response());
    vi.stubGlobal("fetch", mock);
    await scanDueTasks();
    await scanDueTasks();
    expect(mock).toHaveBeenCalledOnce();
    const run = (await db.schedule_runs.toArray())[0]!;
    expect(run.status).toBe("success");
    expect(run.scheduledFor).toBeGreaterThan(Date.now() - 86400000);
    expect((await db.schedules.get("schedule"))!.nextRunAt).toBeGreaterThan(
      Date.now(),
    );
  });

  it("凭据锁定记录失败且不自动重发，手动重试建立关联的新记录", async () => {
    const task = schedule();
    await repository.saveSchedule(task);
    credentials.lock();
    const mock = vi.fn(async () => response());
    vi.stubGlobal("fetch", mock);
    await scanDueTasks();
    await scanDueTasks();
    expect(mock).not.toHaveBeenCalled();
    const failed = (await db.schedule_runs.toArray())[0]!;
    expect(failed).toMatchObject({
      status: "failed",
      errorCode: "CREDENTIAL_LOCKED",
    });
    await credentials.set("ref", "test-private-key");
    await runScheduleNow(task, failed.id);
    expect(mock).toHaveBeenCalledOnce();
    const retry = (await db.schedule_runs.toArray()).find(
      (run) => run.id !== failed.id,
    )!;
    expect(retry).toMatchObject({ status: "success", retryOf: failed.id });
    expect(retry.scheduledFor).not.toBe(failed.scheduledFor);
  });
});
