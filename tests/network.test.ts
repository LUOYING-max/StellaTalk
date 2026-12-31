import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import {
  readJson,
  requestStream,
  sseEvents,
  type ResponseSession,
  validateBaseUrl,
} from "../src/core/network/transport";
import { buildContext } from "../src/core/network/context";
import { AppError, httpError, safeError } from "../src/core/error";
import { getProvider, openAiPayload } from "../src/data/providers";
import { credentials } from "../src/core/security/credentials";
import { db } from "../src/data/db";
import type {
  AiConnection,
  ChatRequest,
  Message,
  ProviderType,
} from "../src/data/models";

const encoder = new TextEncoder();
const request: ChatRequest = {
  model: "test-model",
  messages: [
    { role: "system", content: "你是助手" },
    { role: "user", content: "你好" },
  ],
  temperature: 0,
  maxOutputTokens: 128,
};
function connection(baseUrl = "https://example.test/v1"): AiConnection {
  return {
    id: "connection",
    providerType: "openai",
    displayName: "测试",
    baseUrl,
    apiKeyRef: "ref",
    defaultModel: "model",
    enabled: true,
    requestTimeoutMs: 120000,
    maxRetries: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}
function packetSession(packets: Uint8Array[]): ResponseSession {
  let i = 0;
  return {
    response: new Response(),
    async read() {
      return i < packets.length
        ? { done: false, value: packets[i++]! }
        : { done: true, value: undefined };
    },
    close() {},
  };
}
const message = (
  id: string,
  senderType: Message["senderType"],
  content: string,
  status: Message["status"] = "sent",
): Message => ({
  id,
  conversationId: "chat",
  senderType,
  content,
  status,
  createdAt: 1,
});

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  credentials.lock();
  await db.open();
});
afterEach(async () => {
  credentials.lock();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await db.delete();
});

