import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import type { Conversation } from "../src/data/models";
import {
  CONVERSATION_PETS,
  getConversationPet,
  isConversationPetId,
  type ConversationPetId,
} from "../src/core/pet/catalog";
import { repository } from "../src/data/repositories";
import {
  parseBackup,
  validateRecord,
} from "../src/data/repositories/validation";
import { seedTestPersonas } from "./fixtures/personas";

const conversation = (id = "pet-chat"): Conversation => ({
  id,
  kind: "private",
  title: "宠物选择测试",
  personaId: id === "other-chat" ? "persona-researcher" : "persona-stella",
  summary: "保留会话内容",
  pinnedAt: 50,
  unread: true,
  createdAt: 100,
  lastMessageAt: 200,
});

beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
  await repository.createConversation(conversation());
  await repository.createConversation(conversation("other-chat"));
});

afterAll(async () => db.delete());

describe("会话宠物角色选择持久化", () => {
  it("下架宠物，旧会话和备份兼容回退且不改变开关或聊天内容", async () => {
    expect(CONVERSATION_PETS.map((pet) => pet.id)).toEqual([
      "character-dusk-star",
      "character-crystal-cat",
      "character-frost-dragon",
      "character-crimson-moon",
      "character-snowbell",
      "character-silver-cross",
      "character-jade-rose",
      "character-amber-bloom",
      "character-ruby-hood",
      "character-maple-witch",
      "character-neon-chime",
      "character-violet-aria",
      "character-midnight-paw",
      "character-jiangshu",
      "character-luzhi",
      "character-xieguanlan",
      "character-knight",
      "character-mage",
      "character-demonlord",
      "character-dragknight",
      "character-elfprince",
      "character-priest",
      "character-assassin",
      "character-king",
    ]);
    await repository.setConversationPetEnabled("pet-chat", false);
    const before = await db.conversations.get("pet-chat");
    for (const retired of ["pusheen", "character-tide-maid", "boba", "boxcat", "byte-bunny", "scoop", "nukey"]) {
      expect(isConversationPetId(retired)).toBe(false);
      expect(getConversationPet(retired).id).toBe("character-dusk-star");
      await expect(
        repository.setConversationPet("pet-chat", retired as ConversationPetId),
      ).rejects.toThrow("角色无效");
      expect(
        validateRecord("conversations", { ...before, chatPetId: retired }),
      ).toEqual({ ...before, chatPetId: "character-dusk-star" });
      await db.conversations.update("pet-chat", {
        chatPetId: retired as ConversationPetId,
      });
      const backup = parseBackup(await repository.exportData());
      expect(
        backup.conversations.find((chat) => chat.id === "pet-chat"),
      ).toEqual({
        ...before,
        chatPetId: "character-dusk-star",
      });
      await repository.initialize();
      expect(await db.conversations.get("pet-chat")).toEqual({
        ...before,
        chatPetId: "character-dusk-star",
      });
    }
  });

  it("兼容未选择角色的旧会话，不自动写入角色或开启宠物", async () => {
    expect(validateRecord("conversations", conversation())).not.toHaveProperty(
      "chatPetId",
    );
    const backup = await repository.exportData();
    await repository.importData(backup);
    const saved = await db.conversations.get("pet-chat");
    expect(saved).not.toHaveProperty("chatPetId");
    expect(saved).not.toHaveProperty("chatPetEnabled");
  });

  it.each([
    "character-silver-cross",
    "character-jade-rose",
    "character-amber-bloom",
    "character-ruby-hood",
    "character-maple-witch",
    "character-neon-chime",
    "character-violet-aria",
    "character-midnight-paw",
  ] as const)("新角色 %s 可选择、重开数据库并通过备份恢复", async (petId) => {
    await repository.setConversationPetEnabled("pet-chat", true);
    const before = await db.conversations.get("pet-chat");
    expect(isConversationPetId(petId)).toBe(true);
    await repository.setConversationPet("pet-chat", petId);
    db.close();
    await db.open();
    expect(await db.conversations.get("pet-chat")).toEqual({
      ...before,
      chatPetId: petId,
    });
    const backup = await repository.exportData();
    expect(
      parseBackup(backup).conversations.find((chat) => chat.id === "pet-chat"),
    ).toHaveProperty("chatPetId", petId);
    await repository.setConversationPet("pet-chat", "character-dusk-star");
    await repository.importData(backup);
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBe(petId);
    expect(
      (await db.conversations.get("other-chat"))?.chatPetId,
    ).toBeUndefined();
  });

  it("仅更改当前会话的角色，重开数据库后保留且不修改开关、时间与其他内容", async () => {
    await repository.setConversationPetEnabled("pet-chat", false);
    const before = await db.conversations.get("pet-chat");
    const other = await db.conversations.get("other-chat");
    await repository.setConversationPet("pet-chat", "character-neon-chime");
    expect(await db.conversations.get("pet-chat")).toEqual({
      ...before,
      chatPetId: "character-neon-chime",
    });
    db.close();
    await db.open();
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBe(
      "character-neon-chime",
    );
    expect(await db.conversations.get("other-chat")).toEqual(other);
  });

  it("角色与开关可独立连续保存，关闭再开启保留原有选择", async () => {
    await Promise.all([
      repository.setConversationPet("pet-chat", "character-snowbell"),
      repository.setConversationPetEnabled("pet-chat", true),
    ]);
    expect(await db.conversations.get("pet-chat")).toMatchObject({
      chatPetId: "character-snowbell",
      chatPetEnabled: true,
    });
    await repository.setConversationPetEnabled("pet-chat", false);
    await repository.setConversationPetEnabled("pet-chat", true);
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBe(
      "character-snowbell",
    );
  });

  it("发送新消息或打开同一伙伴的已有会话不重置选择", async () => {
    await repository.setConversationPet("pet-chat", "character-crystal-cat");
    await repository.saveMessage({
      id: "pet-message",
      conversationId: "pet-chat",
      senderType: "user",
      content: "你好",
      status: "sent",
      createdAt: 300,
    });
    const existing = await repository.createConversation({
      ...conversation("duplicate"),
      chatPetId: "character-crimson-moon",
      createdAt: 400,
      lastMessageAt: 400,
    });
    expect(existing.id).toBe("pet-chat");
    expect(existing.chatPetId).toBe("character-crystal-cat");
    expect((await db.conversations.get("pet-chat"))?.lastMessageAt).toBe(300);
  });

  it("备份与恢复保留各会话独立选择，包括显式选择默认角色", async () => {
    await repository.setConversationPet("pet-chat", "character-dusk-star");
    await repository.setConversationPet("other-chat", "character-dusk-star");
    const backup = await repository.exportData();
    const parsed = parseBackup(backup);
    expect(
      parsed.conversations.find((chat) => chat.id === "pet-chat"),
    ).toHaveProperty("chatPetId", "character-dusk-star");
    expect(
      parsed.conversations.find((chat) => chat.id === "other-chat"),
    ).toHaveProperty("chatPetId", "character-dusk-star");
    await repository.setConversationPet("pet-chat", "character-neon-chime");
    await repository.importData(backup);
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBe(
      "character-dusk-star",
    );
    expect((await db.conversations.get("other-chat"))?.chatPetId).toBe(
      "character-dusk-star",
    );
  });

  it("拒绝未知角色、非法类型及不存在的会话，破损备份不会覆盖数据", async () => {
    const before = await db.conversations.get("pet-chat");
    for (const value of ["unknown-pet", "", 1, true, null, undefined]) {
      await expect(
        repository.setConversationPet("pet-chat", value as ConversationPetId),
      ).rejects.toThrow("角色无效");
      if (value !== undefined)
        expect(() =>
          validateRecord("conversations", {
            ...conversation(),
            chatPetId: value,
          }),
        ).toThrow("chatPetId");
    }
    await expect(
      repository.setConversationPet("missing", "character-neon-chime"),
    ).rejects.toThrow("不存在");
    const backup = JSON.parse(await repository.exportData());
    backup.data.conversations[0].chatPetId = "unknown-pet";
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "chatPetId",
    );
    expect(await db.conversations.get("pet-chat")).toEqual(before);
  });

  it("合并重复会话时保留主会话显式选择的默认角色", async () => {
    await repository.setConversationPet("pet-chat", "character-dusk-star");
    await db.conversations.add({
      ...conversation("duplicate"),
      chatPetId: "character-neon-chime",
      createdAt: 300,
      lastMessageAt: 400,
    });
    await repository.initialize();
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBe("character-dusk-star");
    expect(await db.conversations.get("duplicate")).toBeUndefined();
  });

  it("主会话缺少角色时采用最近重复会话的选择", async () => {
    await db.conversations.bulkAdd([
      {
        ...conversation("older"),
        chatPetId: "character-crystal-cat",
        createdAt: 300,
        lastMessageAt: 400,
      },
      {
        ...conversation("latest"),
        chatPetId: "character-snowbell",
        createdAt: 500,
        lastMessageAt: 600,
      },
    ]);
    await repository.initialize();
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBe(
      "character-snowbell",
    );
    expect(await db.conversations.get("older")).toBeUndefined();
    expect(await db.conversations.get("latest")).toBeUndefined();
  });
});
