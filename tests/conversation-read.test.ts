import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia, type Pinia } from "pinia";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { useWorkspaceStore } from "../src/stores/workspace";
import { seedTestPersonas } from "./fixtures/personas";

const stamp = 1_700_000_000_000;
let pinia: Pinia;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function incoming(createdAt: number) {
  await repository.saveMessage({
    id: `incoming-${createdAt}`,
    conversationId: "chat",
    senderType: "assistant",
    senderPersonaId: "persona-stella",
    content: "新的通知消息",
    status: "sent",
    createdAt,
  });
  const conversation = (await db.conversations.get("chat"))!;
  await db.conversations.update("chat", {
    unread: true,
    unreadRevision: (conversation.unreadRevision ?? 0) + 1,
  });
}

beforeEach(async () => {
  pinia = createPinia();
  setActivePinia(pinia);
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
  await repository.createConversation({
    id: "chat",
    kind: "private",
    title: "通知会话",
    personaId: "persona-stella",
    lastMessageAt: stamp,
    createdAt: stamp,
    unread: true,
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  disposePinia(pinia);
  await db.delete();
});

describe("会话已读持久化与刷新竞态", () => {
  it("已读写入数据库，离开页面或重新打开数据库后保持已读", async () => {
    const store = useWorkspaceStore();
    await store.refresh();
    await store.markConversationRead("chat", stamp);
    expect(store.conversations[0]?.unread).toBe(false);
    db.close();
    await db.open();
    expect((await db.conversations.get("chat"))?.unread).toBe(false);
    await store.refresh();
    expect(store.conversations[0]?.unread).toBe(false);
  });

  it("旧消息的延迟已读不能清除后来收到的新消息", async () => {
    const store = useWorkspaceStore();
    await incoming(stamp + 1);
    await store.refresh();
    await store.markConversationRead("chat", stamp);
    expect((await db.conversations.get("chat"))?.unread).toBe(true);
    expect(store.conversations[0]?.unread).toBe(true);
    await store.markConversationRead("chat", stamp + 1, 1);
    expect((await db.conversations.get("chat"))?.unread).toBe(false);
  });

  it("已读前开始的刷新在离开页面后完成也不能恢复未读", async () => {
    const store = useWorkspaceStore();
    await store.refresh();
    const waiting = deferred<Record<string, string>>();
    const started = deferred<void>();
    vi.spyOn(repository, "conversationPreviews").mockImplementationOnce(() => {
      started.resolve();
      return waiting.promise;
    });
    const refresh = store.refresh();
    await started.promise;
    await store.markConversationRead("chat", stamp);
    waiting.resolve({});
    await refresh;
    expect(store.conversations[0]?.unread).toBe(false);
    expect((await db.conversations.get("chat"))?.unread).toBe(false);
  });

  it("更新的刷新先完成时，旧快照不能覆盖新消息或新未读状态", async () => {
    const store = useWorkspaceStore();
    await store.refresh();
    await store.markConversationRead("chat", stamp);
    const waiting = deferred<Record<string, string>>();
    const started = deferred<void>();
    vi.spyOn(repository, "conversationPreviews").mockImplementationOnce(() => {
      started.resolve();
      return waiting.promise;
    });
    const olderRefresh = store.refresh();
    await started.promise;
    await incoming(stamp + 1);
    await store.refresh();
    waiting.resolve({});
    await olderRefresh;
    expect(store.conversations[0]).toMatchObject({
      unread: true,
      lastMessageAt: stamp + 1,
    });
  });

  it("已读后的新消息和手动标为未读不会被旧已读记录掩盖", async () => {
    const store = useWorkspaceStore();
    await store.refresh();
    await store.markConversationRead("chat", stamp);
    await repository.markConversationUnread("chat", true);
    await store.refresh();
    expect(store.conversations[0]?.unread).toBe(true);
    expect(store.conversations[0]?.unreadRevision).toBe(1);
    await repository.markConversationUnread("chat", true);
    expect((await db.conversations.get("chat"))?.unreadRevision).toBe(1);
    await store.markConversationRead("chat", stamp, 1);
    expect(store.conversations[0]?.unread).toBe(false);
    await incoming(stamp + 1);
    await store.refresh();
    expect(store.conversations[0]?.unread).toBe(true);
  });

  it("旧已读提交的延迟回调不能掩盖刷新快照中的新版通知", async () => {
    const store = useWorkspaceStore();
    await store.refresh();
    const readCommitted = deferred<void>();
    const finishRead = deferred<void>();
    const markRead = repository.markConversationRead.bind(repository);
    vi.spyOn(repository, "markConversationRead").mockImplementationOnce(
      async (...args) => {
        const accepted = await markRead(...args);
        readCommitted.resolve();
        await finishRead.promise;
        return accepted;
      },
    );
    const read = store.markConversationRead("chat", stamp);
    await readCommitted.promise;
    await incoming(stamp);
    const waiting = deferred<Record<string, string>>();
    const refreshStarted = deferred<void>();
    vi.spyOn(repository, "conversationPreviews").mockImplementationOnce(() => {
      refreshStarted.resolve();
      return waiting.promise;
    });
    const refresh = store.refresh();
    await refreshStarted.promise;
    finishRead.resolve();
    await read;
    waiting.resolve({});
    await refresh;
    expect(store.conversations[0]).toMatchObject({
      unread: true,
      unreadRevision: 1,
    });
    expect((await db.conversations.get("chat"))?.unread).toBe(true);
  });

  it.each([stamp, stamp - 1])(
    "同毫秒或旧时间戳的通知（%s）也不会被先前的已读覆盖",
    async (createdAt) => {
      await incoming(createdAt);
      await db.conversations.update("chat", { unreadRevision: 1 });
      expect(await repository.markConversationRead("chat", stamp, 0)).toBe(
        false,
      );
      expect((await db.conversations.get("chat"))?.unread).toBe(true);
      expect(await repository.markConversationRead("chat", stamp, 1)).toBe(
        true,
      );
      expect((await db.conversations.get("chat"))?.unread).toBe(false);
    },
  );

  it("备份恢复保留未读版本，重复会话合并保留未读及最大版本", async () => {
    await db.conversations.bulkAdd([
      {
        id: "duplicate",
        kind: "private",
        title: "重复会话",
        personaId: "persona-stella",
        lastMessageAt: stamp + 1,
        createdAt: stamp + 1,
        unread: true,
        unreadRevision: 3,
      },
    ]);
    await db.conversations.update("chat", { unread: false, unreadRevision: 1 });
    await repository.initialize();
    expect(await db.conversations.get("chat")).toMatchObject({
      unread: true,
      unreadRevision: 3,
    });
    const backup = await repository.exportData();
    await repository.importData(backup);
    expect(await db.conversations.get("chat")).toMatchObject({
      unread: true,
      unreadRevision: 3,
    });
  });

  it("拒绝无效的已读时间和不存在的会话", async () => {
    for (const value of [NaN, Infinity, -1, 1.5]) {
      await expect(
        repository.markConversationRead("chat", value),
      ).rejects.toThrow("时间无效");
      await expect(
        repository.markConversationRead("chat", stamp, value),
      ).rejects.toThrow("版本无效");
    }
    await expect(
      repository.markConversationRead("missing", stamp),
    ).rejects.toThrow("不存在");
  });
});
