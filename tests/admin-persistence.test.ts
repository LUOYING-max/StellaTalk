import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const adminStorageKey = "stellatalk:admin:session:v1";
const workspaceStorageKey = "stellatalk:auth:session:v1";
const initialAccessToken = "a".repeat(43);
const resumedAccessToken = "b".repeat(43);
const deviceToken = "r".repeat(43);
const initialGrant = "g".repeat(43);
const resumedGrant = "h".repeat(43);
const password = "only-used-for-first-login";
const key = "only-used-for-first-admin-unlock";
const identity = {
  id: "persistent-administrator",
  username: "administrator",
  displayName: "设备管理员",
  role: "admin",
};
const fetchMock = vi.fn<typeof fetch>();
let native = true;
let encryptedValue: string | undefined;
const readDevice = vi.fn(async () => encryptedValue);
const writeDevice = vi.fn(async (value: string) => {
  encryptedValue = value;
});
const clearDevice = vi.fn(async () => {
  encryptedValue = undefined;
});

function response(data: unknown, status = 200) {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
function denied(status = 403) {
  return new Response(
    JSON.stringify({
      error: { code: "FORBIDDEN", safeMessage: "设备授权已撤销。" },
    }),
    { status, headers: { "Content-Type": "application/json" } },
  );
}
function grant(accessToken = resumedAccessToken, grantToken = resumedGrant) {
  return {
    accessToken,
    refreshToken: deviceToken,
    grantToken,
    expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
    administrator: identity,
  };
}
function savedRecord(
  expiresAt = new Date(Date.now() - 86_400_000).toISOString(),
) {
  return JSON.stringify({
    accessToken: initialAccessToken,
    refreshToken: deviceToken,
    grantToken: initialGrant,
    expiresAt,
    ownsAuthSession: true,
  });
}
function endpoint(index: number) {
  return new URL(String(fetchMock.mock.calls[index]?.[0])).pathname;
}
function body(index: number) {
  return JSON.parse(String(fetchMock.mock.calls[index]?.[1]?.body || "{}"));
}
async function loginNative() {
  fetchMock
    .mockResolvedValueOnce(response({ accessToken: initialAccessToken }))
    .mockResolvedValueOnce(response(grant(initialAccessToken, initialGrant)));
  const session = await import("../src/admin/session");
  await session.loginAdmin("administrator", password, key);
  return session;
}

beforeEach(() => {
  vi.resetModules();
  native = true;
  encryptedValue = undefined;
  sessionStorage.clear();
  localStorage.clear();
  sessionStorage.setItem(workspaceStorageKey, "separate-chat-session");
  fetchMock.mockReset();
  readDevice.mockClear();
  writeDevice.mockClear();
  clearDevice.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.doMock("../src/admin/device-storage", () => ({
    isPersistentAdminApp: native,
    readAdminDeviceSession: readDevice,
    writeAdminDeviceSession: writeDevice,
    clearAdminDeviceSession: clearDevice,
  }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock("../src/admin/device-storage");
  sessionStorage.clear();
  localStorage.clear();
});

describe("独立后台 APK 持续登录", () => {
  it("首次验证启用设备会话，持久凭据仅交给原生加密存储", async () => {
    const session = await loginNative();
    expect(session.adminSession.status).toBe("authenticated");
    expect(body(1)).toEqual({ key, rememberDevice: true });
    expect(writeDevice).toHaveBeenCalled();
    const saved = JSON.parse(encryptedValue!);
    expect(saved).toMatchObject({
      accessToken: initialAccessToken,
      refreshToken: deviceToken,
      grantToken: initialGrant,
      ownsAuthSession: true,
    });
    expect(encryptedValue).not.toContain(password);
    expect(encryptedValue).not.toContain(key);
    expect(
      JSON.stringify({ ...sessionStorage, ...localStorage }),
    ).not.toContain(deviceToken);
    expect(sessionStorage.getItem(workspaceStorageKey)).toBe(
      "separate-chat-session",
    );
  });

  it("清空 WebView 会话并重建模块后仍从原生凭据恢复，不再发送密码或密钥", async () => {
    await loginNative();
    sessionStorage.clear();
    vi.resetModules();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(response(grant()));
    const reopened = await import("../src/admin/session");
    await reopened.initializeAdmin();
    expect(reopened.adminSession.status).toBe("authenticated");
    expect(reopened.adminSession.identity?.id).toBe(identity.id);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(endpoint(0)).toBe("/api/v1/admin/resume");
    expect(body(0)).toEqual({ refreshToken: deviceToken });
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(password);
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(key);
    expect(JSON.parse(encryptedValue!)).toMatchObject({
      accessToken: resumedAccessToken,
      grantToken: resumedGrant,
      refreshToken: deviceToken,
    });
  });

  it("多年未打开且旧内部授权早已过期，也以设备凭据恢复登录", async () => {
    encryptedValue = savedRecord("2000-01-01T00:00:00Z");
    fetchMock.mockResolvedValueOnce(response(grant()));
    const session = await import("../src/admin/session");
    await session.initializeAdmin();
    expect(session.adminSession.status).toBe("authenticated");
    expect(endpoint(0)).toBe("/api/v1/admin/resume");
    expect(JSON.parse(encryptedValue!).accessToken).toBe(resumedAccessToken);
  });

  it("并发页面恢复合并为一次设备校验", async () => {
    encryptedValue = savedRecord();
    fetchMock.mockResolvedValueOnce(response(grant()));
    const session = await import("../src/admin/session");
    await Promise.all([
      session.initializeAdmin(),
      session.initializeAdmin(),
      session.initializeAdmin(),
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(session.adminSession.status).toBe("authenticated");
  });

  it("内部授权到期时并发数据请求共用一次续期，再带新凭据请求数据", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const session = await loginNative();
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url) => {
      if (String(url).endsWith("/admin/resume")) return response(grant());
      return response({ ok: true });
    });
    const values = await Promise.all([
      session.withAdminSession("/admin/overview"),
      session.withAdminSession("/admin/users"),
    ]);
    expect(values).toEqual([{ ok: true }, { ok: true }]);
    const resumptions = fetchMock.mock.calls.filter(([url]) =>
      String(url).endsWith("/admin/resume"),
    );
    expect(resumptions).toHaveLength(1);
    const requests = fetchMock.mock.calls.filter(
      ([url]) => !String(url).endsWith("/admin/resume"),
    );
    expect(requests).toHaveLength(2);
    for (const [, options] of requests) {
      const headers = new Headers(options?.headers);
      expect(headers.get("Authorization")).toBe(`Bearer ${resumedAccessToken}`);
      expect(headers.get("X-Admin-Grant")).toBe(resumedGrant);
    }
  });

  it.each([401, 403])(
    "数据请求返回 %s 时只透明恢复并重试一次，不要求重输账号密码",
    async (status) => {
      const session = await loginNative();
      fetchMock.mockReset();
      fetchMock
        .mockResolvedValueOnce(denied(status))
        .mockResolvedValueOnce(response(grant()))
        .mockResolvedValueOnce(response({ active: 3 }));
      await expect(
        session.withAdminSession("/admin/overview"),
      ).resolves.toEqual({ active: 3 });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(endpoint(0)).toBe("/api/v1/admin/overview");
      expect(endpoint(1)).toBe("/api/v1/admin/resume");
      expect(endpoint(2)).toBe("/api/v1/admin/overview");
      expect(session.adminSession.status).toBe("authenticated");
    },
  );

  it("设备权限已撤销时停止续期并移除本机凭据，保留聊天登录", async () => {
    const session = await loginNative();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(denied()).mockResolvedValueOnce(denied());
    await expect(
      session.withAdminSession("/admin/overview"),
    ).rejects.toBeInstanceOf(Error);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(session.adminSession.status).toBe("anonymous");
    expect(session.adminSession.identity).toBeNull();
    expect(encryptedValue).toBeUndefined();
    expect(clearDevice).toHaveBeenCalled();
    expect(sessionStorage.getItem(workspaceStorageKey)).toBe(
      "separate-chat-session",
    );
  });

  it("网络暂不可用不会丢弃设备凭据，恢复网络后可重新校验", async () => {
    const stored = savedRecord();
    encryptedValue = stored;
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    const session = await import("../src/admin/session");
    await session.initializeAdmin();
    expect(session.adminSession.status).toBe("unavailable");
    expect(encryptedValue).toBe(stored);
    expect(clearDevice).not.toHaveBeenCalled();
    fetchMock.mockResolvedValueOnce(response(grant()));
    await session.initializeAdmin();
    expect(session.adminSession.status).toBe("authenticated");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("主动退出撤销设备会话并清除原生存储，再打开不恢复登录", async () => {
    const session = await loginNative();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 204 }));
    await session.logoutAdmin();
    expect(endpoint(0)).toBe("/api/v1/admin/device-session/logout");
    expect(body(0)).toEqual({ refreshToken: deviceToken });
    expect(encryptedValue).toBeUndefined();
    expect(session.adminSession.status).toBe("anonymous");
    expect(sessionStorage.getItem(workspaceStorageKey)).toBe(
      "separate-chat-session",
    );
    vi.resetModules();
    fetchMock.mockReset();
    const reopened = await import("../src/admin/session");
    await reopened.initializeAdmin();
    expect(reopened.adminSession.status).toBe("anonymous");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("主动退出时即使网络失败也清除本机登录，重开后不自动恢复", async () => {
    const session = await loginNative();
    fetchMock.mockReset();
    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await session.logoutAdmin();
    expect(session.adminSession.status).toBe("anonymous");
    expect(encryptedValue).toBeUndefined();
    expect(clearDevice).toHaveBeenCalled();
  });

  it("恢复请求尚未返回时主动退出，迟到响应不能重新保存登录", async () => {
    encryptedValue = savedRecord();
    let finishRestore: ((value: Response) => void) | undefined;
    fetchMock.mockImplementation(async (url) => {
      if (String(url).endsWith("/admin/resume"))
        return new Promise<Response>((resolve) => {
          finishRestore = resolve;
        });
      return new Response(null, { status: 204 });
    });
    const session = await import("../src/admin/session");
    const restoring = session.initializeAdmin();
    await vi.waitFor(() => expect(finishRestore).toBeTypeOf("function"));
    await session.logoutAdmin();
    finishRestore!(response(grant()));
    await restoring;
    expect(session.adminSession.status).toBe("anonymous");
    expect(session.adminSession.identity).toBeNull();
    expect(encryptedValue).toBeUndefined();
  });

  it("普通网页版仍用短期会话，不启用设备持久登录或访问原生存储", async () => {
    native = false;
    fetchMock
      .mockResolvedValueOnce(response({ accessToken: initialAccessToken }))
      .mockResolvedValueOnce(response(grant(initialAccessToken, initialGrant)));
    const session = await import("../src/admin/session");
    await session.loginAdmin("administrator", password, key);
    expect(body(1)).toEqual({ key });
    expect(readDevice).not.toHaveBeenCalled();
    expect(writeDevice).not.toHaveBeenCalled();
    expect(clearDevice).not.toHaveBeenCalled();
    const saved = sessionStorage.getItem(adminStorageKey);
    expect(saved).toContain(initialGrant);
    expect(saved).not.toContain(deviceToken);
    expect(saved).not.toContain(password);
    expect(saved).not.toContain(key);
  });
});
