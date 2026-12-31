import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  deactivateAccountDatabase,
  db,
  type StellaDatabase,
} from "../src/data/db";
import { authState } from "../src/core/auth/session";
import {
  clearMomentFeedCache,
  readMomentFeedCache,
  restoreMomentFeedCache,
  saveMomentFeedCache,
  type FeedSnapshot,
  type MomentFeedRecord,
} from "../src/core/moments/feed-cache";
import type { MomentPost } from "../src/core/moments/types";

vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  return {
    authState: reactive({ status: "anonymous", user: null, accessToken: null }),
  };
});

const databases = new Set<StellaDatabase>();
let accountA: string;
let accountB: string;
function post(id = "post-a"): MomentPost {
  return {
    id,
    personaId: "persona-a",
    senderName: "汐汐",
    avatar: "汐",
    content: "已经读过的动态",
    media: [],
    createdAt: 100,
    liked: false,
    likeCount: 0,
    comments: [
      {
        id: "comment-a",
        author: "user",
        content: "本地保留的评论",
        createdAt: 101,
      },
    ],
    commentCount: 1,
    readAt: null,
    mediaStatus: "none",
    mediaError: "",
    revision: 3,
  };
}
function snapshot(id = "post-a"): FeedSnapshot {
  return {
    posts: [post(id)],
    nextCursor: "older-page-cursor",
    newAvailable: false,
    refreshedAt: 12345,
    syncAfter: "latest-confirmed-cursor",
    syncCursor: "pending-update-page",
    syncHead: "pending-latest-head",
  };
}
async function authenticate(accountId: string, token = `token-${accountId}`) {
  await activateAccountDatabase(accountId);
  databases.add(db.settings.db as StellaDatabase);
  Object.assign(authState, {
    status: "authenticated",
    user: { id: accountId },
    accessToken: token,
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { resolve, promise };
}

beforeEach(async () => {
  const suffix = crypto.randomUUID();
  accountA = `feed-cache-a-${suffix}`;
  accountB = `feed-cache-b-${suffix}`;
  // These tests own fresh account databases and must not import legacy data.
  localStorage.setItem("stellatalk:db:legacy-claim:v1", "feed-cache-test");
  clearMomentFeedCache();
  await authenticate(accountA);
});
afterEach(async () => {
  vi.restoreAllMocks();
  clearMomentFeedCache();
  Object.assign(authState, {
    status: "anonymous",
    user: null,
    accessToken: null,
  });
  deactivateAccountDatabase();
  for (const database of databases) await database.delete();
  databases.clear();
  localStorage.removeItem("stellatalk:db:legacy-claim:v1");
});

describe("动态账号本地持久缓存", () => {
  it("清理内存模拟应用重启后恢复动态、评论、分页和同步进度", async () => {
    const saved = snapshot();
    await saveMomentFeedCache(undefined, saved);
    expect(await db.moment_feeds.count()).toBe(1);
    clearMomentFeedCache();
    const database = db.settings.db as StellaDatabase;
    database.close();
    await database.open();
    expect(readMomentFeedCache()).toBeUndefined();
    const restored = await restoreMomentFeedCache();
    expect(restored).toMatchObject(saved);
    expect(readMomentFeedCache()).toMatchObject(saved);
    expect(restored?.posts).not.toBe(saved.posts);
    expect(restored?.posts[0]?.comments[0]?.content).toBe("本地保留的评论");
  });

  it("账号隔离且切回原账号仍可恢复已读动态", async () => {
    await saveMomentFeedCache(undefined, snapshot("account-a-post"));
    await authenticate(accountB);
    expect(readMomentFeedCache()).toBeUndefined();
    expect(await restoreMomentFeedCache()).toBeUndefined();
    await saveMomentFeedCache(undefined, snapshot("account-b-post"));
    clearMomentFeedCache();
    expect((await restoreMomentFeedCache())?.posts[0]?.id).toBe(
      "account-b-post",
    );
    await authenticate(accountA);
    expect(readMomentFeedCache()).toBeUndefined();
    expect((await restoreMomentFeedCache())?.posts[0]?.id).toBe(
      "account-a-post",
    );
  });

  it("同账号更新登录令牌后仍从本地恢复", async () => {
    await saveMomentFeedCache("persona-a", snapshot());
    Object.assign(authState, { accessToken: "renewed-token" });
    expect(readMomentFeedCache("persona-a")).toBeUndefined();
    expect(await restoreMomentFeedCache("persona-a")).toMatchObject(snapshot());
  });

  it("读取过程中切换账号，不返回或缓存旧账号的结果", async () => {
    await saveMomentFeedCache(undefined, snapshot("account-a-post"));
    const table = db.moment_feeds;
    const record = await table.get("");
    clearMomentFeedCache();
    const request = deferred<MomentFeedRecord | undefined>();
    vi.spyOn(table, "get").mockReturnValueOnce(
      request.promise as ReturnType<typeof table.get>,
    );
    const reading = restoreMomentFeedCache();
    await authenticate(accountB);
    request.resolve(record);
    expect(await reading).toBeUndefined();
    expect(readMomentFeedCache()).toBeUndefined();
    expect(await restoreMomentFeedCache()).toBeUndefined();
  });

  it("磁盘读取期间收到本地新状态时，恢复不会覆盖更新", async () => {
    await saveMomentFeedCache(undefined, snapshot("old"));
    const table = db.moment_feeds;
    const record = await table.get("");
    clearMomentFeedCache();
    const request = deferred<MomentFeedRecord | undefined>();
    vi.spyOn(table, "get").mockReturnValueOnce(
      request.promise as ReturnType<typeof table.get>,
    );
    const reading = restoreMomentFeedCache();
    await saveMomentFeedCache(undefined, snapshot("new"));
    request.resolve(record);
    expect((await reading)?.posts[0]?.id).toBe("new");
    expect(readMomentFeedCache()?.posts[0]?.id).toBe("new");
  });

  it.each(["更新", "删除"])(
    "磁盘旧读取晚于成功%s事件完成时，不回滚事件状态",
    async (action) => {
      await saveMomentFeedCache(undefined, snapshot());
      const table = db.moment_feeds;
      const oldRecord = await table.get("");
      clearMomentFeedCache();
      const pending = deferred<MomentFeedRecord | undefined>();
      vi.spyOn(table, "get").mockReturnValueOnce(
        pending.promise as ReturnType<typeof table.get>,
      );
      const reading = restoreMomentFeedCache();
      const updated = {
        ...post(),
        revision: 4,
        content: "读取期间保存的新动态",
      };
      window.dispatchEvent(
        new CustomEvent("stellatalk:moments-changed", {
          detail:
            action === "更新" ? { post: updated } : { deletedId: "post-a" },
        }),
      );
      await vi.waitFor(async () => {
        const saved = await table.get("");
        if (action === "更新") expect(saved?.posts[0]?.revision).toBe(4);
        else expect(saved?.posts).toHaveLength(0);
      });
      pending.resolve(oldRecord);
      const restored = await reading;
      if (action === "更新") {
        expect(restored?.posts[0]?.content).toBe(updated.content);
        expect(readMomentFeedCache()?.posts[0]?.revision).toBe(4);
      } else {
        expect(restored?.posts).toHaveLength(0);
        expect(readMomentFeedCache()?.posts).toHaveLength(0);
      }
    },
  );

  it("读取期间的事件日志切号隔离，旧账号读取结束不影响新账号日志", async () => {
    await saveMomentFeedCache(undefined, snapshot());
    const tableA = db.moment_feeds;
    const oldA = await tableA.get("");
    clearMomentFeedCache();
    const pendingA = deferred<MomentFeedRecord | undefined>();
    vi.spyOn(tableA, "get").mockReturnValueOnce(
      pendingA.promise as ReturnType<typeof tableA.get>,
    );
    const readingA = restoreMomentFeedCache();
    window.dispatchEvent(
      new CustomEvent("stellatalk:moments-changed", {
        detail: {
          post: { ...post(), revision: 4, content: "只属于账号A的更新" },
        },
      }),
    );
    await authenticate(accountB);
    const savedB = snapshot();
    savedB.posts[0]!.content = "账号B的原始动态";
    await saveMomentFeedCache(undefined, savedB);
    const tableB = db.moment_feeds;
    const oldB = await tableB.get("");
    clearMomentFeedCache();
    const pendingB = deferred<MomentFeedRecord | undefined>();
    vi.spyOn(tableB, "get").mockReturnValueOnce(
      pendingB.promise as ReturnType<typeof tableB.get>,
    );
    const readingB = restoreMomentFeedCache();
    const updatedB = { ...post(), revision: 5, content: "只属于账号B的更新" };
    window.dispatchEvent(
      new CustomEvent("stellatalk:moments-changed", {
        detail: { post: updatedB },
      }),
    );
    await vi.waitFor(async () => {
      expect((await tableB.get(""))?.posts[0]?.content).toBe(updatedB.content);
    });
    pendingA.resolve(oldA);
    expect(await readingA).toBeUndefined();
    pendingB.resolve(oldB);
    expect((await readingB)?.posts[0]?.content).toBe(updatedB.content);
    expect(readMomentFeedCache()?.posts[0]?.content).toBe(updatedB.content);
  });

  it("成功删除后的迟到评论或喜欢事件不能复活已删动态", async () => {
    await saveMomentFeedCache(undefined, snapshot());
    window.dispatchEvent(
      new CustomEvent("stellatalk:moments-changed", {
        detail: { deletedId: "post-a" },
      }),
    );
    window.dispatchEvent(
      new CustomEvent("stellatalk:moments-changed", {
        detail: {
          post: { ...post(), revision: 4, content: "删除前发出的迟到回复" },
        },
      }),
    );
    expect(readMomentFeedCache()?.posts).toHaveLength(0);
    await vi.waitFor(async () => {
      expect((await db.moment_feeds.get(""))?.posts).toHaveLength(0);
    });
    clearMomentFeedCache();
    expect((await restoreMomentFeedCache())?.posts).toHaveLength(0);
  });

  it.each([
    ["schema", { schema: 2 }],
    ["账号", { accountId: "unrelated-account" }],
    ["列表", { posts: null }],
    ["动态", { posts: [{ id: 3 }] }],
    ["分页", { nextCursor: 42 }],
    ["时间", { refreshedAt: "yesterday" }],
  ])("损坏的%s缓存安全忽略", async (_label, patch) => {
    const record = {
      ...snapshot(),
      key: "",
      schema: 1,
      accountId: accountA,
      ...patch,
    } as unknown as MomentFeedRecord;
    await db.moment_feeds.put(record);
    clearMomentFeedCache();
    expect(await restoreMomentFeedCache()).toBeUndefined();
    expect(readMomentFeedCache()).toBeUndefined();
  });

  it("存储写入或读取失败仍保留当前列表且不抛异常", async () => {
    vi.spyOn(db.moment_feeds, "put").mockRejectedValueOnce(new Error("quota"));
    await expect(
      saveMomentFeedCache(undefined, snapshot()),
    ).resolves.toBeUndefined();
    expect(readMomentFeedCache()).toMatchObject(snapshot());
    clearMomentFeedCache();
    vi.spyOn(db.moment_feeds, "get").mockRejectedValueOnce(
      new Error("unavailable"),
    );
    await expect(restoreMomentFeedCache()).resolves.toBeUndefined();
  });

  it("超过六位伙伴后，内存淘汰的旧动态仍可从磁盘恢复", async () => {
    for (let index = 0; index < 8; index++)
      await saveMomentFeedCache(`persona-${index}`, snapshot(`post-${index}`));
    expect(readMomentFeedCache("persona-0")).toBeUndefined();
    expect(await db.moment_feeds.count()).toBe(8);
    expect((await restoreMomentFeedCache("persona-0"))?.posts[0]?.id).toBe(
      "post-0",
    );
  });

  it("用户清除数据库缓存后，重启不会恢复已清除动态", async () => {
    await saveMomentFeedCache(undefined, snapshot());
    await db.moment_feeds.clear();
    clearMomentFeedCache();
    expect(await restoreMomentFeedCache()).toBeUndefined();
  });
});