describe("自动输出容量", () => {
  it.each([
    "https://api.openai.com/v1",
    "https://api.deepseek.com/v1",
    "https://api.moonshot.cn/v1",
    "https://api.minimaxi.com/v1",
  ])("普通聊天不向 %s 发送输出上限", async (base) => {
    await credentials.set("ref", "private-test-key");
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            choices: [{ message: { content: "正常回复" } }],
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    for await (const chunk of getProvider("openai").streamChat(
      connection(base),
      { model: "service-model", temperature: 0.7, messages: request.messages },
      new AbortController().signal,
    ))
      void chunk;
    const [, init] = (
      fetcher.mock.calls as unknown as [string, RequestInit][]
    )[0]!;
    const body = JSON.parse(String(init.body));
    expect(body).not.toHaveProperty("max_tokens");
    expect(body).not.toHaveProperty("max_completion_tokens");
  });

  it("Gemini 普通聊天使用服务端输出默认值", async () => {
    await credentials.set("ref", "private-test-key");
    const fetcher = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: "正常回复" }] } }],
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    for await (const chunk of getProvider("gemini").streamChat(
      { ...connection(), providerType: "gemini" },
      { model: "service-model", temperature: 0.7, messages: request.messages },
      new AbortController().signal,
    ))
      void chunk;
    const [, init] = (
      fetcher.mock.calls as unknown as [string, RequestInit][]
    )[0]!;
    expect(JSON.parse(String(init.body)).generationConfig).not.toHaveProperty(
      "maxOutputTokens",
    );
  });

  it("Anthropic 必填输出参数自动采用模型元数据并复用查询结果", async () => {
    await credentials.set("ref", "private-test-key");
    const target = {
      ...connection("https://automatic-anthropic.example/v1"),
      providerType: "anthropic" as const,
    };
    const fetcher = vi.fn(
      async (_url: string, init: RequestInit) =>
        new Response(
          JSON.stringify(
            init.method === "GET"
              ? { id: "provider-model", max_output_tokens: 262144 }
              : { content: [{ type: "text", text: "正常回复" }] },
          ),
          { headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    for (let turn = 0; turn < 2; turn++) {
      for await (const chunk of getProvider("anthropic").streamChat(
        target,
        {
          model: "provider-model",
          temperature: 0.7,
          messages: request.messages,
        },
        new AbortController().signal,
      ))
        void chunk;
    }
    const metadata = fetcher.mock.calls.filter(
      ([, init]) => init.method === "GET",
    );
    expect(metadata).toHaveLength(1);
    expect(metadata[0]![0]).toBe(`${target.baseUrl}/models/provider-model`);
    expect(metadata[0]![1].headers).toMatchObject({
      "x-api-key": "private-test-key",
    });
    const replies = fetcher.mock.calls.filter(
      ([, init]) => init.method === "POST",
    );
    expect(replies).toHaveLength(2);
    for (const [, init] of replies)
      expect(JSON.parse(String(init.body)).max_tokens).toBe(262144);
  });
});

describe("流传输与安全错误", () => {
  it("限流按照 Retry-After 提示，额度问题不误报为可重试限流", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: "insufficient_quota",
              message: "secret-key-private-body",
            },
          }),
          { status: 429, headers: { "Retry-After": "30" } },
        ),
      ),
    );
    await expect(
      requestStream("https://example.test", {}, new AbortController().signal),
    ).rejects.toMatchObject({ code: "QUOTA_EXCEEDED", retryable: false });
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: "rate_limit_exceeded",
              message: "secret-key-private-body",
            },
          }),
          { status: 429, headers: { "Retry-After": "30" } },
        ),
      ),
    );
    let caught: unknown;
    try {
      await requestStream(
        "https://example.test",
        {},
        new AbortController().signal,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({
      code: "RATE_LIMIT",
      retryable: true,
      retryAfterSeconds: 30,
    });
    expect(safeError(caught).safeMessage).toContain("30 秒");
    expect(JSON.stringify(safeError(caught))).not.toContain("secret-key");
    expect(httpError(402)).toMatchObject({
      code: "QUOTA_EXCEEDED",
      retryable: false,
    });
  });

  it("HTTP 日期重试提示、网关超时与普通参数错误分别分类", () => {
    const now = Date.parse("2026-10-21T00:00:00Z");
    expect(
      httpError(429, [], "Wed, 21 Oct 2026 00:01:00 GMT", now)
        .retryAfterSeconds,
    ).toBe(60);
    expect(httpError(429, [], "invalid").retryAfterSeconds).toBeUndefined();
    expect(httpError(504).code).toBe("TIMEOUT");
    expect(httpError(408).code).toBe("TIMEOUT");
    expect(httpError(422).code).toBe("PROVIDER");
    expect(httpError(400, ["context_length_exceeded"]).code).toBe(
      "CONTEXT_LENGTH",
    );
  });

  it.each([
    [404, "InvalidEndpointOrModel.NotFound", "MODEL_UNAVAILABLE"],
    [404, "InvalidEndpointOrModel.ModelIDAccessDisabled", "MODEL_UNAVAILABLE"],
    [404, "ModelNotOpen", "MODEL_UNAVAILABLE"],
    [400, "InvalidEndpoint.ClosedEndpoint", "MODEL_UNAVAILABLE"],
    [403, "OperationDenied.ServiceNotOpen", "PERMISSION_DENIED"],
    [403, "OperationDenied.PermissionDenied", "PERMISSION_DENIED"],
    [400, "InvalidParameter", "INVALID_PARAMETER"],
    [400, "InvalidParameter.UnsupportedParameter", "INVALID_PARAMETER"],
    [400, "MissingParameter", "INVALID_PARAMETER"],
    [403, "OperationDenied.OverdueSuspended", "QUOTA_EXCEEDED"],
    [403, "OperationDenied.UnpaidSuspended", "QUOTA_EXCEEDED"],
    [403, "OperationDenied.Arrearage", "QUOTA_EXCEEDED"],
    [429, "QuotaExceeded", "QUOTA_EXCEEDED"],
  ])(
    "方舟 HTTP %s 错误 %s 映射本地安全分类",
    async (status, code, expected) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              error: { code, message: "private-key remote-body" },
            }),
            { status },
          ),
        ),
      );
      let caught: unknown;
      try {
        await requestStream(
          "https://ark.cn-beijing.volces.com/api/v3/chat/completions",
          {},
          new AbortController().signal,
        );
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ code: expected, retryable: false });
      expect(JSON.stringify(safeError(caught))).not.toContain("private-key");
      expect(JSON.stringify(safeError(caught))).not.toContain("remote-body");
    },
  );

  it("认证状态优先于远端机器码，未知错误沿用状态分类", () => {
    expect(httpError(401, ["ModelNotOpen"]).code).toBe("AUTHENTICATION");
    expect(httpError(403, ["unknown-provider-code"]).code).toBe(
      "AUTHENTICATION",
    );
    expect(httpError(404, ["unknown-provider-code"]).code).toBe("PROVIDER");
    expect(httpError(400, ["unknown-provider-code"]).code).toBe("PROVIDER");
    expect(
      httpError(403, ["OperationDenied.ServiceNotOpen", "QuotaExceeded"]).code,
    ).toBe("QUOTA_EXCEEDED");
  });

  it("跨 UTF-8、CRLF 网络分片仍准确组合 SSE 多行和结束标记", async () => {
    const source = encoder.encode(
      ': comment\r\ndata: {"content":"你好"}\r\n\r\ndata: line one\ndata: line two\n\ndata: [DONE]\n\n',
    );
    const events: string[] = [];
    for await (const event of sseEvents(
      packetSession([...source].map((byte) => Uint8Array.of(byte))),
    ))
      events.push(event);
    expect(events).toEqual([
      '{"content":"你好"}',
      "line one\nline two",
      "[DONE]",
    ]);
  });

  it("没有最后空行的 SSE 事件也能正常发出", async () => {
    const events: string[] = [];
    for await (const event of sseEvents(
      packetSession([encoder.encode("data: last")]),
    ))
      events.push(event);
    expect(events).toEqual(["last"]);
  });

  it("普通 JSON 响应完整解码，半截 JSON 返回安全格式错误", async () => {
    const bytes = encoder.encode('{"text":"你好"}');
    expect(
      await readJson(packetSession([bytes.slice(0, 10), bytes.slice(10)])),
    ).toEqual({ text: "你好" });
    await expect(
      readJson(packetSession([encoder.encode('{"text":')])),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });

  it("区分认证与额度错误，任何远端错误正文都不进入用户错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response("private-key body", { status: 401 })),
    );
    await expect(
      requestStream("https://example.test", {}, new AbortController().signal),
    ).rejects.toMatchObject({ code: "AUTHENTICATION" });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response("private-key body", { status: 429 })),
    );
    await expect(
      requestStream("https://example.test", {}, new AbortController().signal),
    ).rejects.toMatchObject({ code: "RATE_LIMIT" });
    expect(
      JSON.stringify(safeError(new Error("private-key body"))),
    ).not.toContain("private-key");
  });

  it("用户停止实际取消底层流，而非仅隐藏输出", async () => {
    const cancelled = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (_url: string, init: RequestInit) =>
          new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                init.signal!.addEventListener("abort", () => {
                  cancelled();
                  controller.error(new DOMException("aborted", "AbortError"));
                });
              },
            }),
          ),
      ),
    );
    const controller = new AbortController();
    const session = await requestStream(
      "https://example.test",
      {},
      controller.signal,
    );
    const pending = session.read();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelled).toHaveBeenCalledOnce();
    session.close();
  });

  it("首包超时取消底层请求，错误不会被归为主动停止", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal!.addEventListener("abort", () =>
              reject(new DOMException("aborted", "AbortError")),
            );
          }),
      ),
    );
    const pending = requestStream(
      "https://example.test",
      {},
      new AbortController().signal,
      120000,
    );
    const assertion = expect(pending).rejects.toMatchObject({
      code: "FIRST_BYTE_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30001);
    await assertion;
  });

  it("拒绝带凭据、查询参数或非本机 HTTP 的服务地址", () => {
    expect(validateBaseUrl("https://example.test/v1/")).toBe(
      "https://example.test/v1",
    );
    for (const url of [
      "https://user:password@example.test",
      "https://example.test?key=secret",
      "http://example.test",
    ])
      expect(() => validateBaseUrl(url, true)).toThrow(AppError);
  });
});

