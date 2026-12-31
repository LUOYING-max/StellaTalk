import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn<typeof fetch>();
const workspaceKey = "stellatalk:auth:session:v1";
const adminKey = "stellatalk:admin:session:v1";
const administrator = {
  id: "delegated-account",
  username: "delegated",
  displayName: "受邀管理员",
  role: "admin",
};

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function unlock(role: unknown = "admin") {
  return response({
    grantToken: "bound-admin-grant",
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    administrator: { ...administrator, role },
  });
}

beforeEach(() => {
  vi.resetModules();
  sessionStorage.clear();
  sessionStorage.setItem(workspaceKey, "existing-chat-session");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  sessionStorage.clear();
});

describe("管理员角色与独立授权", () => {
  it.each(["admin", "super_admin"])(
    "接受服务端授权的 %s 身份，独立密钥不写入存储",
    async (role) => {
      const session = await import("../src/admin/session");
      fetchMock.mockResolvedValueOnce(unlock(role));
      await session.unlockExistingAdminSession(
        "existing-chat-session",
        "independent-secret-key",
      );

      expect(session.adminSession.status).toBe("authenticated");
      expect(session.adminSession.identity?.role).toBe(role);
      const saved = sessionStorage.getItem(adminKey);
      expect(saved).toContain("bound-admin-grant");
      expect(saved).not.toContain("independent-secret-key");
      expect(sessionStorage.getItem(workspaceKey)).toBe(
        "existing-chat-session",
      );
    },
  );

  it.each(["user", "owner", "", null])(
    "拒绝非管理员身份 %s，不保存后台会话",
    async (role) => {
      const session = await import("../src/admin/session");
      fetchMock.mockResolvedValueOnce(unlock(role));
      await expect(
        session.unlockExistingAdminSession("existing-chat-session", "key"),
      ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      expect(session.adminSession.identity).toBeNull();
      expect(sessionStorage.getItem(adminKey)).toBeNull();
      expect(sessionStorage.getItem(workspaceKey)).toBe(
        "existing-chat-session",
      );
    },
  );

  it("恢复普通管理员会话，借用的软件登录退出后台后继续有效", async () => {
    const record = {
      accessToken: "existing-chat-session",
      grantToken: "bound-admin-grant",
      expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
      ownsAuthSession: false,
      returnPath: "/settings/data?from=admin",
    };
    sessionStorage.setItem(adminKey, JSON.stringify(record));
    const session = await import("../src/admin/session");
    fetchMock
      .mockResolvedValueOnce(response(administrator))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await session.initializeAdmin();
    expect(session.adminSession.identity?.role).toBe("admin");
    await expect(session.logoutAdmin()).resolves.toBe(
      "/settings/data?from=admin",
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1]?.[0])).toMatch(/\/admin\/lock$/);
    expect(sessionStorage.getItem(workspaceKey)).toBe("existing-chat-session");
    expect(sessionStorage.getItem(adminKey)).toBeNull();
  });

  it("授予与撤销接口复用授权头，一次性新密钥不写入后台存储", async () => {
    const session = await import("../src/admin/session");
    const { adminApi } = await import("../src/admin/api");
    fetchMock
      .mockResolvedValueOnce(unlock("super_admin"))
      .mockResolvedValueOnce(
        response({ accessKey: "one-time-delegated-key", administrator }, 201),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await session.unlockExistingAdminSession("existing-chat-session", "key");
    const result = await adminApi.grantAdministrator("user/escaped");
    expect(result.accessKey).toBe("one-time-delegated-key");
    const grant = fetchMock.mock.calls[1];
    expect(String(grant?.[0])).toMatch(
      /\/admin\/users\/user%2Fescaped\/administrator$/,
    );
    expect(grant?.[1]?.method).toBe("POST");
    expect(grant?.[1]?.body).toBeUndefined();
    const headers = new Headers(grant?.[1]?.headers);
    expect(headers.get("Authorization")).toBe("Bearer existing-chat-session");
    expect(headers.get("X-Admin-Grant")).toBe("bound-admin-grant");
    expect(sessionStorage.getItem(adminKey)).not.toContain(
      "one-time-delegated-key",
    );

    await adminApi.revokeAdministrator("delegated-account");
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe("DELETE");
    expect(sessionStorage.getItem(workspaceKey)).toBe("existing-chat-session");
  });

  it("管理员被撤销时立即移除后台身份，保留软件会话", async () => {
    const session = await import("../src/admin/session");
    fetchMock.mockResolvedValueOnce(unlock()).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: { code: "FORBIDDEN", safeMessage: "后台权限已撤销。" },
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      ),
    );
    await session.unlockExistingAdminSession("existing-chat-session", "key");
    await expect(session.withAdminSession("/admin/me")).rejects.toMatchObject({
      status: 403,
    });
    expect(session.adminSession.status).toBe("anonymous");
    expect(session.adminSession.identity).toBeNull();
    expect(sessionStorage.getItem(adminKey)).toBeNull();
    expect(sessionStorage.getItem(workspaceKey)).toBe("existing-chat-session");
  });
});
