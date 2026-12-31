import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const secure = vi.hoisted(() => ({
  set: vi.fn(async () => {}),
  get: vi.fn(async () => ({ value: undefined as string | undefined })),
  remove: vi.fn(async () => {}),
  clear: vi.fn(async () => {}),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => secure,
}));

import {
  clearStoredAccessToken,
  readStoredAccessToken,
  storeAccessToken,
} from "../src/core/auth/token-store";
import {
  clearVerifiedSession,
  readVerifiedSession,
  storeVerifiedSession,
} from "../src/core/auth/verified-session";
import type { AccountUser } from "../src/core/auth/session";

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  secure.get.mockResolvedValue({ value: undefined });
});
afterEach(() => vi.unstubAllGlobals());

describe("native account token storage", () => {
  it("reads and writes through the Keystore-backed plugin", async () => {
    secure.get.mockResolvedValue({ value: "native-token" });

    await expect(readStoredAccessToken()).resolves.toBe("native-token");
    await storeAccessToken("new-token");

    expect(secure.set).toHaveBeenCalledWith({
      ref: "account:session:token:v1",
      value: "new-token",
    });
    expect(secure.get).toHaveBeenCalledWith({
      ref: "account:session:token:v1",
    });
  });

  it("treats a missing or unreadable native record as logged out", async () => {
    await expect(readStoredAccessToken()).resolves.toBeNull();
    secure.get.mockRejectedValue(new Error("device key unavailable"));
    await expect(readStoredAccessToken()).resolves.toBeNull();
  });

  it("removes the native token on logout", async () => {
    await clearStoredAccessToken();
    expect(secure.remove).toHaveBeenCalledWith({
      ref: "account:session:token:v1",
    });
  });

  it("stores only token-bound identity through the native encrypted plugin", async () => {
    const user: AccountUser = {
      id: "native-account",
      username: "native-user",
      displayName: "本机账号",
      email: "native@example.test",
      emailVerified: true,
      avatar: "不缓存头像",
      bio: "不缓存简介",
      locale: "zh-CN",
      timeZone: "Asia/Shanghai",
      createdAt: "2026-01-01",
      updatedAt: "2026-01-01",
    };
    const token = "native-synthetic-test-token";
    await storeVerifiedSession(token, user, Date.now() + 60_000);
    const saved = (
      secure.set.mock.calls as unknown as [{ ref: string; value: string }][]
    )[0]![0];
    expect(saved.ref).toBe("account:session:verified:v1");
    expect(saved.value).not.toContain(token);
    expect(saved.value).not.toContain(user.avatar);
    secure.get.mockResolvedValue({ value: saved.value });
    await expect(readVerifiedSession(token)).resolves.toMatchObject({
      user: { id: user.id },
    });
    await expect(readVerifiedSession("another-token")).resolves.toBeUndefined();
    await clearVerifiedSession();
    expect(secure.remove).toHaveBeenCalledWith({
      ref: "account:session:verified:v1",
    });
  });
});
