import { createRequestSignal } from "../core/network/request-signal";

const API_ROOT = (
  import.meta.env.VITE_ADMIN_API_BASE_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  "http://127.0.0.1:8080/api/v1"
).replace(/\/+$/, "");

export class AdminApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status = 0,
  ) {
    super(message);
    this.name = "AdminApiError";
  }
}
export type AdminRequestOptions = RequestInit & { timeoutMs?: number };

export async function adminRequest<T>(
  path: string,
  options: AdminRequestOptions = {},
  accessToken?: string,
  grantToken?: string,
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
    throw new AdminApiError(
      "后台服务必须使用 HTTPS 安全连接。",
      "INSECURE_TRANSPORT",
    );
  const headers = new Headers(options.headers);
  headers.set("Accept", "application/json");
  if (options.body && !headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");
  if (accessToken) headers.set("Authorization", `Bearer ${accessToken}`);
  if (grantToken) headers.set("X-Admin-Grant", grantToken);
  const { timeoutMs = 15000, ...fetchOptions } = options;
  const request = createRequestSignal(timeoutMs, options.signal);
  try {
    let response: Response;
    try {
      response = await fetch(`${API_ROOT}${path}`, {
        ...fetchOptions,
        headers,
        signal: request.signal,
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
      });
    } catch (cause) {
      if (options.signal?.aborted) throw cause;
      throw new AdminApiError(
        "无法连接后台服务，请稍后重试。",
        "SERVICE_UNAVAILABLE",
      );
    }
    if (response.status === 204) return undefined as T;
    let payload: { data?: T; error?: { safeMessage?: string; code?: string } };
    try {
      payload = await response.json();
    } catch {
      throw new AdminApiError(
        "后台服务返回了无法识别的响应。",
        "INVALID_RESPONSE",
        response.status,
      );
    }
    if (!response.ok)
      throw new AdminApiError(
        payload.error?.safeMessage || "请求未能完成，请稍后重试。",
        payload.error?.code || `HTTP_${response.status}`,
        response.status,
      );
    if (payload.data === undefined || payload.data === null)
      throw new AdminApiError(
        "后台响应缺少数据。",
        "INVALID_RESPONSE",
        response.status,
      );
    return payload.data;
  } finally {
    request.dispose();
  }
}
