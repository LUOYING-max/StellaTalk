import { Capacitor, registerPlugin } from "@capacitor/core";
import { AppError } from "../error";

interface GlmHttpPlugin {
  start(options: {
    id: string;
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
    timeoutMs: number;
  }): Promise<{ status: number; headers: Record<string, string> }>;
  read(options: { id: string }): Promise<{ data: string; done: boolean }>;
  cancel(options: { id: string }): Promise<void>;
}

let nativePlugin: GlmHttpPlugin | undefined;
const responseLimit = 8 * 1024 * 1024;

/** Only the official GLM routes need this Android CORS-independent transport. */
function nativeGlmRoute(raw: string, method: string): boolean {
  try {
    const url = new URL(raw);
    if (
      url.protocol !== "https:" ||
      !["open.bigmodel.cn", "api.z.ai"].includes(url.hostname) ||
      (url.port && url.port !== "443") ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      return false;
    return (
      (method === "POST" &&
        /^\/api\/(?:coding\/)?paas\/v4\/chat\/completions$/.test(
          url.pathname,
        )) ||
      (method === "GET" &&
        /^\/api\/(?:coding\/)?paas\/v4\/models$/.test(url.pathname))
    );
  } catch {
    return false;
  }
}

/** Settle promptly even when a native call has not returned yet. */
function abortable<T>(operation: Promise<T>, signal?: AbortSignal | null) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      signal?.removeEventListener("abort", abort);
      reject(new AppError("CANCELLED"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    operation.then(
      (value) => {
        signal?.removeEventListener("abort", abort);
        resolve(value);
      },
      (error: unknown) => {
        signal?.removeEventListener("abort", abort);
        reject(error);
      },
    );
    if (signal?.aborted) abort();
  });
}

function transportError(error: unknown, signal?: AbortSignal | null): AppError {
  if (signal?.aborted) return new AppError("CANCELLED");
  if (error instanceof AppError) return error;
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "GLM_BODY_TOO_LARGE"
  )
    return new AppError("MEDIA_TOO_LARGE");
  // Never expose a native exception, request URL, header or response body.
  return new AppError("NETWORK", true);
}

/** Preserve the existing fetch path for browsers and every other provider. */
export async function fetchProviderResponse(
  url: string,
  init: RequestInit,
): Promise<Response> {
  const method = (init.method ?? "GET").toUpperCase();
  if (
    !Capacitor.isNativePlatform() ||
    Capacitor.getPlatform() !== "android" ||
    !nativeGlmRoute(url, method)
  )
    return fetch(url, init);

  const signal = init.signal;
  if (signal?.aborted) throw new AppError("CANCELLED");
  if (init.body != null && typeof init.body !== "string")
    throw new AppError("INVALID_PARAMETER");
  // Match the native request cap; base64 images must not become a generic
  // network failure before the user can reduce the attachments.
  if (
    typeof init.body === "string" &&
    new TextEncoder().encode(init.body).byteLength > 16 * 1024 * 1024
  )
    throw new AppError("MEDIA_TOO_LARGE");
  const plugin = (nativePlugin ??= registerPlugin<GlmHttpPlugin>("GlmHttp"));
  const id = crypto.randomUUID();
  let closed = false;
  let bytesReceived = 0;
  const cancelNative = () => {
    void plugin.cancel({ id }).catch(() => undefined);
  };
  const cleanup = () => signal?.removeEventListener("abort", onAbort);
  const onAbort = () => cancelNative();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    if (signal?.aborted) throw new AppError("CANCELLED");
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => {
      headers[key] = value;
    });
    const starting = plugin.start({
      id,
      url,
      method,
      headers,
      body: typeof init.body === "string" ? init.body : undefined,
      // requestStream owns the precise overall, first-byte and idle timers.
      timeoutMs: 120000,
    });
    void starting.then(
      () => {
        if (signal?.aborted || closed) cancelNative();
      },
      () => undefined,
    );
    const response = await abortable(starting, signal);
    if (signal?.aborted) throw new AppError("CANCELLED");
    if (
      !Number.isInteger(response.status) ||
      response.status < 200 ||
      response.status > 599
    )
      throw new AppError("INVALID_RESPONSE");

    if ([204, 205, 304].includes(response.status)) {
      closed = true;
      cleanup();
      cancelNative();
      return new Response(null, response);
    }

    const body = new ReadableStream<Uint8Array>(
      {
        async pull(controller) {
          if (closed) return;
          try {
            const part = await abortable(plugin.read({ id }), signal);
            if (closed) return;
            if (signal?.aborted) throw new AppError("CANCELLED");
            if (typeof part.data !== "string" || typeof part.done !== "boolean")
              throw new AppError("INVALID_RESPONSE");
            const binary = atob(part.data);
            bytesReceived += binary.length;
            if (bytesReceived > responseLimit)
              throw new AppError("INVALID_RESPONSE");
            if (binary.length)
              controller.enqueue(
                Uint8Array.from(binary, (char) => char.charCodeAt(0)),
              );
            else if (!part.done) throw new AppError("INVALID_RESPONSE");
            if (part.done) {
              closed = true;
              cleanup();
              controller.close();
              cancelNative();
            }
          } catch (error) {
            if (closed) return;
            closed = true;
            cleanup();
            cancelNative();
            controller.error(transportError(error, signal));
          }
        },
        cancel() {
          if (closed) return;
          closed = true;
          cleanup();
          cancelNative();
        },
      },
      // Pull one native chunk only when the existing parser asks for data.
      { highWaterMark: 0 },
    );
    return new Response(body, response);
  } catch (error) {
    closed = true;
    cleanup();
    cancelNative();
    throw transportError(error, signal);
  }
}
