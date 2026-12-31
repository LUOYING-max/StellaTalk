import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { parseBackup } from "../src/data/repositories/validation";
import { withRuntimeJob } from "../src/core/security/runtime";
import type { Conversation, Schedule, Space } from "../src/data/models";
import { seedTestPersonas } from "./fixtures/personas";

const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
const privateChat = (id: string, createdAt = 10): Conversation => ({
  id,
  kind: "private",
  title: "与 Stella 的对话",
  personaId: "persona-stella",
  createdAt,
  lastMessageAt: createdAt,
});
const task: Schedule = {
  id: "task",
  name: "计划",
  enabled: true,
  scheduleType: "once",
  localTime: "08:00",
  weekdays: [],
  nextRunAt: 100,
  timezone: "Asia/Shanghai",
  targetType: "persona",
  targetId: "persona-stella",
  prompt: "安排计划",
  notificationEnabled: false,
  missedPolicy: "skip",
  createdAt: 1,
  updatedAt: 1,
};
const space: Space = {
  id: "space",
  name: "群聊",
  description: "",
  icon: "群",
  color: "#888888",
  groupPrompt: "",
  turnPolicy: "round_robin",
  maxRounds: 1,
  maxCalls: 2,
  maxOutputTokens: 1000,
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
});
afterAll(async () => db.delete());

