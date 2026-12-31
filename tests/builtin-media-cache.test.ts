import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import {
  cachedBuiltinMedia,
  invalidateBuiltinImages,
} from "../src/core/media/local-cache";

const auth = vi.hoisted(() => ({
  user: { id: "media-cache-a" },
  accessToken: "token-a",
}));
vi.mock("../src/core/auth/session", () => ({ authState: auth }));
function validate(value: unknown) {
  if (typeof value !== "string" || !value) throw new Error("invalid cache");
  return value;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(async () => {
  auth.user = { id: "media-cache-a" };
  auth.accessToken = "token-a";
  await activateAccountDatabase("media-cache-a");
  await db.delete();
  await db.open();
});
afterEach(async () => {
  for (const account of ["media-cache-a", "media-cache-b"]) {
    await activateAccountDatabase(account);
    await db.delete();
  }
  deactivateAccountDatabase();
});

describe("账号本机素材缓存", () => {
  it("并发请求只下载一次，关闭其中一个消费者不会中断另一处读取", async () => {
    const value = deferred<string>();
    const load = vi.fn(() => value.promise);
    const first = new AbortController();
    const canceled = cachedBuiltinMedia(
      "image:test:one",
      "image",
      validate,
      load,
      { signal: first.signal },
    ).catch((cause: Error) => cause.name);
    const retained = cachedBuiltinMedia(
      "image:test:one",
      "image",
      validate,
      load,
    );
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    first.abort();
    expect(await canceled).toBe("AbortError");
    value.resolve("cached-image");
    expect(await retained).toBe("cached-image");
    const offline = vi.fn(async () => {
      throw new Error("offline");
    });
    db.close();
    await db.open();
    expect(
      await cachedBuiltinMedia("image:test:one", "image", validate, offline),
    ).toBe("cached-image");
    expect(offline).not.toHaveBeenCalled();
  });
  it("所有读取方取消会中断下载，并且不写缓存", async () => {
    const value = deferred<string>();
    const load = vi.fn((_signal: AbortSignal) => value.promise);
    const request = new AbortController();
    const result = cachedBuiltinMedia(
      "image:test:cancel",
      "image",
      validate,
      load,
      { signal: request.signal },
    ).catch((cause: Error) => cause.name);
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    request.abort();
    value.resolve("late-image");
    expect(await result).toBe("AbortError");
    expect(load.mock.calls[0]![0]).toMatchObject({ aborted: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await db.builtin_media_cache.count()).toBe(0);
  });
  it("同账号重新登录也拒绝旧令牌的迟到下载，新会话可以重新读取", async () => {
    const value = deferred<string>();
    const load = vi.fn(() => value.promise);
    const result = cachedBuiltinMedia(
      "image:test:token",
      "image",
      validate,
      load,
    ).catch((cause: Error) => cause.name);
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    auth.accessToken = "token-renewed";
    value.resolve("old-session-image");
    expect(await result).toBe("AbortError");
    expect(
      await db.builtin_media_cache.get("image:test:token"),
    ).toBeUndefined();
    expect(
      await cachedBuiltinMedia(
        "image:test:token",
        "image",
        validate,
        async () => "current-session-image",
      ),
    ).toBe("current-session-image");
  });
  it("切换账号后旧下载被拒绝且不会写入任何账号，已有账号缓存各自保留", async () => {
    await cachedBuiltinMedia(
      "catalog:test",
      "catalog",
      validate,
      async () => "account-a",
    );
    const value = deferred<string>(),
      load = vi.fn(() => value.promise);
    const result = cachedBuiltinMedia(
      "image:test:late",
      "image",
      validate,
      load,
    ).catch((cause: Error) => cause.name);
    await vi.waitFor(() => expect(load).toHaveBeenCalledOnce());
    auth.user = { id: "media-cache-b" };
    auth.accessToken = "token-b";
    await activateAccountDatabase("media-cache-b");
    value.resolve("old-image");
    expect(await result).toBe("AbortError");
    expect(await db.builtin_media_cache.count()).toBe(0);
    expect(
      await cachedBuiltinMedia(
        "catalog:test",
        "catalog",
        validate,
        async () => "account-b",
      ),
    ).toBe("account-b");
    auth.user = { id: "media-cache-a" };
    auth.accessToken = "token-a";
    await activateAccountDatabase("media-cache-a");
    expect(
      await cachedBuiltinMedia(
        "catalog:test",
        "catalog",
        validate,
        async () => "wrong",
      ),
    ).toBe("account-a");
    expect(await db.builtin_media_cache.get("image:test:late")).toBeUndefined();
  });
  it("显式刷新替换目录，失效对应图片而不清除其他来源；坏缓存可恢复", async () => {
    await cachedBuiltinMedia(
      "catalog:test",
      "catalog",
      validate,
      async () => "original",
    );
    expect(
      await cachedBuiltinMedia(
        "catalog:test",
        "catalog",
        validate,
        async () => "latest",
        { force: true },
      ),
    ).toBe("latest");
    await cachedBuiltinMedia(
      "image:test:one",
      "image",
      validate,
      async () => "old-image",
    );
    await cachedBuiltinMedia(
      "image:other:one",
      "image",
      validate,
      async () => "other-source",
    );
    await invalidateBuiltinImages("image:test:");
    expect(await db.builtin_media_cache.get("image:test:one")).toBeUndefined();
    expect(await db.builtin_media_cache.get("image:other:one")).toBeDefined();
    await db.builtin_media_cache.put({
      key: "catalog:broken",
      kind: "catalog",
      value: {},
      updatedAt: 0,
    });
    expect(
      await cachedBuiltinMedia(
        "catalog:broken",
        "catalog",
        validate,
        async () => "repaired",
      ),
    ).toBe("repaired");
  });
  it("本机缓存达到上限会回收旧记录，不影响聊天和用户素材", async () => {
    await db.builtin_media_cache.bulkPut(
      Array.from({ length: 256 }, (_, index) => ({
        key: `image:test:${index}`,
        kind: "image" as const,
        value: "image",
        updatedAt: index,
      })),
    );
    await cachedBuiltinMedia(
      "image:test:new",
      "image",
      validate,
      async () => "new",
    );
    expect(await db.builtin_media_cache.count()).toBe(256);
    expect(await db.builtin_media_cache.get("image:test:0")).toBeUndefined();
    expect(await db.builtin_media_cache.get("image:test:new")).toBeDefined();
  });
});
