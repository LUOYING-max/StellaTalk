import { reactive, readonly } from "vue";
import {
  clearStoredAccessToken,
  readStoredAccessToken,
  storeAccessToken,
} from "./token-store";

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
}

export interface ApiEnvelope<T> {
  data?: T;
  error?: { code?: string; safeMessage?: string };
}

type ApiResponse<T> = ApiEnvelope<T>;

const API_ROOT = (
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8080/api/v1"
).replace(/\/+$/, "");
const state = reactive<AuthState>({
  status: "checking",
  accessToken: null,
  user: null,
  bootstrapError: "",
});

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
    endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
    (endpoint.protocol !== "https:" && !(
      import.meta.env.DEV && endpoint.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname)
    ))
  )
    throw new AuthApiError("账号服务必须使用 HTTPS 安全连接。", "INSECURE_TRANSPORT");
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
    throw new AuthApiError("无法连接账号服务，请检查服务是否已启动。", "SERVICE_UNAVAILABLE");
  }

  if (response.status === 204) return undefined as T;

  let payload: ApiResponse<T>;
  try {
    payload = (await response.json()) as ApiResponse<T>;
  } catch {
    throw new AuthApiError("账号服务返回了无法识别的响应。", "INVALID_RESPONSE");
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
  state.accessToken = null;
  state.user = null;
  state.status = "anonymous";
  state.bootstrapError = "登录状态已过期，请重新登录。";
  void clearStoredAccessToken();
}

async function clearPersistedToken() {
  state.accessToken = null;
  state.user = null;
  await clearStoredAccessToken();
}

async function persistSession(accessToken: string, user: AccountUser) {
  state.accessToken = accessToken;
  state.user = user;
  state.status = "authenticated";
  state.bootstrapError = "";
  try {
    await storeAccessToken(accessToken);
  } catch {
    // The session stays active in memory even if persistence is unavailable.
  }
}

let bootstrapRequest: Promise<AuthStatus> | undefined;

export function initializeAuth(): Promise<AuthStatus> {
  if (
    state.status === "authenticated" ||
    state.status === "anonymous" ||
    state.status === "unavailable"
  )
    return Promise.resolve(state.status);
  if (bootstrapRequest) return bootstrapRequest;

  bootstrapRequest = (async () => {
    const token = await readStoredAccessToken();

    if (!token) {
      state.status = "anonymous";
      return state.status;
    }

    state.accessToken = token;
    state.status = "checking";
    try {
      const result = await request<ApiResponse<AccountUser>>(
        "/me",
        { method: "GET" },
        token,
      );
      if (!result.data) throw new AuthApiError("账号资料为空。", "INVALID_RESPONSE");
      state.user = result.data;
      state.status = "authenticated";
      state.bootstrapError = "";
    } catch (error) {
      if (error instanceof AuthApiError && error.code === "SESSION_EXPIRED") {
        await clearPersistedToken();
        state.status = "anonymous";
        state.bootstrapError = "登录状态已过期，请重新登录。";
      } else {
        state.status = "unavailable";
        state.bootstrapError =
          error instanceof Error ? error.message : "无法验证登录状态。";
      }
    }
    return state.status;
  })().finally(() => {
    bootstrapRequest = undefined;
  });

  return bootstrapRequest;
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
  return request<ApiResponse<{ message: string }>>("/auth/resend-verification", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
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
  await persistSession(result.data.accessToken, result.data.user);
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
  const result = await authenticatedAccountRequest<AccountUser>(
    "/me",
    { method: "PATCH", body: JSON.stringify(input) },
  );
  if (!result.data) throw new AuthApiError("账号资料为空。", "INVALID_RESPONSE");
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
    throw new AuthApiError("账号已切换，请在当前账号重新操作。", "SESSION_CHANGED");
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
