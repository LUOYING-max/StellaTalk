import { reactive, readonly } from "vue";
import { adminRequest, AdminApiError, type AdminRequestOptions } from "./http";
import {
  isPersistentAdminApp,
  readAdminDeviceSession,
  writeAdminDeviceSession,
  clearAdminDeviceSession,
} from "./device-storage";
import type {
  AdminIdentity,
  AdminSessionRecord,
  AdminUnlockResult,
} from "./types";

export const ADMIN_SESSION_KEY = "stellatalk:admin:session:v1";
const state = reactive<{
  status: "checking" | "anonymous" | "authenticated" | "unavailable";
  identity: AdminIdentity | null;
  error: string;
}>({ status: "checking", identity: null, error: "" });
export const adminSession = readonly(state);
let session: AdminSessionRecord | undefined;
let revision = 0;
let initialization: Promise<void> | undefined;
let renewal: Promise<AdminSessionRecord> | undefined;
let storageQueue: Promise<void> = Promise.resolve();

function storage() {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
}
function queueStorage(operation: () => Promise<void>) {
  const next = storageQueue.then(operation);
  storageQueue = next.catch(() => {});
  return next;
}
async function clearSession(message = "", strict = false) {
  revision++;
  session = undefined;
  state.identity = null;
  state.status = "anonymous";
  state.error = message;
  try {
    storage()?.removeItem(ADMIN_SESSION_KEY);
  } catch {
    /* Page access is already revoked. */
  }
  if (isPersistentAdminApp) {
    try {
      await queueStorage(clearAdminDeviceSession);
    } catch {
      if (strict)
        throw new AdminApiError(
          "未能清除本机登录信息，请再次退出。",
          "DEVICE_STORAGE_UNAVAILABLE",
        );
    }
  }
}
function parseSession(
  raw: string | undefined | null,
  persistent: boolean,
): AdminSessionRecord | undefined {
  try {
    if (!raw) return;
    const value = JSON.parse(raw) as Partial<AdminSessionRecord>;
    if (
      typeof value.accessToken !== "string" ||
      !value.accessToken ||
      typeof value.grantToken !== "string" ||
      !value.grantToken ||
      typeof value.expiresAt !== "string" ||
      !Number.isFinite(Date.parse(value.expiresAt)) ||
      typeof value.ownsAuthSession !== "boolean" ||
      (persistent
        ? typeof value.refreshToken !== "string" ||
          !/^[A-Za-z0-9_-]{43}$/.test(value.refreshToken) ||
          !value.ownsAuthSession
        : Date.parse(value.expiresAt) <= Date.now())
    )
      return;
    return {
      accessToken: value.accessToken,
      grantToken: value.grantToken,
      expiresAt: value.expiresAt,
      ownsAuthSession: value.ownsAuthSession,
      ...(persistent
        ? { refreshToken: value.refreshToken }
        : typeof value.returnPath === "string"
          ? { returnPath: value.returnPath }
          : {}),
    };
  } catch {
    return;
  }
}
function readWebSession() {
  try {
    return parseSession(storage()?.getItem(ADMIN_SESSION_KEY), false);
  } catch {
    return;
  }
}
async function readSession() {
  if (!isPersistentAdminApp) return readWebSession();
  await storageQueue;
  return parseSession(await readAdminDeviceSession(), true);
}
function assertIdentity(value: AdminIdentity) {
  if (
    !value ||
    (value.role !== "super_admin" && value.role !== "admin") ||
    typeof value.id !== "string" ||
    !value.id ||
    typeof value.username !== "string" ||
    typeof value.displayName !== "string"
  )
    throw new AdminApiError("后台身份验证失败。", "INVALID_RESPONSE");
}
function assertCurrent(current: number) {
  if (current !== revision)
    throw new AdminApiError("后台会话已变更。", "SESSION_CHANGED");
}
async function applySession(
  record: AdminSessionRecord,
  identity: AdminIdentity,
  current = revision,
) {
  assertIdentity(identity);
  if (
    !record.grantToken ||
    !Number.isFinite(Date.parse(record.expiresAt)) ||
    Date.parse(record.expiresAt) <= Date.now()
  )
    throw new AdminApiError(
      "后台授权已过期，请重新验证密钥。",
      "ADMIN_GRANT_EXPIRED",
      401,
    );
  assertCurrent(current);
  if (isPersistentAdminApp) {
    if (
      !record.refreshToken ||
      !/^[A-Za-z0-9_-]{43}$/.test(record.refreshToken) ||
      !record.ownsAuthSession
    )
      throw new AdminApiError(
        "后台服务尚不支持保持登录，请更新服务器后重试。",
        "PERSISTENT_LOGIN_UNAVAILABLE",
      );
    await queueStorage(async () => {
      assertCurrent(current);
      try {
        await writeAdminDeviceSession(JSON.stringify(record));
      } catch {
        throw new AdminApiError(
          "无法安全保存后台登录，请重试。",
          "DEVICE_STORAGE_UNAVAILABLE",
        );
      }
    });
    assertCurrent(current);
    try {
      storage()?.removeItem(ADMIN_SESSION_KEY);
    } catch {
      /* Native storage is authoritative. */
    }
  } else {
    try {
      storage()?.setItem(ADMIN_SESSION_KEY, JSON.stringify(record));
    } catch {
      /* This page can still use the session. */
    }
  }
  session = record;
  state.identity = identity;
  state.status = "authenticated";
  state.error = "";
}
function denied(cause: unknown) {
  return (
    cause instanceof AdminApiError &&
    (cause.status === 401 || cause.status === 403)
  );
}
function unavailable(cause: unknown) {
  state.identity = null;
  state.status = "unavailable";
  state.error =
    cause instanceof Error
      ? cause.message
      : "暂时无法连接后台，登录信息已保留。";
}
function deviceRecord(
  result: AdminUnlockResult,
  previous: AdminSessionRecord,
): AdminSessionRecord {
  return {
    accessToken: result.accessToken || previous.accessToken,
    grantToken: result.grantToken,
    expiresAt: result.expiresAt,
    refreshToken: result.refreshToken || previous.refreshToken,
    ownsAuthSession: true,
  };
}
function resumeDevice(record: AdminSessionRecord): Promise<AdminSessionRecord> {
  if (renewal) return renewal;
  const current = revision;
  renewal = (async () => {
    try {
      const result = await adminRequest<AdminUnlockResult>(
        "/admin/resume",
        {
          method: "POST",
          body: JSON.stringify({ refreshToken: record.refreshToken }),
        },
        record.accessToken,
      );
      assertCurrent(current);
      const next = deviceRecord(result, record);
      await applySession(next, result.administrator, current);
      return next;
    } catch (cause) {
      if (current === revision) {
        if (denied(cause)) await clearSession("后台权限已失效，请重新登录。");
        else if (!(
          cause instanceof AdminApiError && cause.code === "SESSION_CHANGED"
        ))
          unavailable(cause);
      }
      throw cause;
    }
  })().finally(() => {
    renewal = undefined;
  });
  return renewal;
}

