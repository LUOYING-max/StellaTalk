import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db } from "../src/data/db";
import * as database from "../src/data/db";
import { repository } from "../src/data/repositories";
import {
  parseBackup,
  validateRecord,
} from "../src/data/repositories/validation";
import {
  isCustomConversationPet,
  type CustomConversationPet,
} from "../src/core/pet/custom";
import { seedTestPersonas } from "./fixtures/personas";
import type { Conversation } from "../src/data/models";

const image = "data:image/png;base64,iVBORw0KGgo=";
const pet: CustomConversationPet = {
  name: "小云",
  image,
  source: "custom",
  layout: "single",
};
const chat = (id = "pet-chat"): Conversation => ({
  id,
  kind: "private",
  title: "原会话",
  personaId: "persona-stella",
  summary: "不变",
  createdAt: 100,
  lastMessageAt: 200,
});
beforeEach(async () => {
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
  await repository.createConversation(chat());
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => db.delete());

describe("自定义与公共宠物快照", () => {
  it("持久化自定义图片及名称，关闭开关保留，切回内置清除快照", async () => {
    await repository.setConversationPet("pet-chat", "character-dusk-star");
    await repository.setCustomConversationPet("pet-chat", {
      ...pet,
      name: " 小云 ",
    });
    const stored = await db.conversations.get("pet-chat");
    expect(stored).toEqual({ ...chat(), customChatPet: pet });
    await repository.setConversationPetEnabled("pet-chat", false);
    await repository.setConversationPetEnabled("pet-chat", true);
    db.close();
    await db.open();
    expect((await db.conversations.get("pet-chat"))?.customChatPet).toEqual(
      pet,
    );
    await repository.setConversationPet("pet-chat", "character-dusk-star");
    expect(await db.conversations.get("pet-chat")).toMatchObject({
      chatPetId: "character-dusk-star",
      chatPetEnabled: true,
    });
    expect(
      (await db.conversations.get("pet-chat"))?.customChatPet,
    ).toBeUndefined();
  });
  it("备份恢复保存完整公共快照，后续无需重新请求图片", async () => {
    const shared: CustomConversationPet = {
      ...pet,
      source: "shared",
      catalogId: "public-cat",
    };
    await repository.setCustomConversationPet("pet-chat", shared);
    const backup = await repository.exportData();
    expect(parseBackup(backup).conversations[0]?.customChatPet).toEqual(shared);
    await repository.setConversationPet("pet-chat", "character-dusk-star");
    await repository.importData(backup);
    expect((await db.conversations.get("pet-chat"))?.customChatPet).toEqual(
      shared,
    );
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBeUndefined();
  });
  it("拒绝未知字段、超长、远程路径、非法标识及双重选择，坏备份不改数据", async () => {
    const bad = [
      null,
      [],
      { ...pet, name: " " },
      { ...pet, name: "a".repeat(61) },
      { ...pet, image: "https://example.test/cat.png" },
      { ...pet, image: "data:image/svg+xml;base64,PHN2Zz4=" },
      { ...pet, image: image + "a".repeat(512 * 1024) },
      { ...pet, source: "remote" },
      { ...pet, catalogId: "../cat" },
      { ...pet, layout: "html" },
      { ...pet, html: "<script>" },
    ];
    for (const value of bad) {
      expect(isCustomConversationPet(value)).toBe(false);
      await expect(
        repository.setCustomConversationPet(
          "pet-chat",
          value as CustomConversationPet,
        ),
      ).rejects.toThrow();
    }
    expect(() =>
      validateRecord("conversations", {
        ...chat(),
        chatPetId: "character-dusk-star",
        customChatPet: pet,
      }),
    ).toThrow("同时设置");
    const before = await db.conversations.get("pet-chat");
    const backup = JSON.parse(await repository.exportData());
    backup.data.conversations[0].customChatPet = { ...pet, image: "bad" };
    await expect(repository.importData(JSON.stringify(backup))).rejects.toThrow(
      "customChatPet",
    );
    expect(await db.conversations.get("pet-chat")).toEqual(before);
    await expect(
      repository.setCustomConversationPet("missing", pet),
    ).rejects.toThrow("不存在");
  });
  it("重复会话合并保留主会话选择，主会话未选时采用最近完整快照", async () => {
    await db.conversations.bulkAdd([
      {
        ...chat("old"),
        customChatPet: { ...pet, name: "旧宠物" },
        createdAt: 300,
        lastMessageAt: 400,
      },
      {
        ...chat("latest"),
        customChatPet: pet,
        createdAt: 500,
        lastMessageAt: 600,
      },
    ]);
    await repository.initialize();
    expect((await db.conversations.get("pet-chat"))?.customChatPet).toEqual(
      pet,
    );
    expect(await db.conversations.get("latest")).toBeUndefined();
    await db.conversations.add({
      ...chat("new-duplicate"),
      chatPetId: "character-dusk-star",
      createdAt: 700,
      lastMessageAt: 800,
    });
    await repository.initialize();
    expect((await db.conversations.get("pet-chat"))?.customChatPet).toEqual(
      pet,
    );
    expect((await db.conversations.get("pet-chat"))?.chatPetId).toBeUndefined();
  });
  it("保存时切账号会拒绝保存，调用者修改对象不会改变已选快照", async () => {
    const account = vi.spyOn(database, "activeAccountId").mockReturnValue("a");
    const stale = repository.setCustomConversationPet("pet-chat", pet);
    account.mockReturnValue("b");
    await expect(stale).rejects.toThrow("账号已切换");
    expect(
      (await db.conversations.get("pet-chat"))?.customChatPet,
    ).toBeUndefined();
    const mutable = { ...pet };
    const saved = repository.setCustomConversationPet("pet-chat", mutable);
    mutable.name = "不是刚选的名字";
    await saved;
    expect((await db.conversations.get("pet-chat"))?.customChatPet).toEqual(
      pet,
    );
  });
});
