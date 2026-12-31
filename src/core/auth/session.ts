import { reactive, readonly } from "vue";
import {
  clearStoredAccessToken,
  readStoredAccessToken,
  storeAccessToken,
} from "./token-store";
import {
  clearVerifiedSession,
  readVerifiedSession,
  storeVerifiedSession,
} from "./verified-session";

export interface AccountUser {
  id: string;
  username: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  avatar: string | null;
  cover?: string | null;
  bio: string;
  locale: string;
  timeZone: string;
  createdAt: string;
  updatedAt: string;
}

type AuthStatus = "checking" | "anonymous" | "authenticated" | "unavailable";

interface AuthState {
  status: AuthStatus;
  accessToken: string | null;
  user: AccountUser | null;
  bootstrapError: string;
  locallyRestored: boolean;
}

export interface ApiEnvelope<T> {
  data?: T;
  error?: { code?: string; safeMessage?: string };
}

type ApiResponse<T> = ApiEnvelope<T>;

import { ACCOUNT_API_ROOT as API_ROOT } from "./endpoint";
const state = reactive<AuthState>({
  status: "checking",
  accessToken: null,
  user: null,
  bootstrapError: "",
  locallyRestored: false,
});
let sessionEpoch = 0;
let sessionExpiresAt: number | undefined;

export const authState = readonly(state);

export class AuthApiError extends Error {
  readonly code: string;

  constructor(message: string, code = "AUTH_ERROR") {
    super(message);
    this.name = "AuthApiError";
    this.code = code;
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  accessToken?: string | null,
): Promise<T> {
  const endpoint = new URL(API_ROOT);
  if (
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    (endpoint.protocol !== "https:" &&
      !(
        import.meta.env.DEV &&
        endpoint.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
      ))
  )
    throw new AuthApiError(
      "账号服务必须使用 HTTPS 安全连接。",
      "INSECURE_TRANSPORT",
    );
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body) headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);

  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      ...options,
      headers,
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: options.signal ?? AbortSignal.timeout(15000),
    });
  } catch {
    throw new AuthApiError(
      "无法连接账号服务，请检查服务是否已启动。",
      "SERVICE_UNAVAILABLE",
    );
  }

  if (response.status === 204) return undefined as T;

  if (
    accessToken &&
    (response.status === 401 || (path === "/me" && response.status === 403))
  ) {
    expireSession(accessToken);
    throw new AuthApiError("登录状态已过期，请重新登录。", "SESSION_EXPIRED");
  }

  let payload: ApiResponse<T>;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new AuthApiError(
      "账号服务返回了无法识别的响应。",
      "INVALID_RESPONSE",
    );
  }

  if (!response.ok) {
    const error = new AuthApiError(
      payload.error?.safeMessage || "请求未能完成，请稍后重试。",
      payload.error?.code || `HTTP_${response.status}`,
    );
    // A verified request that loses its session must not leave the workspace
    // looking signed in. Login itself sends no token, so bad credentials here
    // remain a normal field error.
    if (error.code === "SESSION_EXPIRED" && accessToken)
      expireSession(accessToken);
    throw error;
  }
  return payload as T;
}

function expireSession(accessToken: string) {
  if (state.accessToken !== accessToken) return;
  sessionEpoch++;
  state.accessToken = null;
  state.user = null;
  state.locallyRestored = false;
  sessionExpiresAt = undefined;
  state.status = "anonymous";
  state.bootstrapError = "登录状态已过期，请重新登录。";
  void clearStoredAccessToken();
  void clearVerifiedSession();
}

async function clearPersistedToken() {
  sessionEpoch++;
  state.accessToken = null;
  state.user = null;
  state.locallyRestored = false;
  sessionExpiresAt = undefined;
  await Promise.all([clearStoredAccessToken(), clearVerifiedSession()]);
}

async function persistSession(
  accessToken: string,
  user: AccountUser,
  expiresAt?: string,
) {
  sessionEpoch++;
  state.accessToken = accessToken;
  state.user = user;
  state.locallyRestored = false;
  sessionExpiresAt = expiresAt ? Date.parse(expiresAt) : undefined;
  state.status = "authenticated";
  state.bootstrapError = "";
  try {
    await storeAccessToken(accessToken);
    await storeVerifiedSession(accessToken, user, sessionExpiresAt);
  } catch {
    // The session stays active in memory even if persistence is unavailable.
  }
}

let bootstrapRequest: Promise<AuthStatus> | undefined;