describe("每个目标统一会话", () => {
  it("并发创建角色私聊和群聊均返回唯一已有会话", async () => {
    const chats = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        repository.createConversation(privateChat(`private-${index}`)),
      ),
    );
    expect(new Set(chats.map((item) => item.id)).size).toBe(1);
    await repository.saveSpace(space, [
      {
        spaceId: space.id,
        personaId: "persona-stella",
        sortOrder: 0,
        isModerator: false,
      },
    ]);
    const groups = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        repository.createConversation({
          id: `group-${index}`,
          kind: "group",
          title: space.name,
          spaceId: space.id,
          createdAt: index + 1,
          lastMessageAt: index + 1,
        }),
      ),
    );
    expect(new Set(groups.map((item) => item.id)).size).toBe(1);
    expect(await db.conversations.count()).toBe(2);
  });

  it("启动合并旧 task_run 与重复私聊，保留消息、背景和运行引用", async () => {
    await db.conversations.bulkAdd([
      privateChat("main"),
      privateChat("duplicate", 20),
      {
        ...privateChat("legacy-task", 1),
        kind: "task_run",
        chatBackground: image,
        lastMessageAt: 100,
      } as unknown as Conversation,
    ]);
    await db.messages.bulkAdd(
      ["main", "duplicate", "legacy-task"].map((id, index) => ({
        id: `message-${index}`,
        conversationId: id,
        senderType: "user" as const,
        content: id,
        status: "sent" as const,
        createdAt: index + 50,
      })),
    );
    await repository.saveSchedule(task);
    const run = (await repository.claimRun(task.id, task.nextRunAt))!;
    await repository.saveRun({
      ...run,
      status: "success",
      conversationId: "legacy-task",
      leaseExpiresAt: 0,
    });
    await repository.initialize();
    expect(await db.conversations.count()).toBe(1);
    expect(await db.conversations.get("main")).toMatchObject({
      kind: "private",
      title: "与 Stella 的对话",
      createdAt: 1,
      lastMessageAt: 100,
      chatBackground: image,
    });
    expect(
      (await repository.messages("main")).map((item) => item.content),
    ).toEqual(["main", "duplicate", "legacy-task"]);
    expect((await db.schedule_runs.get(run.id))?.conversationId).toBe("main");
    await repository.initialize();
    expect(await db.messages.count()).toBe(3);
  });

  it("仅有旧任务会话时迁移为伙伴或群聊的常规标题", async () => {
    await db.conversations.add({
      ...privateChat("legacy-private"),
      kind: "task_run",
      title: "每日提醒",
    } as unknown as Conversation);
    await repository.saveSpace(space, [
      {
        spaceId: space.id,
        personaId: "persona-stella",
        sortOrder: 0,
        isModerator: false,
      },
    ]);
    await db.conversations.add({
      id: "legacy-group",
      kind: "task_run",
      title: "群聊定时计划",
      spaceId: space.id,
      createdAt: 1,
      lastMessageAt: 1,
    } as unknown as Conversation);
    await repository.initialize();
    expect(await db.conversations.get("legacy-private")).toMatchObject({
      kind: "private",
      title: "与Stella的对话",
    });
    expect(await db.conversations.get("legacy-group")).toMatchObject({
      kind: "group",
      title: space.name,
    });
    const backup = JSON.parse(await repository.exportData());
    for (const chat of backup.data.conversations) {
      chat.kind = "task_run";
      chat.title = "旧计划标题";
    }
    await repository.importData(JSON.stringify(backup));
    expect((await db.conversations.get("legacy-private"))?.title).toBe(
      "与Stella的对话",
    );
    expect((await db.conversations.get("legacy-group"))?.title).toBe(
      space.name,
    );
  });

  it("另一页面正在生成时延后迁移，租约结束后合并", async () => {
    await db.conversations.bulkAdd([
      privateChat("main"),
      privateChat("duplicate", 20),
    ]);
    await withRuntimeJob("chat", "duplicate", async () => {
      await repository.initialize();
      expect(await db.conversations.count()).toBe(2);
    });
    await repository.initialize();
    expect(await db.conversations.count()).toBe(1);
  });

  it("背景与引用参与备份白名单，旧任务备份导入后归入统一会话", async () => {
    const chat = await repository.createConversation(privateChat("main"));
    await repository.setConversationBackground(chat.id, image);
    await repository.saveMessage({
      id: "message",
      conversationId: chat.id,
      senderType: "user",
      content: "回复内容",
      status: "sent",
      createdAt: 20,
      replyTo: { messageId: "source", senderName: "角色", content: "引用快照" },
    });
    const backup = JSON.parse(await repository.exportData());
    expect(backup.data.conversations[0].chatBackground).toBe(image);
    expect(backup.data.messages[0].replyTo.content).toBe("引用快照");
    backup.data.conversations[0].title = "我的自定义标题";
    backup.data.conversations.push({
      ...privateChat("old-task", 1),
      kind: "task_run",
      title: "每日提醒",
    });
    backup.data.messages.push({
      ...backup.data.messages[0],
      id: "task-message",
      conversationId: "old-task",
      replyTo: undefined,
    });
    const encoded = JSON.stringify(backup);
    expect(
      parseBackup(encoded).conversations.find((item) => item.id === "old-task")
        ?.kind,
    ).toBe("private");
    await repository.importData(encoded);
    expect(await db.conversations.count()).toBe(1);
    expect(await db.messages.count()).toBe(2);
    expect((await repository.messages(chat.id))[0]?.replyTo?.content).toBe(
      "引用快照",
    );
    expect((await db.conversations.get(chat.id))?.chatBackground).toBe(image);
    expect((await db.conversations.get(chat.id))?.title).toBe("我的自定义标题");
  });

  it("拒绝不安全背景及非法引用字段，清除背景可正常持久化", async () => {
    const chat = await repository.createConversation(privateChat("main"));
    for (const background of [
      "https://example.com/image.png",
      "data:image/svg+xml;base64,PHN2Zz4=",
      "file:///private/image.jpg",
    ])
      await expect(
        repository.setConversationBackground(chat.id, background),
      ).rejects.toThrow("chatBackground");
    await repository.setConversationBackground(chat.id, image);
    await repository.setConversationBackground(chat.id, "");
    expect((await db.conversations.get(chat.id))?.chatBackground).toBe("");
    await expect(
      repository.saveMessage({
        id: "message",
        conversationId: chat.id,
        senderType: "user",
        content: "回复",
        status: "sent",
        createdAt: 20,
        replyTo: {
          messageId: "source",
          senderName: "角色",
          content: "长".repeat(4001),
        },
      }),
    ).rejects.toThrow("replyTo");
    await expect(
      repository.saveMessage({
        id: "invalid-prompt",
        conversationId: chat.id,
        senderType: "user",
        promptMessageId: "source",
        content: "用户消息不能绑定原提问",
        status: "sent",
        createdAt: 30,
      }),
    ).rejects.toThrow("仅助理回复");
  });
});
