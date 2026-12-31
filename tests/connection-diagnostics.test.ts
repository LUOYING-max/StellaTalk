import { afterEach, describe, expect, it, vi } from "vitest";
import { httpError, safeError } from "../src/core/error";
import { listConnectionModels } from "../src/core/network/models";
import { requestStream } from "../src/core/network/transport";
import {
  connectionModelWarning,
  providerPresets,
} from "../src/data/providers/presets";
import type { AiConnection } from "../src/data/models";

const connection: AiConnection = {
  id: "diagnostic-connection",
  providerType: "openai",
  displayName: "Kimi",
  baseUrl: "https://api.moonshot.cn/v1",
  apiKeyRef: "diagnostic-key-ref",
  defaultModel: "kimi-k2.5",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("连接错误的安全诊断", () => {
  it("Kimi/OpenAI 的 model_not_found 显示模型不可用与实际 HTTP 状态", () => {
    const error = httpError(404, ["model_not_found"]);
    expect(error).toMatchObject({ code: "MODEL_UNAVAILABLE", httpStatus: 404 });
    expect(error.safeMessage).toContain("模型");
    expect(error.safeMessage).toContain("HTTP 404");
  });

  it.each([
    ["permission_denied", "PERMISSION_DENIED"],
    ["permission_error", "PERMISSION_DENIED"],
    ["invalid_api_key", "AUTHENTICATION"],
    ["authentication_error", "AUTHENTICATION"],
    ["UNAUTHENTICATED", "AUTHENTICATION"],
    ["INVALID_ARGUMENT", "INVALID_PARAMETER"],
    ["invalid_request_error", "INVALID_PARAMETER"],
    ["rate_limit_error", "RATE_LIMIT"],
    ["rate_limit_exceeded", "RATE_LIMIT"],
  ])("只将已知机器码 %s 映射为 %s", (code, expected) => {
    expect(httpError(0, [code]).code).toBe(expected);
  });

  it("未知错误保留 HTTP 状态但不回显服务端正文或 URL", () => {
    const error = httpError(400, ["secret-key https://private.invalid body"]);
    expect(error).toMatchObject({ code: "PROVIDER", httpStatus: 400 });
    expect(error.safeMessage).toContain("HTTP 400");
    expect(JSON.stringify(safeError(error))).not.toMatch(
      /secret-key|private\.invalid|body/,
    );
    expect(httpError(0, ["model_not_found"]).httpStatus).toBeUndefined();
    expect(httpError(0).safeMessage).not.toContain("HTTP");
  });

  it.each(["model_not_found", "invalid_api_key", "permission_denied"])(
    "HTTP 200 的模型列表内错误 %s 使用安全分类，不误当成功列表",
    async (code) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              error: { code, message: "private-key remote body" },
              data: [{ id: "untrusted-model" }],
            }),
          ),
        ),
      );
      let error: unknown;
      try {
        await listConnectionModels(connection, {
          key: "test-key",
          signal: new AbortController().signal,
        });
      } catch (cause) {
        error = cause;
      }
      expect(safeError(error).code).toBe(httpError(0, [code]).code);
      expect(safeError(error).httpStatus).toBeUndefined();
      expect(JSON.stringify(safeError(error))).not.toMatch(
        /private-key|remote body/,
      );
    },
  );
});

describe("错误响应与取消的边界", () => {
  it("错误体断流仍保留已收到的 HTTP 错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.error(new TypeError("private details"));
            },
          }),
          { status: 429, headers: { "Retry-After": "12" } },
        ),
      ),
    );
    await expect(
      requestStream("https://example.test", {}, new AbortController().signal),
    ).rejects.toMatchObject({
      code: "RATE_LIMIT",
      httpStatus: 429,
      retryAfterSeconds: 12,
    });
  });

  it("错误体不结束时限时返回 HTTP 分类，整体超时不将其覆盖", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(new ReadableStream({ cancel }), { status: 404 }),
        ),
    );
    const pending = requestStream(
      "https://example.test",
      {},
      new AbortController().signal,
      100,
    );
    const assertion = expect(pending).rejects.toMatchObject({
      code: "PROVIDER",
      httpStatus: 404,
    });
    await vi.advanceTimersByTimeAsync(100);
    await assertion;
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("未给出完整错误体也最多等五秒", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response(new ReadableStream(), { status: 403 })),
    );
    const pending = requestStream(
      "https://example.test",
      {},
      new AbortController().signal,
    );
    const assertion = expect(pending).rejects.toMatchObject({
      code: "AUTHENTICATION",
      httpStatus: 403,
    });
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("用户取消错误体读取仍显示已取消", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(new Response(new ReadableStream(), { status: 404 })),
    );
    const controller = new AbortController();
    const pending = requestStream(
      "https://example.test",
      {},
      controller.signal,
    );
    const assertion = expect(pending).rejects.toMatchObject({
      code: "CANCELLED",
    });
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("正常响应首字节无数据按首包超时分类", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new ReadableStream())),
    );
    const session = await requestStream(
      "https://example.test",
      {},
      new AbortController().signal,
    );
    const assertion = expect(session.read()).rejects.toMatchObject({
      code: "FIRST_BYTE_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30000);
    await assertion;
    session.close();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("收到正文后断流按空闲超时分类，保留已读正文", async () => {
    vi.useFakeTimers();
    const bytes = new TextEncoder().encode("partial reply");
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(bytes);
            },
          }),
        ),
      ),
    );
    const session = await requestStream(
      "https://example.test",
      {},
      new AbortController().signal,
    );
    expect((await session.read()).value).toEqual(bytes);
    const assertion = expect(session.read()).rejects.toMatchObject({
      code: "IDLE_TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(30000);
    await assertion;
    session.close();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Kimi 退役模型提示", () => {
  it("新快捷连接推荐在役模型，旧配置仅提示不修改", () => {
    expect(providerPresets.find((preset) => preset.id === "kimi")?.model).toBe(
      "kimi-k2.6",
    );
    expect(connectionModelWarning(connection)).toContain("2026 年 8 月 31 日");
    expect(connection.defaultModel).toBe("kimi-k2.5");
    expect(
      connectionModelWarning({
        ...connection,
        baseUrl: "https://api.moonshot.ai/v1",
      }),
    ).toContain("kimi-k2.6");
  });

  it.each([
    { baseUrl: "https://api.moonshot.cn.attacker.test/v1" },
    { baseUrl: "https://proxy.example/v1" },
    { baseUrl: "invalid" },
    { defaultModel: "kimi-k2.6" },
    { providerType: "anthropic" as const },
  ])("其他服务、协议或模型不套用 Kimi 官方退役提示 %j", (override) => {
    expect(
      connectionModelWarning({ ...connection, ...override }),
    ).toBeUndefined();
  });
});