export function initializeAdmin(force = false): Promise<void> {
  if (initialization) return initialization;
  if (renewal)
    return renewal.then(
      () => {},
      () => {},
    );
  if (
    !force &&
    state.status === "authenticated" &&
    session &&
    Date.parse(session.expiresAt) > Date.now()
  )
    return Promise.resolve();
  const current = ++revision;
  state.status = "checking";
  initialization = (async () => {
    try {
      const record = session || (await readSession());
      assertCurrent(current);
      if (!record) {
        await clearSession();
        return;
      }
      session = record;
      if (isPersistentAdminApp) {
        await resumeDevice(record);
        return;
      }
      const identity = await adminRequest<AdminIdentity>(
        "/admin/me",
        {},
        record.accessToken,
        record.grantToken,
      );
      assertCurrent(current);
      await applySession(record, identity, current);
    } catch (cause) {
      if (current !== revision) return;
      if (denied(cause))
        await clearSession("后台授权已失效，请重新验证账号与密钥。");
      else if (!(
        cause instanceof AdminApiError && cause.code === "SESSION_CHANGED"
      ))
        unavailable(cause);
    }
  })().finally(() => {
    initialization = undefined;
  });
  return initialization;
}

export async function unlockExistingAdminSession(
  accessToken: string,
  key: string,
  signal?: AbortSignal,
  returnPath?: string,
) {
  const current = ++revision;
  const result = await adminRequest<AdminUnlockResult>(
    "/admin/unlock",
    {
      method: "POST",
      body: JSON.stringify({ key }),
      signal,
    },
    accessToken,
  );
  signal?.throwIfAborted();
  await applySession(
    {
      accessToken,
      grantToken: result.grantToken,
      expiresAt: result.expiresAt,
      ownsAuthSession: false,
      returnPath,
    },
    result.administrator,
    current,
  );
  return result.administrator;
}

