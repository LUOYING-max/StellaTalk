import { webcrypto } from "node:crypto";
import { flushPromises } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountUser } from "../src/core/auth/session";

const user: AccountUser = {
  id: "startup-account-a",
  username: "startup-a",
  displayName: "本机账号A",
  email: "a@example.test",
  emailVerified: true,
  avatar: "头像不写入身份缓存",
  bio: "私密简介不写入身份缓存",
  locale: "zh-CN",
  timeZone: "Asia/Shanghai",
  createdAt: "2026-01-01",
  updatedAt: "2026-01-01",
};
const TOKEN_KEY = "stellatalk:auth:session:v1";
const CACHE_KEY = "stellatalk:auth:verified:v1";
const token = "startup-a-local-test-token";
const fetchMock = vi.fn<typeof fetch>();
vi.mock("../src/core/platform/secure-credentials", () => ({
  nativeCredentials: {},
}));
function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "content-type": "application/json" },
  });
}
function deferred() {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function cached() {
  sessionStorage.setItem(TOKEN_KEY, token);
  const { storeVerifiedSession } =
    await import("../src/core/auth/verified-session");
  await storeVerifiedSession(token, user, Date.now() + 60 * 60_000);
}
beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  fetchMock.mockReset();
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("本机会话快速恢复", () => {
  it("同 token 的未过期已验证身份先返回，慢 /me 在后台复核", async () => {
    await cached();
    const pending = deferred();
    fetchMock.mockReturnValueOnce(pending.promise);
    const { authState, initializeAuth } =
      await import("../src/core/auth/session");
    await expect(initializeAuth()).resolves.toBe("authenticated");
    expect(authState.user?.id).toBe(user.id);
    expect(authState.locallyRestored).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    pending.resolve(response(user));
    await vi.waitFor(() => expect(authState.locallyRestored).toBe(false));
  });

  it("身份缓存没有额外明文 token、图片或简介", async () => {
    await cached();
    const cache = sessionStorage.getItem(CACHE_KEY)!;
    expect(cache).not.toContain(token);
    expect(cache).not.toContain(user.avatar);
    expect(cache).not.toContain(user.bio);
    expect(JSON.parse(cache).tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });

  it.each(["expired", "other-token", "other-endpoint", "future"])(
    "%s 缓存必须等待服务端验证，不提前展示账号",
    async (variant) => {
      await cached();
      const cache = JSON.parse(sessionStorage.getItem(CACHE_KEY)!);
      if (variant === "expired") cache.expiresAt = Date.now() - 1;
      if (variant === "other-token")
        sessionStorage.setItem(TOKEN_KEY, "different-token");
      if (variant === "other-endpoint")
        cache.endpoint = "https://another.example.test/api/v1";
      if (variant === "future") cache.verifiedAt = Date.now() + 60_000;
      sessionStorage.setItem(CACHE_KEY, JSON.stringify(cache));
      const pending = deferred();
      fetchMock.mockReturnValueOnce(pending.promise);
      const { authState, initializeAuth } =
        await import("../src/core/auth/session");
      const initialization = initializeAuth();
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(authState.status).toBe("checking");
      expect(authState.user).toBeNull();
      pending.resolve(response(user));
      await expect(initialization).resolves.toBe("authenticated");
    },
  );

  it("离线保留有效的本机身份", async () => {
    await cached();
    fetchMock.mockRejectedValue(new TypeError("offline"));
    const { authState, initializeAuth } =
      await import("../src/core/auth/session");
    await expect(initializeAuth()).resolves.toBe("authenticated");
    await vi.waitFor(() =>
      expect(authState.bootstrapError).toContain("无法连接"),
    );
    expect(authState.user?.id).toBe(user.id);
    expect(sessionStorage.getItem(TOKEN_KEY)).toBe(token);
  });

  it("身份新鲜度过期需等待验证，成功后保留原 token 的真实到期时间", async () => {
    await cached();
    const original = JSON.parse(sessionStorage.getItem(CACHE_KEY)!);
    original.verifiedAt = Date.now() - 25 * 60 * 60_000;
    original.expiresAt = Date.now() - 60 * 60_000;
    original.credentialExpiresAt = Date.now() + 3 * 24 * 60 * 60_000;
    sessionStorage.setItem(CACHE_KEY, JSON.stringify(original));
    const pending = deferred();
    fetchMock.mockReturnValueOnce(pending.promise);
    const { authState, initializeAuth } =
      await import("../src/core/auth/session");
    const initialization = initializeAuth();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(authState.status).toBe("checking");
    pending.resolve(response(user));
    await initialization;
    const renewed = JSON.parse(sessionStorage.getItem(CACHE_KEY)!);
    expect(renewed.credentialExpiresAt).toBe(original.credentialExpiresAt);
    expect(renewed.expiresAt - renewed.verifiedAt).toBe(24 * 60 * 60_000);
  });

  it.each([401, 403])(
    "后台复核 %i 立即撤销缓存身份与 token",
    async (status) => {
      await cached();
      const pending = deferred();
      fetchMock.mockReturnValueOnce(pending.promise);
      const { authState, initializeAuth } =
        await import("../src/core/auth/session");
      await initializeAuth();
      pending.resolve(response(null, status));
      await vi.waitFor(() => expect(authState.status).toBe("anonymous"));
      expect(authState.user).toBeNull();
      expect(authState.accessToken).toBeNull();
      expect(sessionStorage.getItem(TOKEN_KEY)).toBeNull();
      expect(sessionStorage.getItem(CACHE_KEY)).toBeNull();
    },
  );

  it("后台复核发现 token 对应不同账号时锁定，不能切入另一账号", async () => {
    await cached();
    const pending = deferred();
    fetchMock.mockReturnValueOnce(pending.promise);
    const { authState, initializeAuth } =
      await import("../src/core/auth/session");
    await initializeAuth();
    pending.resolve(response({ ...user, id: "unexpected-account-b" }));
    await vi.waitFor(() => expect(authState.status).toBe("anonymous"));
    expect(authState.user).toBeNull();
  });

  it("退出后的慢旧 /me 响应不能恢复原会话", async () => {
    await cached();
    const pending = deferred();
    fetchMock
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const { authState, initializeAuth, logoutAccount } =
      await import("../src/core/auth/session");
    await initializeAuth();
    await logoutAccount();
    pending.resolve(response(user));
    await flushPromises();
    expect(authState.status).toBe("anonymous");
    expect(authState.user).toBeNull();
    expect(sessionStorage.getItem(CACHE_KEY)).toBeNull();
  });

  it.each([200, 401])(
    "切到新账号后旧 /me 的 %i 响应不会覆盖或退出新会话",
    async (status) => {
      await cached();
      const pending = deferred();
      const other = { ...user, id: "startup-account-b", displayName: "账号B" };
      fetchMock.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(
        response({
          accessToken: "token-b",
          user: other,
          expiresAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        }),
      );
      const { authState, initializeAuth, loginAccount } =
        await import("../src/core/auth/session");
      await initializeAuth();
      await loginAccount("startup-b", "local-test-password");
      pending.resolve(response(user, status));
      await flushPromises();
      expect(authState.status).toBe("authenticated");
      expect(authState.user?.id).toBe(other.id);
      expect(authState.accessToken).toBe("token-b");
      expect(JSON.parse(sessionStorage.getItem(CACHE_KEY)!).user.id).toBe(
        other.id,
      );
    },
  );

  it("没有可用缓存时连接失败可重试原会话", async () => {
    sessionStorage.setItem(TOKEN_KEY, token);
    fetchMock
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(response(user));
    const { authState, initializeAuth } =
      await import("../src/core/auth/session");
    await expect(initializeAuth()).resolves.toBe("unavailable");
    expect(authState.user).toBeNull();
    await expect(initializeAuth(true)).resolves.toBe("authenticated");
    expect(authState.user?.id).toBe(user.id);
  });
});
