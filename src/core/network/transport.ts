import { AppError, httpError } from "../error";
import { fetchProviderResponse } from "./native-glm";

export function validateBaseUrl(raw: string, allowLocalHttp = false): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new AppError("INVALID_URL");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        import.meta.env.DEV &&
        allowLocalHttp &&
        local &&
        url.protocol === "http:"
      ))
  )
    throw new AppError("INVALID_URL");
  return url.href.replace(/\/$/, "");
}

export interface ResponseSession {
  response: Response;
  read(): Promise<ReadableStreamReadResult<Uint8Array>>;
  close(): void;
}

/** 同一取消范围覆盖 fetch、首包、空闲与整体截止时间。 */
export async function requestStream(
  url: string,
  init: RequestInit,
  signal: AbortSignal,
  timeoutMs = 120000,
): Promise<ResponseSession> {
  const controller = new AbortController();
  let timedOut: AppError | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let knownHttpError: AppError | undefined;
  const fail = (code: string) => {
    timedOut = new AppError(code, true);
    controller.abort();
  };
  const totalTimer = setTimeout(
    () => fail("TIMEOUT"),
    Math.max(100, timeoutMs),
  );
  const firstTimer = setTimeout(
    () => fail("FIRST_BYTE_TIMEOUT"),
    Math.min(30000, timeoutMs),
  );
  const onAbort = () => controller.abort();
  signal.addEventListener("abort", onAbort, { once: true });
  if (signal.aborted) controller.abort();
  const close = () => {
    clearTimeout(totalTimer);
    clearTimeout(firstTimer);
    clearTimeout(idleTimer);
    signal.removeEventListener("abort", onAbort);
    controller.abort();
    void reader?.cancel().catch(() => undefined);
  };
  const readPart = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
    if (controller.signal.aborted) throw timedOut ?? new AppError("CANCELLED");
    let onReadAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        reader!.read(),
        new Promise<never>((_, reject) => {
          onReadAbort = () => reject(timedOut ?? new AppError("CANCELLED"));
          controller.signal.addEventListener("abort", onReadAbort, {
            once: true,
          });
          if (controller.signal.aborted) onReadAbort();
        }),
      ]);
    } finally {
      if (onReadAbort)
        controller.signal.removeEventListener("abort", onReadAbort);
    }
  };
  try {
    const response = await fetchProviderResponse(url, {
      ...init,
      signal: controller.signal,
      redirect: "error",
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) {
      const codes: unknown[] = [];
      knownHttpError = httpError(
        response.status,
        codes,
        response.headers.get("Retry-After"),
      );
      // 只解析受限错误体中的分类字段，不保留服务返回的文案或敏感正文。
      if ([400, 403, 404, 429].includes(response.status) && response.body) {
        reader = response.body.getReader();
        clearTimeout(firstTimer);
        const errorBodyTimer = setTimeout(
          () => controller.abort(),
          Math.min(5000, timeoutMs),
        );
        let text = "";
        const decoder = new TextDecoder();
        try {
          while (text.length <= 32768) {
            const part = await readPart();
            text += decoder.decode(part.value, { stream: !part.done });
            if (part.done) break;
          }
          if (text.length <= 32768) {
            const value = JSON.parse(text) as {
              code?: unknown;
              type?: unknown;
              error?: { code?: unknown; type?: unknown; status?: unknown };
            };
            if (value && typeof value === "object")
              codes.push(
                value.code,
                value.type,
                value.error?.code,
                value.error?.type,
                value.error?.status,
              );
          }
        } catch {
          // 错误体损坏、断流或超时时，保留已经收到的 HTTP 状态。
        } finally {
          clearTimeout(errorBodyTimer);
        }
      }
      knownHttpError = httpError(
        response.status,
        codes,
        response.headers.get("Retry-After"),
      );
      throw knownHttpError;
    }
    if (!response.body) throw new AppError("INVALID_RESPONSE");
    reader = response.body.getReader();
    let first = true;
    return {
      response,
      async read() {
        try {
          if (controller.signal.aborted)
            throw timedOut ?? new AppError("CANCELLED");
          const value = await readPart();
          if (controller.signal.aborted)
            throw timedOut ?? new AppError("CANCELLED");
          if (first && value.value?.length) {
            first = false;
            clearTimeout(firstTimer);
          }
          clearTimeout(idleTimer);
          if (!first && !value.done)
            idleTimer = setTimeout(
              () => fail("IDLE_TIMEOUT"),
              Math.min(30000, timeoutMs),
            );
          return value;
        } catch (error) {
          throw timedOut ?? error;
        }
      },
      close,
    };
  } catch (error) {
    close();
    if (signal.aborted) throw new AppError("CANCELLED");
    throw knownHttpError ?? timedOut ?? error;
  }
}

/** 兼容 UTF-8 边界、跨分片 CRLF、注释与多行数据。 */
export async function* sseEvents(
  session: ResponseSession,
): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  let eventSize = 0;
  const lines = function* (flush: boolean): Generator<string> {
    let pos: number;
    while ((pos = buffer.search(/[\r\n]/)) !== -1) {
      if (!flush && buffer[pos] === "\r" && pos === buffer.length - 1) break;
      const line = buffer.slice(0, pos);
      const width = buffer[pos] === "\r" && buffer[pos + 1] === "\n" ? 2 : 1;
      buffer = buffer.slice(pos + width);
      yield line;
    }
    if (flush && buffer) {
      const line = buffer;
      buffer = "";
      yield line;
    }
  };
  while (true) {
    const part = await session.read();
    buffer += decoder.decode(part.value, { stream: !part.done });
    if (buffer.length > 4 * 1024 * 1024) throw new AppError("INVALID_RESPONSE");
    for (const line of lines(part.done)) {
      if (line === "") {
        if (data.length) {
          yield data.join("\n");
          data = [];
          eventSize = 0;
        }
      } else if (line.startsWith("data:")) {
        eventSize += line.length;
        if (eventSize > 4 * 1024 * 1024) throw new AppError("INVALID_RESPONSE");
        data.push(line.slice(5).replace(/^ /, ""));
      }
    }
    if (part.done) {
      if (data.length) yield data.join("\n");
      return;
    }
  }
}

export async function readJson(session: ResponseSession): Promise<unknown> {
  const decoder = new TextDecoder();
  let body = "";
  while (true) {
    const value = await session.read();
    body += decoder.decode(value.value, { stream: !value.done });
    if (body.length > 8 * 1024 * 1024) throw new AppError("INVALID_RESPONSE");
    if (value.done) break;
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new AppError("INVALID_RESPONSE");
  }
}