export async function loginAdmin(
  identifier: string,
  password: string,
  key: string,
) {
  const current = ++revision;
  const login = await adminRequest<{ accessToken: string }>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ identifier: identifier.trim(), password }),
  });
  if (!login.accessToken || typeof login.accessToken !== "string")
    throw new AdminApiError("登录响应缺少会话信息。", "INVALID_RESPONSE");
  let result: AdminUnlockResult | undefined;
  try {
    result = await adminRequest<AdminUnlockResult>(
      "/admin/unlock",
      {
        method: "POST",
        body: JSON.stringify({
          key,
          ...(isPersistentAdminApp ? { rememberDevice: true } : {}),
        }),
      },
      login.accessToken,
    );
    assertCurrent(current);
    await applySession(
      {
        accessToken: result.accessToken || login.accessToken,
        grantToken: result.grantToken,
        expiresAt: result.expiresAt,
        ownsAuthSession: true,
        ...(isPersistentAdminApp ? { refreshToken: result.refreshToken } : {}),
      },
      result.administrator,
      current,
    );
  } catch (cause) {
    try {
      if (isPersistentAdminApp && result?.refreshToken)
        await adminRequest<void>("/admin/device-session/logout", {
          method: "POST",
          body: JSON.stringify({ refreshToken: result.refreshToken }),
        });
      else
        await adminRequest<void>(
          "/auth/logout",
          { method: "POST" },
          login.accessToken,
        );
    } catch {
      /* Failed login must not become a remembered session. */
    }
    throw cause;
  }
}

export async function withAdminSession<T>(
  path: string,
  options: AdminRequestOptions = {},
): Promise<T> {
  let record = session;
  const current = revision;
  if (!record || state.status !== "authenticated")
    throw new AdminApiError("请验证后台身份后继续。", "SESSION_EXPIRED", 401);
  if (Date.parse(record.expiresAt) <= Date.now()) {
    if (isPersistentAdminApp) record = await resumeDevice(record);
    else {
      await clearSession("后台授权已过期，请重新验证密钥。");
      throw new AdminApiError(state.error, "ADMIN_GRANT_EXPIRED", 401);
    }
  }
  try {
    const result = await adminRequest<T>(
      path,
      options,
      record.accessToken,
      record.grantToken,
    );
    assertCurrent(current);
    return result;
  } catch (cause) {
    if (current !== revision || !denied(cause)) throw cause;
    if (!isPersistentAdminApp) {
      await clearSession("后台授权已失效，请重新验证账号与密钥。");
      throw cause;
    }
    const next =
      session !== record && session ? session : await resumeDevice(record);
    try {
      const result = await adminRequest<T>(
        path,
        options,
        next.accessToken,
        next.grantToken,
      );
      assertCurrent(current);
      return result;
    } catch (retryCause) {
      if (current === revision && denied(retryCause))
        await clearSession("后台权限已失效，请重新登录。");
      throw retryCause;
    }
  }
}

export function adminReturnPath() {
  const path = (
    session || (!isPersistentAdminApp ? readWebSession() : undefined)
  )?.returnPath;
  return path?.startsWith("/") && !path.startsWith("//")
    ? path
    : "/settings/data";
}

export async function logoutAdmin() {
  const record = session || (await readSession());
  const path = adminReturnPath();
  // Invalidate pending renewals before their results can restore this identity.
  revision++;
  if (isPersistentAdminApp && record?.refreshToken) {
    try {
      await adminRequest<void>("/admin/device-session/logout", {
        method: "POST",
        body: JSON.stringify({ refreshToken: record.refreshToken }),
      });
    } catch {
      /* Explicit logout still erases local device credentials when offline. */
    }
  } else if (record) {
    try {
      await adminRequest<void>(
        "/admin/lock",
        { method: "POST" },
        record.accessToken,
        record.grantToken,
      );
    } catch {
      /* Local authorization will still be forgotten. */
    }
    if (record.ownsAuthSession) {
      try {
        await adminRequest<void>(
          "/auth/logout",
          { method: "POST" },
          record.accessToken,
        );
      } catch {
        /* Do not restore locally after a failed revocation. */
      }
    }
  }
  await clearSession("", true);
  return path;
}

export async function expireAdminIfNeeded() {
  if (!session || state.status !== "authenticated") return;
  if (isPersistentAdminApp) {
    if (Date.parse(session.expiresAt) <= Date.now() + 60_000)
      await resumeDevice(session).catch(() => {});
  } else if (Date.parse(session.expiresAt) <= Date.now()) {
    await clearSession("后台授权已过期，请重新验证密钥。");
  }
}
