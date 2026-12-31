import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";

const mocks = vi.hoisted(() => ({
  native: true,
  platform: "android",
  register: vi.fn(),
  start: vi.fn(),
  read: vi.fn(),
  cancel: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => mocks.platform,
  },
  registerPlugin: mocks.register,
}));

const chatUrl = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const encoder = new TextEncoder();
describe("multimodal native bridge", () => {
  it("forwards multimodal JSON unchanged through the native bridge", async () => {
    const body = JSON.stringify({
      model: "user-selected-model",
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "Describe this" },
            {
              type: "image_url",
              image_url: { url: "data:image/png;base64,aGVsbG8=" },
            },
          ],
        },
      ],
      stream: true,
    });
    const response = await fetchProviderResponse(chatUrl, {
      method: "POST",
      body,
    });
    expect(mocks.start).toHaveBeenCalledWith(expect.objectContaining({ body }));
    await response.body!.cancel();
  });
  it("reports oversized UTF-8 image payloads before invoking the native bridge", async () => {
    await expect(
      fetchProviderResponse(chatUrl, {
        method: "POST",
        body: "图".repeat(Math.ceil((16 * 1024 * 1024) / 3)),
      }),
    ).rejects.toMatchObject({ code: "MEDIA_TOO_LARGE" });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(browserFetch).not.toHaveBeenCalled();
  });
  it("maps the native body-size error without leaking raw native errors", async () => {
    mocks.start.mockRejectedValue({
      code: "GLM_BODY_TOO_LARGE",
      message: "native-private-detail",
    });
    await expect(
      fetchProviderResponse(chatUrl, { method: "POST", body: "{}" }),
    ).rejects.toMatchObject({ code: "MEDIA_TOO_LARGE" });
  });
});
let fetchProviderResponse: typeof import("../src/core/network/native-glm").fetchProviderResponse;
let requestStream: typeof import("../src/core/network/transport").requestStream;
let sseEvents: typeof import("../src/core/network/transport").sseEvents;
let browserFetch: ReturnType<typeof vi.fn>;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function packet(bytes: Uint8Array, done = false) {
  return { data: Buffer.from(bytes).toString("base64"), done };
}

beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  mocks.native = true;
  mocks.platform = "android";
  mocks.register.mockReturnValue(mocks);
  mocks.start.mockResolvedValue({
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
  mocks.read.mockResolvedValue({ data: "", done: true });
  mocks.cancel.mockResolvedValue(undefined);
  browserFetch = vi.fn().mockResolvedValue(new Response("browser"));
  vi.stubGlobal("fetch", browserFetch);
  ({ fetchProviderResponse } = await import("../src/core/network/native-glm"));
  ({ requestStream, sseEvents } =
    await import("../src/core/network/transport"));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("智普 Android 原生传输路由", () => {
  it.each([
    ["open.bigmodel.cn", "/api/paas/v4/chat/completions", "POST"],
    ["open.bigmodel.cn", "/api/paas/v4/models", "GET"],
    ["open.bigmodel.cn", "/api/coding/paas/v4/chat/completions", "POST"],
    ["open.bigmodel.cn", "/api/coding/paas/v4/models", "GET"],
    ["api.z.ai", "/api/paas/v4/chat/completions", "POST"],
    ["api.z.ai", "/api/paas/v4/models", "GET"],
    ["api.z.ai", "/api/coding/paas/v4/chat/completions", "POST"],
    ["api.z.ai", "/api/coding/paas/v4/models", "GET"],
  ])("仅将官方路由 %s%s %s 交给原生插件", async (host, path, method) => {
    expect(mocks.register).not.toHaveBeenCalled();
    const response = await fetchProviderResponse(`https://${host}${path}`, {
      method,
    });
    expect(mocks.register).toHaveBeenCalledExactlyOnceWith("GlmHttp");
    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({ url: `https://${host}${path}`, method }),
    );
    expect(browserFetch).not.toHaveBeenCalled();
    // 原生读取必须由下游拉取触发，不能在响应返回时自行预读。
    expect(mocks.read).not.toHaveBeenCalled();
    await response.body!.cancel();
  });

  it.each([
    [false, "web"],
    [false, "android"],
    [true, "ios"],
  ])("平台 native=%s/%s 保持浏览器 fetch", async (native, platform) => {
    mocks.native = native;
    mocks.platform = platform;
    const init = { method: "POST", body: "{}" };
    expect(await fetchProviderResponse(chatUrl, init)).toBe(
      await browserFetch.mock.results[0]!.value,
    );
    expect(browserFetch).toHaveBeenCalledExactlyOnceWith(chatUrl, init);
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it.each([
    ["https://open.bigmodel.cn.evil.test/api/paas/v4/chat/completions", "POST"],
    ["https://evil-open.bigmodel.cn/api/paas/v4/chat/completions", "POST"],
    ["https://api.z.ai.evil.test/api/paas/v4/chat/completions", "POST"],
    ["https://api.openai.com/v1/chat/completions", "POST"],
    ["https://api.moonshot.cn/v1/chat/completions", "POST"],
    ["https://ark.cn-beijing.volces.com/api/v3/chat/completions", "POST"],
    ["http://open.bigmodel.cn/api/paas/v4/chat/completions", "POST"],
    ["https://open.bigmodel.cn:8443/api/paas/v4/chat/completions", "POST"],
    [
      "https://user:secret@open.bigmodel.cn/api/paas/v4/chat/completions",
      "POST",
    ],
    [
      "https://open.bigmodel.cn/api/paas/v4/chat/completions?next=secret",
      "POST",
    ],
    ["https://open.bigmodel.cn/api/paas/v4/chat/completions#fragment", "POST"],
    ["https://open.bigmodel.cn/api/paas/v4/chat/completions/extra", "POST"],
    ["https://open.bigmodel.cn/api/paas/v4/chat/completions/", "POST"],
    ["https://open.bigmodel.cn/api/paas/v4/models", "POST"],
    ["https://open.bigmodel.cn/api/paas/v4/chat/completions", "GET"],
  ])("非匹配路由 %s %s 不更改原有 API 连接", async (url, method) => {
    await fetchProviderResponse(url, { method });
    expect(browserFetch).toHaveBeenCalledExactlyOnceWith(url, { method });
    expect(mocks.register).not.toHaveBeenCalled();
  });

  it("原样传递请求正文并规范化头名，插件仅注册一次", async () => {
    const body = JSON.stringify({
      model: "glm-5.3",
      messages: [],
      stream: true,
    });
    const response = await fetchProviderResponse(chatUrl, {
      method: "post",
      headers: new Headers({ Authorization: "Bearer test-placeholder" }),
      body,
    });
    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({
        id: expect.any(String),
        method: "POST",
        headers: { authorization: "Bearer test-placeholder" },
        body,
        timeoutMs: expect.any(Number),
      }),
    );
    await response.body!.cancel();
    await (
      await fetchProviderResponse(chatUrl, { method: "POST" })
    ).body!.cancel();
    expect(mocks.register).toHaveBeenCalledTimes(1);
  });

  it("原生请求或重定向失败时不回退浏览器重复发送", async () => {
    mocks.start.mockRejectedValue(
      new Error("redirect to private-host/test-key"),
    );
    const failure = await fetchProviderResponse(chatUrl, {
      method: "POST",
    }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "NETWORK", retryable: true });
    expect(String(failure)).not.toContain("private-host");
    expect(JSON.stringify(failure)).not.toContain("test-key");
    expect(browserFetch).not.toHaveBeenCalled();
    expect(mocks.cancel).toHaveBeenCalled();
  });
});

describe("原生分片、HTTP 分类与资源释放", () => {
  it("逐字节 UTF-8 中文和 CRLF 分片仍生成完整 SSE", async () => {
    const source = encoder.encode(
      ': keepalive\r\ndata: {"content":"你好，智普"}\r\n\r\ndata: [DONE]\n\n',
    );
    for (const byte of source)
      mocks.read.mockResolvedValueOnce(packet(Uint8Array.of(byte)));
    const session = await requestStream(
      chatUrl,
      { method: "POST", body: "{}" },
      new AbortController().signal,
    );
    const events: string[] = [];
    for await (const event of sseEvents(session)) events.push(event);
    expect(events).toEqual(['{"content":"你好，智普"}', "[DONE]"]);
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    session.close();
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
  });

  it("HTTP 400 JSON 错误保留本地安全分类与状态", async () => {
    mocks.start.mockResolvedValue({ status: 400, headers: {} });
    mocks.read.mockResolvedValueOnce(
      packet(
        encoder.encode(
          JSON.stringify({
            error: {
              code: "invalid_argument",
              message: "private-key remote-body",
            },
          }),
        ),
        true,
      ),
    );
    const failure = await requestStream(
      chatUrl,
      { method: "POST" },
      new AbortController().signal,
    ).catch((error: unknown) => error);
    expect(failure).toMatchObject({
      code: "INVALID_PARAMETER",
      httpStatus: 400,
      retryable: false,
    });
    expect(JSON.stringify(failure)).not.toContain("private-key");
    expect(JSON.stringify(failure)).not.toContain("remote-body");
    expect(browserFetch).not.toHaveBeenCalled();
    expect(mocks.cancel).toHaveBeenCalled();
  });

  it("直接关闭会话取消原生请求且移除原有信号监听", async () => {
    const controller = new AbortController();
    const response = await fetchProviderResponse(chatUrl, {
      method: "POST",
      signal: controller.signal,
    });
    await response.body!.cancel();
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    controller.abort();
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("EOF 最后一片的内容不会丢失且资源只清理一次", async () => {
    mocks.read.mockResolvedValueOnce(packet(encoder.encode("结束"), true));
    const controller = new AbortController();
    const response = await fetchProviderResponse(chatUrl, {
      method: "POST",
      signal: controller.signal,
    });
    expect(await response.text()).toBe("结束");
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
    controller.abort();
    expect(mocks.cancel).toHaveBeenCalledTimes(1);
  });

  it("读取阶段的原生异常转换 NETWORK，不泄漏敏感异常", async () => {
    mocks.read.mockRejectedValue(new Error("private-token response-body"));
    const response = await fetchProviderResponse(chatUrl, { method: "POST" });
    const failure = await response.text().catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: "NETWORK", retryable: true });
    expect(JSON.stringify(failure)).not.toContain("private-token");
    expect(String(failure)).not.toContain("response-body");
    expect(mocks.cancel).toHaveBeenCalled();
  });
});

describe("原生请求的取消与原有传输超时", () => {
  it("已经取消的信号不会发起原生请求", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchProviderResponse(chatUrl, {
        method: "POST",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: "CANCELLED" });
    expect(mocks.start).not.toHaveBeenCalled();
    expect(browserFetch).not.toHaveBeenCalled();
  });

  it("start 尚未返回时及时取消，迟到的 start 完成后再次清理", async () => {
    const starting = deferred<{
      status: number;
      headers: Record<string, string>;
    }>();
    mocks.start.mockReturnValue(starting.promise);
    const controller = new AbortController();
    const pending = fetchProviderResponse(chatUrl, {
      method: "POST",
      signal: controller.signal,
    });
    const assertion = expect(pending).rejects.toMatchObject({
      code: "CANCELLED",
    });
    const id = mocks.start.mock.calls[0]![0].id;
    controller.abort();
    await assertion;
    const beforeLateStart = mocks.cancel.mock.calls.length;
    expect(beforeLateStart).toBeGreaterThan(0);
    starting.resolve({ status: 200, headers: {} });
    await starting.promise;
    await Promise.resolve();
    expect(mocks.cancel.mock.calls.length).toBeGreaterThan(beforeLateStart);
    expect(mocks.cancel.mock.calls.every(([args]) => args.id === id)).toBe(
      true,
    );
    expect(mocks.read).not.toHaveBeenCalled();
  });

  it("读取未完成时取消能立即结束等待，迟到数据不再交给解析器", async () => {
    const reading = deferred<{ data: string; done: boolean }>();
    mocks.read.mockReturnValue(reading.promise);
    const controller = new AbortController();
    const response = await fetchProviderResponse(chatUrl, {
      method: "POST",
      signal: controller.signal,
    });
    const pending = response.body!.getReader().read();
    const assertion = expect(pending).rejects.toMatchObject({
      code: "CANCELLED",
    });
    await Promise.resolve();
    expect(mocks.read).toHaveBeenCalledTimes(1);
    controller.abort();
    await assertion;
    reading.resolve(packet(encoder.encode("迟到的数据")));
    await reading.promise;
    expect(mocks.cancel).toHaveBeenCalled();
  });

  it("等待原生响应头时首包超时会取消原生请求", async () => {
    vi.useFakeTimers();
    mocks.start.mockReturnValue(new Promise(() => undefined));
    const pending = requestStream(
      chatUrl,
      { method: "POST" },
      new AbortController().signal,
    );
    const assertion = expect(pending).rejects.toMatchObject({
      code: "FIRST_BYTE_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30001);
    await assertion;
    expect(mocks.cancel).toHaveBeenCalled();
  });

  it("响应头成功但没有首片时仍执行首包超时", async () => {
    vi.useFakeTimers();
    mocks.read.mockReturnValue(new Promise(() => undefined));
    const session = await requestStream(
      chatUrl,
      { method: "POST" },
      new AbortController().signal,
    );
    const assertion = expect(session.read()).rejects.toMatchObject({
      code: "FIRST_BYTE_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30001);
    await assertion;
    expect(mocks.cancel).toHaveBeenCalled();
    session.close();
  });

  it("第一片后长时间无后续数据时按空闲超时取消", async () => {
    vi.useFakeTimers();
    mocks.read
      .mockResolvedValueOnce(packet(encoder.encode("data: 开始\n\n")))
      .mockReturnValue(new Promise(() => undefined));
    const session = await requestStream(
      chatUrl,
      { method: "POST" },
      new AbortController().signal,
    );
    await session.read();
    const assertion = expect(session.read()).rejects.toMatchObject({
      code: "IDLE_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30001);
    await assertion;
    expect(mocks.cancel).toHaveBeenCalled();
    session.close();
  });

  it("持续有分片也不能绕过整体超时", async () => {
    vi.useFakeTimers();
    mocks.read
      .mockResolvedValueOnce(packet(encoder.encode("1")))
      .mockResolvedValueOnce(packet(encoder.encode("2")))
      .mockResolvedValueOnce(packet(encoder.encode("3")))
      .mockReturnValue(new Promise(() => undefined));
    const session = await requestStream(
      chatUrl,
      { method: "POST" },
      new AbortController().signal,
      65000,
    );
    await session.read();
    await vi.advanceTimersByTimeAsync(25000);
    await session.read();
    await vi.advanceTimersByTimeAsync(25000);
    await session.read();
    const assertion = expect(session.read()).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(15001);
    await assertion;
    expect(mocks.cancel).toHaveBeenCalled();
    session.close();
  });
});