describe("上下文预算", () => {
  it("引用快照按预算裁剪，不改变原消息内容，也不撑爆本轮预算", () => {
    const original = {
      ...message("quote", "user", "请分析"),
      replyTo: {
        messageId: "original",
        senderName: "角色",
        content: "引用".repeat(2000),
      },
    };
    const result = buildContext("规则", [original], 100);
    expect(result.at(-1)?.content).toContain("引用消息（角色）");
    expect(result.at(-1)?.content).toContain("请分析");
    expect(result.at(-1)?.content.length).toBeLessThan(100);
    expect(original.content).toBe("请分析");
    expect(original.replyTo.content).toHaveLength(4000);
  });
  it("保留系统提示和最近用户消息，只移除完整旧消息", () => {
    const result = buildContext(
      "系统",
      [
        message("1", "user", "旧".repeat(100)),
        message("2", "assistant", "答".repeat(100)),
        message("3", "user", "最新"),
      ],
      40,
    );
    expect(result).toEqual([
      { role: "system", content: "系统" },
      { role: "user", content: "最新" },
    ]);
  });

  it("失败、取消和未完成助理回复不进入下一次上下文", () => {
    const result = buildContext("规则", [
      message("1", "user", "问题"),
      message("2", "assistant", "部分文本", "failed"),
      message("3", "assistant", "取消残留", "cancelled"),
      message("4", "assistant", "正在生成", "streaming"),
    ]);
    expect(result).toHaveLength(2);
    expect(result[1]?.content).toBe("问题");
  });

  it("系统提示与最新用户本身超过预算时拒绝静默超限", () => {
    expect(() =>
      buildContext("规则", [message("1", "user", "文".repeat(100))], 40),
    ).toThrow(AppError);
  });

  it("群聊后续发言很长时仍保留最近用户的问题", () => {
    const result = buildContext(
      "规则",
      [
        message("1", "user", "本次问题"),
        message("2", "assistant", "答".repeat(100)),
      ],
      40,
    );
    expect(result.map((m) => m.content)).toEqual(["规则", "本次问题"]);
  });
});

