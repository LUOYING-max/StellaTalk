import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  authState,
  authenticatedAccountRequest,
  loginAccount,
  logoutAccount,
  requestPasswordReset,
  resetAccountPassword,
} from "../src/core/auth/session";

const account = {
  id: "account-1",
  username: "stella",
  email: "stella@example.com",
  emailVerified: true,
  displayName: "Stella",
  avatar: null,
  bio: "",
  locale: "zh-CN",
  timeZone: "Asia/Shanghai",
  createdAt: "2026-10-31T00:00:00Z",
  updatedAt: "2026-10-31T00:00:00Z",
};

const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function loginResponse() {
  return new Response(
    JSON.stringify({
      data: {
        accessToken: "access-token",
        tokenType: "Bearer",
        expiresAt: "2026-10-31T01:00:00Z",
        user: account,
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

function errorResponse(status: number, code: string, message: string) {
  return new Response(JSON.stringify({ error: { code, safeMessage: message } }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("account session", () => {
  it("accepts the empty 204 response from logout", async () => {
    fetchMock
      .mockResolvedValueOnce(loginResponse())
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await loginAccount("stella", "strong-password");
    expect(sessionStorage.getItem("stellatalk:auth:session:v1")).toBe(
      "access-token",
    );
    await expect(logoutAccount()).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(authState.status).toBe("anonymous");
    expect(sessionStorage.getItem("stellatalk:auth:session:v1")).toBeNull();
  });

  it("clears a rejected session so the UI can return to login", async () => {
    fetchMock
      .mockResolvedValueOnce(loginResponse())
      .mockResolvedValueOnce(
        errorResponse(401, "SESSION_EXPIRED", "请登录后继续。"),
      );

    await loginAccount("stella", "strong-password");
    await expect(authenticatedAccountRequest("/me")).rejects.toMatchObject({
      code: "SESSION_EXPIRED",
    });

    expect(authState.status).toBe("anonymous");
    expect(authState.user).toBeNull();
    expect(authState.accessToken).toBeNull();
    expect(authState.bootstrapError).toContain("登录状态已过期");
    expect(sessionStorage.getItem("stellatalk:auth:session:v1")).toBeNull();
  });

  it("treats an already revoked logout token as a completed logout", async () => {
    fetchMock
      .mockResolvedValueOnce(loginResponse())
      .mockResolvedValueOnce(
        errorResponse(401, "SESSION_EXPIRED", "请登录后继续。"),
      );

    await loginAccount("stella", "strong-password");
    await expect(logoutAccount()).resolves.toBeUndefined();
    expect(authState.status).toBe("anonymous");
  });

  it("calls the password reset endpoints with the expected payloads", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { message: "如果账号信息可用" } }), {
          status: 202,
          headers: { "Content-Type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ data: { reset: true } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );

    await requestPasswordReset("person@example.com");
    await resetAccountPassword("person@example.com", "123456", "new-password-123");

    const [forgotUrl, forgotOptions] = fetchMock.mock.calls[0]!;
    expect(String(forgotUrl)).toMatch(/\/auth\/forgot-password$/);
    expect(JSON.parse(String(forgotOptions?.body))).toEqual({
      email: "person@example.com",
    });
    const [resetUrl, resetOptions] = fetchMock.mock.calls[1]!;
    expect(String(resetUrl)).toMatch(/\/auth\/reset-password$/);
    expect(JSON.parse(String(resetOptions?.body))).toEqual({
      email: "person@example.com",
      code: "123456",
      newPassword: "new-password-123",
    });
  });
});
