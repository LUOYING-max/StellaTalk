import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { Blob as NodeBlob } from "node:buffer";
import Dexie from "dexie";
import {
  activateAccountDatabase,
  deactivateAccountDatabase,
  db,
  type StellaDatabase,
} from "../src/data/db";
import { repository } from "../src/data/repositories";
import { DATA_REPLACEMENT_KEY } from "../src/core/security/runtime";
import type { Conversation, MediaRecord, Message } from "../src/data/models";

const boundary = vi.hoisted(() => ({ afterLeaseCheck: vi.fn(async () => {}) }));
vi.mock("../src/core/security/runtime", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("../src/core/security/runtime")>();
  return {
    ...original,
    assertRuntimeCurrent: async (
      ...args: Parameters<typeof original.assertRuntimeCurrent>
    ) => {
      await original.assertRuntimeCurrent(...args);
      await boundary.afterLeaseCheck();
    },
  };
});

const databases = new Set<StellaDatabase>();
let accountA: string;
let accountB: string;
let databaseA: StellaDatabase;
let databaseB: StellaDatabase;
const conversation: Conversation = {
  id: "shared-conversation-id",
  kind: "private",
  title: "从同一备份导入的会话",
  createdAt: 1,
  lastMessageAt: 1,
  personaId: "shared-persona-id",
};
const message = (id = "account-a-message"): Message => ({
  id,
  conversationId: conversation.id,
  senderType: "user",
  content: "只属于账号 A 的消息",
  status: "sent",
  createdAt: 100,
});
const media = (id = "shared-media-id"): MediaRecord => ({
  id,
  blob: new NodeBlob([new Uint8Array([137, 80, 78, 71])], {
    type: "image/png",
  }) as unknown as Blob,
  mimeType: "image/png",
  name: "账号本地图片",
  size: 4,
  createdAt: 1,
});
async function selectAccount(accountId: string) {
  await activateAccountDatabase(accountId);
  const database = db.messages.db as StellaDatabase;
  databases.add(database);
  return database;
}

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  boundary.afterLeaseCheck.mockReset().mockResolvedValue(undefined);
  const suffix = crypto.randomUUID();
  accountA = `message-scope-a-${suffix}`;
  accountB = `message-scope-b-${suffix}`;
  localStorage.setItem("stellatalk:db:legacy-claim:v1", "message-scope-test");
  databaseA = await selectAccount(accountA);
  await databaseA.conversations.put({ ...conversation });
  databaseB = await selectAccount(accountB);
  await databaseB.conversations.put({ ...conversation });
  await selectAccount(accountA);
});
afterEach(async () => {
  vi.restoreAllMocks();
  deactivateAccountDatabase();
  for (const database of databases) await database.delete();
  databases.clear();
  localStorage.removeItem("stellatalk:db:legacy-claim:v1");
  vi.unstubAllGlobals();
});

describe("消息保存与媒体清理的账号数据库范围", () => {
  it("事务内异步检查后切换账号，不把 A 消息写入同会话 ID 的 B", async () => {
    boundary.afterLeaseCheck.mockImplementationOnce(() =>
      Dexie.waitFor(selectAccount(accountB)).then(() => undefined),
    );
    await expect(repository.saveMessage(message())).rejects.toMatchObject({
      code: "CANCELLED",
    });
    expect(await databaseA.messages.toArray()).toEqual([]);
    expect(await databaseB.messages.toArray()).toEqual([]);
    expect(await databaseB.conversations.get(conversation.id)).toMatchObject({
      lastMessageAt: 1,
    });
  });

  it("旧消息已进入事务后切换账号，回滚旧事务且不改新账号会话", async () => {
    const put = databaseA.messages.put.bind(databaseA.messages);
    vi.spyOn(databaseA.messages, "put").mockImplementation((item, key) =>
      put(item, key).then(async (result) => {
        await Dexie.waitFor(selectAccount(accountB));
        return result;
      }),
    );
    await expect(repository.saveMessage(message())).rejects.toMatchObject({
      code: "CANCELLED",
    });
    expect(await databaseA.messages.count()).toBe(0);
    expect(await databaseB.messages.count()).toBe(0);
    expect(
      (await databaseA.conversations.get(conversation.id))?.lastMessageAt,
    ).toBe(1);
    expect(
      (await databaseB.conversations.get(conversation.id))?.lastMessageAt,
    ).toBe(1);
  });

  it("批量保存第二条前切换账号，整批回滚且两个账号都无残留", async () => {
    boundary.afterLeaseCheck
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() =>
        Dexie.waitFor(selectAccount(accountB)).then(() => undefined),
      );
    await expect(
      repository.saveMessages([message("first"), message("second")]),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(await databaseA.messages.count()).toBe(0);
    expect(await databaseB.messages.count()).toBe(0);
  });

  it("切换账号后仍可指定原库清理，只删除 A 未被引用的媒体", async () => {
    await databaseA.media.put(media());
    await databaseB.media.put(media());
    await selectAccount(accountB);
    await repository.cleanupMedia(["shared-media-id"], databaseA);
    expect(await databaseA.media.get("shared-media-id")).toBeUndefined();
    expect(await databaseB.media.get("shared-media-id")).toBeDefined();
  });

  it("默认清理在等待期间切库，也始终使用开始时捕获的账号", async () => {
    await databaseA.media.put(media());
    await databaseB.media.put(media());
    const get = databaseA.settings.get.bind(databaseA.settings);
    vi.spyOn(databaseA.settings, "get").mockImplementation((key) =>
      get(key).then(async (result) => {
        if (String(key) === DATA_REPLACEMENT_KEY)
          await Dexie.waitFor(selectAccount(accountB));
        return result;
      }),
    );
    await repository.cleanupMedia(["shared-media-id"]);
    expect(await databaseA.media.get("shared-media-id")).toBeUndefined();
    expect(await databaseB.media.get("shared-media-id")).toBeDefined();
  });

  it("指定原库清理仍保护该库已被消息引用的图片", async () => {
    await databaseA.media.put(media());
    await repository.saveMessage({
      ...message(),
      attachments: [
        {
          id: "shared-media-id",
          kind: "image",
          name: "保留图片",
          mimeType: "image/png",
          size: 4,
        },
      ],
    });
    await selectAccount(accountB);
    await repository.cleanupMedia(["shared-media-id"], databaseA);
    expect(await databaseA.media.get("shared-media-id")).toBeDefined();
  });

  it("原账号库已被删除时，迟到的清理不会重新创建它", async () => {
    await databaseA.media.put(media());
    await databaseB.media.put(media());
    await selectAccount(accountB);
    await databaseA.delete();
    expect(await Dexie.exists(databaseA.name)).toBe(false);
    await repository.cleanupMedia(["shared-media-id"], databaseA);
    expect(await Dexie.exists(databaseA.name)).toBe(false);
    expect(await databaseB.media.get("shared-media-id")).toBeDefined();
  });

  it("原账号库仅关闭时允许重新打开，仍只清理原库", async () => {
    await databaseA.media.put(media());
    await databaseB.media.put(media());
    await selectAccount(accountB);
    databaseA.close();
    await repository.cleanupMedia(["shared-media-id"], databaseA);
    expect(await databaseA.media.get("shared-media-id")).toBeUndefined();
    expect(await databaseB.media.get("shared-media-id")).toBeDefined();
  });
});