describe("Kimi 官方连接兼容", () => {
  it.each([
    ["https://api.moonshot.cn/v1", "kimi-k2.5", true],
    ["https://api.moonshot.ai/v1/", "kimi-k2.6", true],
    ["https://api.moonshot.cn/v1", "kimi-k2-thinking", false],
    ["https://api.moonshot.ai/v1", "moonshot-v1-8k", false],
    ["https://api.moonshot.cn/v1", "kimi-k2.6-custom", false],
    ["https://proxy.example.test/v1", "kimi-k2.6", false],
    ["https://api.moonshot.cn.example.test/v1", "kimi-k2.6", false],
  ])(
    "仅官方可切模式模型在探测关闭思考：%s %s",
    async (base, model, instant) => {
      await credentials.set("ref", "private-test-key");
      const mock = vi.fn(
        async (_url: string, _init: RequestInit) =>
          new Response(
            'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      );
      vi.stubGlobal("fetch", mock);
      const target = { ...connection(base), defaultModel: model };
      expect((await getProvider("openai").testConnection(target)).ok).toBe(
        true,
      );
      const [url, init] = mock.mock.calls[0]!;
      expect(url).toBe(`${base.replace(/\/$/, "")}/chat/completions`);
      expect(init.method).toBe("POST");
      expect(init.headers).toMatchObject({
        Authorization: "Bearer private-test-key",
      });
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({ model, max_tokens: 128, stream: true });
      expect(body.thinking).toEqual(instant ? { type: "disabled" } : undefined);
      if (
        ["api.moonshot.cn", "api.moonshot.ai"].includes(
          new URL(base).hostname,
        ) &&
        /^kimi|thinking|reasoner/i.test(model)
      )
        expect(body.temperature).toBeUndefined();
      expect(body.extra_body).toBeUndefined();
      for await (const chunk of getProvider("openai").streamChat(
        target,
        { ...request, model, maxOutputTokens: 800, temperature: 0.9 },
        new AbortController().signal,
      ))
        void chunk;
      const chatBody = JSON.parse(String(mock.mock.calls[1]![1].body));
      expect(chatBody.max_tokens).toBe(800);
      expect(chatBody.thinking).toBeUndefined();
    },
  );

  it.each(["text/event-stream", "application/json"])(
    "%s 可完成 instant 探测，且不将思考正文混入答案",
    async (contentType) => {
      await credentials.set("ref", "private-test-key");
      const mock = vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        const instant = body.thinking?.type === "disabled";
        const response =
          contentType === "text/event-stream"
            ? `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "private reasoning" }, finish_reason: null }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: instant ? "OK" : "" }, finish_reason: instant ? "stop" : "length" }] })}\n\ndata: [DONE]\n\n`
            : JSON.stringify({
                choices: [
                  {
                    message: {
                      reasoning_content: "private reasoning",
                      content: instant ? "OK" : "",
                    },
                    finish_reason: instant ? "stop" : "length",
                  },
                ],
              });
        return new Response(response, {
          headers: { "Content-Type": contentType },
        });
      });
      vi.stubGlobal("fetch", mock);
      const target = {
        ...connection("https://api.moonshot.cn/v1"),
        defaultModel: "kimi-k2.6",
      };
      expect((await getProvider("openai").testConnection(target)).ok).toBe(
        true,
      );
      expect(mock).toHaveBeenCalledOnce();
    },
  );

  it.each(["text/event-stream", "application/json"])(
    "%s 中只有 reasoning_content 时连接测试失败",
    async (contentType) => {
      await credentials.set("ref", "private-test-key");
      const value = {
        choices: [
          {
            delta: { reasoning_content: "private reasoning" },
            message: { reasoning_content: "private reasoning", content: null },
            finish_reason: "length",
          },
        ],
      };
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async () =>
            new Response(
              contentType === "text/event-stream"
                ? `data: ${JSON.stringify(value)}\n\ndata: [DONE]\n\n`
                : JSON.stringify(value),
              { headers: { "Content-Type": contentType } },
            ),
        ),
      );
      await expect(
        getProvider("openai").testConnection({
          ...connection("https://api.moonshot.cn/v1"),
          defaultModel: "kimi-k2.6",
        }),
      ).rejects.toMatchObject({ code: "EMPTY_RESPONSE" });
    },
  );

  it("退役模型的真实 404 不误报连通，不泄露远端错误正文", async () => {
    await credentials.set("ref", "private-test-key");
    const mock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "model_not_found",
              message: "private-test-key remote-body",
            },
          }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        ),
    );
    vi.stubGlobal("fetch", mock);
    let caught: unknown;
    try {
      await getProvider("openai").testConnection({
        ...connection("https://api.moonshot.cn/v1"),
        defaultModel: "kimi-k2.5",
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(AppError);
    expect(safeError(caught).code).not.toBe("NETWORK");
    expect(JSON.stringify(safeError(caught))).not.toMatch(
      /private-test-key|remote-body/,
    );
    expect(mock).toHaveBeenCalledOnce();
  });
});

