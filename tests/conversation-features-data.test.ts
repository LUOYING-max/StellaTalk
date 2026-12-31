import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { useWorkspaceStore } from "../src/stores/workspace";
import type { Conversation, Message, Space } from "../src/data/models";
import { seedTestPersonas } from "./fixtures/personas";

const stamp = 1_700_000_000_000;
const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=";
const conversation = (id = "chat"): Conversation => ({
  id,
  kind: "private",
  title: "测试会话",
  personaId: "persona-stella",
  lastMessageAt: stamp,
  createdAt: stamp,
});
const message = (index: number, content = `消息 ${index}`): Message => ({
  id: `m-${String(index).padStart(3, "0")}`,
  conversationId: "chat",
  senderType: "user",
  content,
  status: "sent",
  createdAt: stamp + index,
});
const space: Space = {
  id: "group",
  name: "群聊",
  description: "",
  icon: image,
  color: "#888888",
  groupPrompt: "",
  turnPolicy: "round_robin",
  maxRounds: 1,
  maxCalls: 6,
  maxOutputTokens: 1000,
  createdAt: stamp,
  updatedAt: stamp,
};

beforeEach(async () => {
  vi.restoreAllMocks();
  setActivePinia(createPinia());
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
  await repository.createConversation(conversation());
});
afterAll(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

describe("会话操作与新增元数据", () => {
  it("置顶、未读可持久化且更新消息时保留，取消置顶不更改活动时间", async () => {
    vi.spyOn(Date, "now").mockReturnValue(stamp + 1000);
    await repository.setConversationBackground("chat", image);
    await repository.setConversationPinned("chat", true);
    await repository.markConversationUnread("chat", true);
    vi.spyOn(Date, "now").mockReturnValue(stamp + 2000);
    await repository.setConversationPinned("chat", true);
    await repository.saveMessage(message(1));
    expect(await db.conversations.get("chat")).toMatchObject({
      pinnedAt: stamp + 1000,
      unread: true,
      lastMessageAt: stamp + 1,
      chatBackground: image,
    });
    await db.close();
    await db.open();
    expect((await db.conversations.get("chat"))?.unread).toBe(true);
    await repository.markConversationUnread("chat", false);
    await repository.setConversationPinned("chat", false);
    const result = (await db.conversations.get("chat"))!;
    expect(result).not.toHaveProperty("pinnedAt");
    expect(result.unread).toBe(false);
    expect(result.lastMessageAt).toBe(stamp + 1);
  });

  it("会话列表置顶优先，同类会话按活动时间排序", async () => {
    await repository.createConversation({
      ...conversation("newer"),
      personaId: "persona-researcher",
      lastMessageAt: stamp + 100,
    });
    await repository.setConversationPinned("chat", true);
    const store = useWorkspaceStore();
    await store.refresh();
    expect(store.conversations.map((item) => item.id)).toEqual([
      "chat",
      "newer",
    ]);
    await repository.setConversationPinned("chat", false);
    await store.refresh();
    expect(store.conversations.map((item) => item.id)).toEqual([
      "newer",
      "chat",
    ]);
  });

  it("备份恢复保留群图片、置顶未读、稳定提及 ID，兼容缺少新字段的旧会话", async () => {
    expect(await db.conversations.get("chat")).not.toHaveProperty("pinnedAt");
    await repository.saveSpace(space, []);
    await repository.setConversationPinned("chat", true);
    await repository.markConversationUnread("chat", true);
    await repository.saveMessage({
      ...message(1, "@Stella 你好"),
      mentionPersonaIds: ["persona-stella"],
    });
    const backup = await repository.exportData();
    await repository.importData(backup);
    expect((await db.spaces.get("group"))?.icon).toBe(image);
    expect(await db.conversations.get("chat")).toMatchObject({ unread: true });
    expect((await db.conversations.get("chat"))?.pinnedAt).toBeGreaterThan(0);
    expect((await repository.messages("chat"))[0]?.mentionPersonaIds).toEqual([
      "persona-stella",
    ]);
  });

  it("拒绝不存在的会话、无效状态、非图片群头像与错误提及元数据", async () => {
    await expect(
      repository.setConversationPinned("missing", true),
    ).rejects.toThrow("不存在");
    await expect(
      repository.markConversationUnread("missing", true),
    ).rejects.toThrow("不存在");
    await expect(
      repository.setConversationPinned("chat", "yes" as unknown as boolean),
    ).rejects.toThrow();
    await expect(
      repository.markConversationUnread("chat", 1 as unknown as boolean),
    ).rejects.toThrow();
    await expect(
      repository.saveSpace(
        { ...space, icon: "https://example.test/avatar.png" },
        [],
      ),
    ).rejects.toThrow();
    await expect(
      repository.saveMessage({ ...message(1), mentionPersonaIds: ["p", "p"] }),
    ).rejects.toThrow();
    await expect(
      repository.saveMessage({ ...message(1), mentionPersonaIds: [""] }),
    ).rejects.toThrow();
  });

  it("定时触发输入在原始历史与备份恢复中保留隐藏标记和回复关联", async () => {
    const prompt = { ...message(1, "定时任务内部提示词"), hidden: true };
    await repository.saveMessages([
      prompt,
      {
        ...message(2, "到点了，记得休息。"),
        senderType: "assistant",
        senderPersonaId: "persona-stella",
        promptMessageId: prompt.id,
      },
    ]);
    expect((await repository.messages("chat"))[0]).toMatchObject(prompt);
    expect(
      (await repository.messagesAround("chat", "m-002", 1))[0],
    ).toMatchObject(prompt);
    const backup = await repository.exportData();
    await repository.importData(backup);
    expect(await db.messages.get(prompt.id)).toMatchObject(prompt);
    expect((await db.messages.get("m-002"))?.promptMessageId).toBe(prompt.id);
    await expect(
      repository.saveMessage({
        ...message(3),
        hidden: "true" as unknown as boolean,
      }),
    ).rejects.toThrow("hidden");
  });
});

describe("全文记录搜索与按 ID 定位", () => {
  it("搜索覆盖尚未加载的旧记录，忽略大小写且将符号按字面匹配", async () => {
    await repository.saveMessages(
      Array.from({ length: 110 }, (_, index) =>
        message(index, index === 3 ? "历史 ABC.* 计划" : `消息 ${index}`),
      ),
    );
    expect(
      (await repository.messages("chat")).some((item) => item.id === "m-003"),
    ).toBe(false);
    expect(
      (await repository.searchMessages("chat", "  abc.* ")).map(
        (item) => item.id,
      ),
    ).toEqual(["m-003"]);
    expect(await repository.searchMessages("chat", "A.*计划")).toEqual([]);
    expect(
      (await repository.searchMessages("chat", " ")).map((item) => item.id),
    ).toEqual((await repository.messages("chat")).map((item) => item.id));
  });

  it("同毫秒搜索游标跨页不重复不遗漏，且不混入其他会话", async () => {
    await repository.createConversation({
      ...conversation("other"),
      personaId: "persona-researcher",
    });
    await repository.saveMessages([
      ...Array.from({ length: 75 }, (_, index) => ({
        ...message(index, "共同关键词"),
        createdAt: stamp,
      })),
      { ...message(100, "共同关键词"), conversationId: "other" },
    ]);
    const recent = await repository.searchMessages("chat", "关键词");
    expect(recent).toHaveLength(50);
    const oldest = recent[0]!;
    const older = await repository.searchMessages("chat", "关键词", {
      createdAt: oldest.createdAt,
      id: oldest.id,
    });
    expect(older).toHaveLength(25);
    const ids = [...older, ...recent].map((item) => item.id);
    expect(new Set(ids).size).toBe(75);
    expect(ids).toEqual(
      Array.from({ length: 75 }, (_, index) => message(index).id),
    );
  });

  it.each(["", "共同关键词"])(
    "搜索“%s”分页跳过隐藏输入，隐藏记录不占用可见页大小",
    async (query) => {
      const records = Array.from({ length: 150 }, (_, index) => ({
        ...message(index, "共同关键词"),
        createdAt: stamp,
        ...(index % 2 ? { hidden: true } : {}),
      }));
      await repository.saveMessages(records);
      const recent = await repository.searchMessages("chat", query);
      expect(recent).toHaveLength(50);
      const oldest = recent[0]!;
      const older = await repository.searchMessages("chat", query, {
        createdAt: oldest.createdAt,
        id: oldest.id,
      });
      expect(older).toHaveLength(25);
      expect([...older, ...recent].map((item) => item.id)).toEqual(
        records.filter((item) => !item.hidden).map((item) => item.id),
      );
      expect(await repository.messages("chat", undefined, 200)).toHaveLength(
        150,
      );
    },
  );

  it("搜索使用可见正文，不匹配历史内部角色标签", async () => {
    await repository.saveMessage({
      ...message(1, "[角色：persona-stella]\n可见正文"),
      senderType: "assistant",
      senderPersonaId: "persona-stella",
    });
    expect(await repository.searchMessages("chat", "角色：")).toEqual([]);
    expect((await repository.searchMessages("chat", "正文"))[0]?.content).toBe(
      "可见正文",
    );
  });

  it("目标消息按复合游标返回前后上下文，边缘和外来 ID 均安全", async () => {
    await repository.saveMessages(
      Array.from({ length: 80 }, (_, index) => ({
        ...message(index),
        createdAt: stamp,
      })),
    );
    expect(
      (await repository.messagesAround("chat", "m-020", 2)).map(
        (item) => item.id,
      ),
    ).toEqual(["m-018", "m-019", "m-020", "m-021", "m-022"]);
    expect(
      (await repository.messagesAround("chat", "m-000", 2)).map(
        (item) => item.id,
      ),
    ).toEqual(["m-000", "m-001", "m-002"]);
    expect(await repository.messagesAround("other", "m-020")).toEqual([]);
    expect(await repository.messagesAround("chat", "missing")).toEqual([]);
  });

  it("无效的搜索或定位参数给出校验错误", async () => {
    await expect(
      repository.searchMessages("chat", "词", undefined, 0),
    ).rejects.toThrow("参数");
    await expect(
      repository.searchMessages("chat", "词", { createdAt: -1, id: "m" }),
    ).rejects.toThrow("参数");
    await expect(
      repository.searchMessages("chat", "词", null as never),
    ).rejects.toThrow("参数");
    await expect(repository.messagesAround("chat", "m", 0)).rejects.toThrow(
      "参数",
    );
  });
});