export function initializeAuth(retry = false): Promise<AuthStatus> {
  if (retry && state.status === "unavailable") state.status = "checking";
  if (
    state.status === "authenticated" ||
    state.status === "anonymous" ||
    state.status === "unavailable"
  )
    return Promise.resolve(state.status);
  if (bootstrapRequest) return bootstrapRequest;

  bootstrapRequest = (async () => {
    const epoch = ++sessionEpoch;
    const token = await readStoredAccessToken();
    if (epoch !== sessionEpoch) return state.status;

    if (!token) {
      state.status = "anonymous";
      return state.status;
    }

    state.accessToken = token;
    state.status = "checking";
    const cached = await readVerifiedSession(token, true);
    if (epoch !== sessionEpoch || state.accessToken !== token)
      return state.status;
    sessionExpiresAt = cached?.credentialExpiresAt;
    if (cached && cached.expiresAt > Date.now()) {
      state.user = { ...cached.user, avatar: null, bio: "" };
      state.locallyRestored = true;
      state.bootstrapError = "";
      state.status = "authenticated";
      void verifySession(token, epoch, cached.user.id);
      return state.status;
    }
    return verifySession(token, epoch);
  })().finally(() => {
    bootstrapRequest = undefined;
  });

  return bootstrapRequest;
}

async function verifySession(
  token: string,
  epoch: number,
  cachedUserId?: string,
): Promise<AuthStatus> {
  const current = () => epoch === sessionEpoch && state.accessToken === token;
  try {
    const result = await request<ApiResponse<AccountUser>>(
      "/me",
      { method: "GET", signal: AbortSignal.timeout(6000) },
      token,
    );
    if (!current()) return state.status;
    if (!result.data)
      throw new AuthApiError("账号资料为空。", "INVALID_RESPONSE");
    if (cachedUserId && result.data.id !== cachedUserId) {
      expireSession(token);
      return state.status;
    }
    state.user = result.data;
    state.locallyRestored = false;
    state.status = "authenticated";
    state.bootstrapError = "";
    await storeVerifiedSession(token, result.data, sessionExpiresAt);
  } catch (error) {
    if (!current()) return state.status;
    if (error instanceof AuthApiError && error.code === "SESSION_EXPIRED") {
      await clearPersistedToken();
      state.status = "anonymous";
      state.bootstrapError = "登录状态已过期，请重新登录。";
    } else {
      if (!cachedUserId) state.status = "unavailable";
      state.bootstrapError =
        error instanceof Error ? error.message : "无法验证登录状态。";
    }
  }
  return state.status;
}

export async function registerAccount(input: {
  username: string;
  email: string;
  password: string;
  displayName?: string;
}) {
  return request<ApiResponse<{ message: string }>>("/auth/register", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function verifyAccountEmail(email: string, code: string) {
  return request<ApiResponse<{ verified: boolean }>>("/auth/verify-email", {
    method: "POST",
    body: JSON.stringify({ email, code }),
  });
}

export async function resendVerificationCode(email: string) {
  return request<ApiResponse<{ message: string }>>(
    "/auth/resend-verification",
    {
      method: "POST",
      body: JSON.stringify({ email }),
    },
  );
}

export async function loginAccount(identifier: string, password: string) {
  const result = await request<
    ApiResponse<{
      accessToken: string;
      tokenType: string;
      expiresAt: string;
      user: AccountUser;
    }>
  >("/auth/login", {
    method: "POST",
    body: JSON.stringify({ identifier, password }),
  });
  if (!result.data?.accessToken || !result.data.user)
    throw new AuthApiError("登录响应缺少账号会话信息。", "INVALID_RESPONSE");
  await persistSession(
    result.data.accessToken,
    result.data.user,
    result.data.expiresAt,
  );
  return result.data.user;
}

/** Always resolves with the same generic message so account existence is not disclosed. */
export async function requestPasswordReset(email: string) {
  return request<ApiResponse<{ message: string }>>("/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export async function resetAccountPassword(
  email: string,
  code: string,
  newPassword: string,
) {
  return request<ApiResponse<{ reset: boolean }>>("/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ email, code, newPassword }),
  });
}

export async function updateAccountProfile(input: {
  displayName?: string;
  avatar?: string | null;
  cover?: string | null;
  bio?: string;
  locale?: string;
  timeZone?: string;
}) {
  const result = await authenticatedAccountRequest<AccountUser>("/me", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
  if (!result.data)
    throw new AuthApiError("账号资料为空。", "INVALID_RESPONSE");
  state.user = result.data;
  return result.data;
}

/** Reject stale responses before consumers can apply them to another account. */
export async function authenticatedAccountRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<ApiEnvelope<T>> {
  const token = state.accessToken;
  const userId = state.user?.id;
  if (state.status !== "authenticated" || !token || !userId)
    throw new AuthApiError("请先登录。", "SESSION_EXPIRED");
  const result = await request<ApiEnvelope<T>>(path, options, token);
  if (
    state.status !== "authenticated" ||
    state.accessToken !== token ||
    state.user?.id !== userId
  )
    throw new AuthApiError(
      "账号已切换，请在当前账号重新操作。",
      "SESSION_CHANGED",
    );
  return result;
}

export async function logoutAccount() {
  const token = state.accessToken;
  // Invalidate local requests immediately, even while remote revocation is pending.
  await clearPersistedToken();
  state.status = "anonymous";
  if (token) {
    try {
      await request<void>("/auth/logout", { method: "POST" }, token);
    } catch (error) {
      // The server session is already gone; the local logout still succeeded.
      if (!(error instanceof AuthApiError && error.code === "SESSION_EXPIRED"))
        throw error;
    }
  }
}