describe("六家国内服务兼容参数", () => {
  it.each([
    [
      "https://ark.cn-beijing.volces.com/api/v3",
      "doubao-seed-2-1-pro-260915",
      true,
    ],
    [
      "https://ark.cn-beijing.volces.com/api/v3",
      "doubao-seed-1-6-thinking",
      true,
    ],
    ["https://ark.cn-beijing.volces.com/api/v3", "doubao-seed-1-5-pro", false],
    ["https://ark.cn-beijing.volces.com/api/v3", "ep-custom-model", false],
    ["https://custom-workspace.cn/v1", "doubao-seed-2-1-pro-260915", false],
    ["https://volces.com.example.test/v1", "doubao-seed-2-1-pro-260915", false],
  ])(
    "连接探测仅对已知方舟模型关闭思考：%s / %s",
    async (base, model, disableThinking) => {
      await credentials.set("ref", "private-test-key");
      const mock = vi
        .fn()
        .mockImplementation(
          async () =>
            new Response(
              'data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
              { headers: { "Content-Type": "text/event-stream" } },
            ),
        );
      vi.stubGlobal("fetch", mock);
      const result = await getProvider("openai").testConnection({
        ...connection(base),
        defaultModel: model,
      });
      expect(result.ok).toBe(true);
      expect(result.models).toEqual([model]);
      const body = JSON.parse(String(mock.mock.calls[0]?.[1].body));
      expect(body.max_tokens).toBe(128);
      expect(body.thinking).toEqual(
        disableThinking ? { type: "disabled" } : undefined,
      );
      expect(body.probe).toBeUndefined();
      expect(body.extra_body).toBeUndefined();
      for await (const chunk of getProvider("openai").streamChat(
        connection(base),
        { ...request, model },
        new AbortController().signal,
      ))
        void chunk;
      const chatBody = JSON.parse(String(mock.mock.calls[1]?.[1].body));
      expect(chatBody.thinking).toBeUndefined();
      expect(chatBody.max_tokens).toBe(request.maxOutputTokens);
    },
  );

  it.each([
    ["仅结束标志", "data: [DONE]\n\n"],
    [
      "仅思考并用完输出预算",
      'data: {"choices":[{"delta":{"reasoning_content":"private reasoning"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\ndata: [DONE]\n\n',
    ],
    [
      "仅空白正文",
      'data: {"choices":[{"delta":{"content":"  "},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
    ],
  ])("%s 不得冒报连接成功", async (_label, stream) => {
    await credentials.set("ref", "private-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(stream, {
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );
    await expect(
      getProvider("openai").testConnection(connection()),
    ).rejects.toMatchObject({
      code: "EMPTY_RESPONSE",
    });
  });

  it("普通 JSON 的空正文不因存在用量而误报成功", async () => {
    await credentials.set("ref", "private-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: null,
                  reasoning_content: "private reasoning",
                },
                finish_reason: "length",
              },
            ],
            usage: { prompt_tokens: 4, completion_tokens: 128 },
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    await expect(
      getProvider("openai").testConnection(connection()),
    ).rejects.toMatchObject({
      code: "EMPTY_RESPONSE",
    });
  });

  it.each<ProviderType>(["openai", "anthropic", "gemini"])(
    "%s 的畸形普通 JSON 保留格式错误分类",
    async (providerType) => {
      await credentials.set("ref", "private-test-key");
      const wrongStructure = {
        openai: { choices: [{ message: "wrong-shape" }] },
        anthropic: { content: "wrong-shape" },
        gemini: { candidates: [{ content: { parts: "wrong-shape" } }] },
      };
      for (const body of [null, [], {}, wrongStructure[providerType]]) {
        vi.stubGlobal(
          "fetch",
          vi.fn().mockResolvedValue(
            new Response(JSON.stringify(body), {
              headers: { "Content-Type": "application/json" },
            }),
          ),
        );
        await expect(
          getProvider(providerType).testConnection({
            ...connection(),
            providerType,
          }),
        ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
      }
    },
  );

  it.each<ProviderType>(["openai", "anthropic", "gemini"])(
    "%s 的合法普通 JSON 区分空正文与正常回复",
    async (providerType) => {
      await credentials.set("ref", "private-test-key");
      const replies = {
        openai: [
          { choices: [{ message: { content: "" }, finish_reason: "stop" }] },
          { choices: [{ message: { content: "OK" }, finish_reason: "stop" }] },
        ],
        anthropic: [
          { content: [], usage: { input_tokens: 4, output_tokens: 128 } },
          { content: [{ type: "text", text: "OK" }] },
        ],
        gemini: [
          { candidates: [{ content: { parts: [] }, finishReason: "STOP" }] },
          {
            candidates: [
              { content: { parts: [{ text: "OK" }] }, finishReason: "STOP" },
            ],
          },
        ],
      };
      const mock = vi.fn();
      for (const body of replies[providerType])
        mock.mockResolvedValueOnce(
          new Response(JSON.stringify(body), {
            headers: { "Content-Type": "application/json" },
          }),
        );
      vi.stubGlobal("fetch", mock);
      const target = { ...connection(), providerType };
      await expect(
        getProvider(providerType).testConnection(target),
      ).rejects.toMatchObject({ code: "EMPTY_RESPONSE" });
      await expect(
        getProvider(providerType).testConnection(target),
      ).resolves.toMatchObject({ ok: true });
    },
  );

  it("Gemini 普通 JSON 的安全拦截仍优先于空正文或格式分类", async () => {
    await credentials.set("ref", "private-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            promptFeedback: { blockReason: "SAFETY" },
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    await expect(
      getProvider("gemini").testConnection({
        ...connection(),
        providerType: "gemini",
      }),
    ).rejects.toMatchObject({ code: "PROVIDER" });
  });

  it.each(["text/event-stream", "application/json"])(
    "%s 内的方舟错误仅使用机器码分类",
    async (contentType) => {
      await credentials.set("ref", "private-test-key");
      const body = JSON.stringify({
        error: { code: "ModelNotOpen", message: "private-key remote-body" },
      });
      vi.stubGlobal(
        "fetch",
        vi
          .fn()
          .mockResolvedValue(
            new Response(
              contentType === "text/event-stream" ? `data: ${body}\n\n` : body,
              { headers: { "Content-Type": contentType } },
            ),
          ),
      );
      let caught: unknown;
      try {
        await getProvider("openai").testConnection(connection());
      } catch (error) {
        caught = error;
      }
      expect(caught).toMatchObject({ code: "MODEL_UNAVAILABLE" });
      expect(JSON.stringify(safeError(caught))).not.toContain("private-key");
      expect(JSON.stringify(safeError(caught))).not.toContain("remote-body");
    },
  );

  it.each([
    ["豆包", "https://ark.cn-beijing.volces.com/api/v3", "doubao-seed", true],
    ["GLM", "https://open.bigmodel.cn/api/paas/v4", "glm-5", false],
    ["Kimi", "https://api.moonshot.cn/v1", "kimi-k2.5", false],
    ["DeepSeek", "https://api.deepseek.com", "deepseek-flash", true],
    ["MiniMax", "https://api.minimax.cn/v1", "MiniMax-M3.1", false],
    [
      "Qwen",
      "https://dashscope.aliyuncs.com/compatible-mode/v1",
      "qwen-plus",
      true,
    ],
  ])(
    "%s 按兼容协议发送并消费分片流",
    async (_name, base, model, includeUsage) => {
      await credentials.set("ref", "private-test-key");
      const mock = vi.fn(
        async () =>
          new Response(
            'data: {"choices":[{"delta":{"content":"你好"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":4,"completion_tokens":2}}\n\ndata: [DONE]\n\n',
            { headers: { "Content-Type": "text/event-stream" } },
          ),
      );
      vi.stubGlobal("fetch", mock);
      const chunks = [];
      for await (const chunk of getProvider("openai").streamChat(
        connection(base),
        { ...request, model },
        new AbortController().signal,
      ))
        chunks.push(chunk);
      expect(chunks.map((c) => c.content).join("")).toBe("你好");
      expect(chunks.at(-1)?.usage).toEqual({
        promptTokens: 4,
        completionTokens: 2,
      });
      const [url, init] = mock.mock.calls[0] as unknown as [
        string,
        RequestInit,
      ];
      expect(url).toBe(`${base}/chat/completions`);
      expect(url).not.toContain("private-test-key");
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(Boolean(body.stream_options)).toBe(includeUsage);
      if (model.startsWith("MiniMax-M3")) {
        expect(body.temperature).toBeUndefined();
        expect(body.max_completion_tokens).toBe(128);
        expect(body.max_tokens).toBeUndefined();
      }
      if (model.startsWith("kimi")) expect(body.temperature).toBeUndefined();
    },
  );

  it.each([false, true])(
    "保留 DeepSeek 的缓存命中与未命中计数（流式：%s）",
    async (stream) => {
      await credentials.set("ref", "private-test-key");
      const usage = {
        prompt_tokens: 84,
        completion_tokens: 7,
        prompt_cache_hit_tokens: 0,
        prompt_cache_miss_tokens: 84,
      };
      const content = {
        choices: [
          {
            [stream ? "delta" : "message"]: { content: "你好" },
            finish_reason: "stop",
          },
        ],
      };
      const response = stream
        ? new Response(
            `data: ${JSON.stringify(content)}\n\ndata: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`,
            { headers: { "Content-Type": "text/event-stream" } },
          )
        : Response.json({ ...content, usage });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
      const chunks = [];
      for await (const chunk of getProvider("openai").streamChat(
        connection("https://api.deepseek.com/v1"),
        request,
        new AbortController().signal,
      ))
        chunks.push(chunk);
      expect(chunks.at(-1)?.usage).toEqual({
        promptTokens: 84,
        completionTokens: 7,
        promptCacheHitTokens: 0,
        promptCacheMissTokens: 84,
      });
    },
  );

  it("兼容细分字段，只显示厂商报告的缓存计数", async () => {
    await credentials.set("ref", "private-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        Response.json({
          choices: [{ message: { content: "你好" }, finish_reason: "stop" }],
          usage: {
            prompt_tokens: 20,
            completion_tokens: 3,
            prompt_tokens_details: { cached_tokens: 12 },
          },
        }),
      ),
    );
    const chunks = [];
    for await (const chunk of getProvider("openai").streamChat(
      connection("https://api.deepseek.com/v1"),
      request,
      new AbortController().signal,
    ))
      chunks.push(chunk);
    expect(chunks.at(-1)?.usage).toEqual({
      promptTokens: 20,
      completionTokens: 3,
      promptCacheHitTokens: 12,
    });
  });

  it("GLM 温度夹到 [0,1] 两位，旧 MiniMax 不接受零温度", () => {
    expect(
      openAiPayload("https://open.bigmodel.cn/api/paas/v4", {
        ...request,
        temperature: 1.721,
      }).temperature,
    ).toBe(1);
    expect(
      openAiPayload("https://open.bigmodel.cn/api/paas/v4", {
        ...request,
        temperature: 0.723,
      }).temperature,
    ).toBe(0.72);
    expect(
      openAiPayload("https://api.minimax.io/v1", request).temperature,
    ).toBe(0.01);
    expect(
      openAiPayload("https://custom-workspace.cn/compatible-mode/v1", request)
        .stream_options,
    ).toBeUndefined();
  });

  it("忽略 SSE 媒体类型大小写并兼容字符集参数", async () => {
    await credentials.set("ref", "private-test-key");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            'data: {"choices":[{"delta":{"content":"正常流"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
            { headers: { "Content-Type": "Text/Event-Stream; charset=UTF-8" } },
          ),
        ),
    );
    const chunks = [];
    for await (const chunk of getProvider("openai").streamChat(
      connection(),
      request,
      new AbortController().signal,
    ))
      chunks.push(chunk);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("正常流");
    expect(chunks.at(-1)?.done).toBe(true);
  });

  it("兼容普通响应降级，并把半截 SSE JSON 标记为格式失败", async () => {
    await credentials.set("ref", "private-test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              { message: { content: "普通回答" }, finish_reason: "stop" },
            ],
          }),
          { headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const chunks = [];
    for await (const chunk of getProvider("openai").streamChat(
      connection(),
      request,
      new AbortController().signal,
    ))
      chunks.push(chunk);
    expect(chunks[0]?.content).toBe("普通回答");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response('data: {"choices":\n\n', {
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );
    const consume = async () => {
      for await (const chunk of getProvider("openai").streamChat(
        connection(),
        request,
        new AbortController().signal,
      )) {
        void chunk;
      }
    };
    await expect(consume()).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});

describe("原生协议转换", () => {
  it("Anthropic 转换系统提示、消息、Key 请求头与累计用量", async () => {
    await credentials.set("ref", "private-test-key");
    const mock = vi.fn(
      async () =>
        new Response(
          'data: {"type":"message_start","message":{"usage":{"input_tokens":7,"output_tokens":0}}}\n\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}\n\ndata: {"type":"message_delta","usage":{"output_tokens":3}}\n\ndata: {"type":"message_stop"}\n\n',
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    vi.stubGlobal("fetch", mock);
    const chunks = [];
    for await (const chunk of getProvider("anthropic").streamChat(
      {
        ...connection("https://api.anthropic.com/v1"),
        providerType: "anthropic",
      },
      request,
      new AbortController().signal,
    ))
      chunks.push(chunk);
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(body.system).toBe("你是助手");
    expect(body.messages).toEqual([{ role: "user", content: "你好" }]);
    expect(init.headers).toMatchObject({
      "x-api-key": "private-test-key",
      "anthropic-dangerous-direct-browser-access": "true",
    });
    expect(chunks.map((c) => c.content).join("")).toBe("你好");
    expect(chunks.at(-1)?.usage).toEqual({
      promptTokens: 7,
      completionTokens: 3,
    });
  });

  it("Gemini 把凭据留在头中并映射 systemInstruction 与模型回复角色", async () => {
    await credentials.set("ref", "private-test-key");
    const mock = vi.fn(
      async () =>
        new Response(
          'data: {"candidates":[{"content":{"parts":[{"text":"你好"}]},"finishReason":"STOP"}],"usageMetadata":{"promptTokenCount":7,"candidatesTokenCount":3}}\n\n',
          { headers: { "Content-Type": "text/event-stream" } },
        ),
    );
    vi.stubGlobal("fetch", mock);
    const chunks = [];
    for await (const chunk of getProvider("gemini").streamChat(
      {
        ...connection("https://generativelanguage.googleapis.com/v1beta"),
        providerType: "gemini",
      },
      {
        ...request,
        model: "models/gemini-test",
        messages: [
          ...request.messages,
          { role: "assistant", content: "早上好" },
        ],
      },
      new AbortController().signal,
    ))
      chunks.push(chunk);
    const [url, init] = mock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-test:streamGenerateContent?alt=sse",
    );
    expect(url).not.toContain("private-test-key");
    expect(init.headers).toMatchObject({
      "x-goog-api-key": "private-test-key",
    });
    expect(body.systemInstruction).toEqual({ parts: [{ text: "你是助手" }] });
    expect(body.contents).toEqual([
      { role: "user", parts: [{ text: "你好" }] },
      { role: "model", parts: [{ text: "早上好" }] },
    ]);
    expect(chunks.at(-1)?.usage).toEqual({
      promptTokens: 7,
      completionTokens: 3,
    });
  });
});
