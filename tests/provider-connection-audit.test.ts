import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { credentials } from "../src/core/security/credentials";
import { db } from "../src/data/db";
import type { AiConnection, ChatRequest } from "../src/data/models";
import { getProvider } from "../src/data/providers";
import {
  providerPresets,
  type ProviderPreset,
} from "../src/data/providers/presets";

// All fixtures use a local fake credential. These tests never contact a provider.
const fakeKey = "audit-local-fake-credential";
const normalRequest: Omit<ChatRequest, "model"> = {
  messages: [
    { role: "system", content: "你是一位简洁的助手。" },
    { role: "user", content: "你好。" },
    { role: "assistant", content: "你好！" },
    { role: "user", content: "请回复连接正常。" },
  ],
  temperature: 0.7,
  maxOutputTokens: 2048,
};

function connection(preset: ProviderPreset): AiConnection {
  return {
    id: `audit-${preset.id}`,
    providerType: preset.type,
    displayName: preset.name,
    baseUrl: preset.url,
    defaultModel: preset.model,
    apiKeyRef: "audit-key-ref",
    enabled: true,
    requestTimeoutMs: 120000,
    maxRetries: 0,
    createdAt: 1,
    updatedAt: 1,
  };
}

function stream(...events: (Record<string, unknown> | string)[]): Response {
  return new Response(
    events
      .map((event) =>
        typeof event === "string"
          ? `data: ${event}\n\n`
          : `data: ${JSON.stringify(event)}\n\n`,
      )
      .join(""),
    { headers: { "Content-Type": "text/event-stream; charset=utf-8" } },
  );
}

function openAiDelta(
  delta: Record<string, unknown>,
  finishReason: string | null = null,
): Record<string, unknown> {
  return {
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function reply(preset: ProviderPreset, text: string): Response {
  switch (preset.id) {
    case "doubao":
      return stream(
        {
          ...openAiDelta({ role: "assistant", content: "" }),
          model: preset.model,
        },
        openAiDelta({ content: text }),
        openAiDelta({}, "stop"),
        { choices: [], usage: { prompt_tokens: 7, completion_tokens: 2 } },
        "[DONE]",
      );
    case "glm":
      return stream(
        openAiDelta({ role: "assistant" }),
        openAiDelta({ content: text.slice(0, 1) }),
        {
          ...openAiDelta({ content: text.slice(1) }, "stop"),
          usage: { prompt_tokens: 7, completion_tokens: 2 },
        },
        "[DONE]",
      );
    case "kimi":
      return stream(
        openAiDelta({ reasoning_content: "internal reasoning" }),
        openAiDelta({ content: text }),
        {
          ...openAiDelta({}, "stop"),
          usage: { prompt_tokens: 7, completion_tokens: 2 },
        },
        "[DONE]",
      );
    case "deepseek":
      return stream(
        openAiDelta({ role: "assistant", content: "" }),
        openAiDelta({ content: text }),
        {
          ...openAiDelta({}, "stop"),
          usage: {
            prompt_tokens: 7,
            completion_tokens: 2,
            prompt_cache_hit_tokens: 0,
          },
        },
        "[DONE]",
      );
    case "minimax":
      return stream(
        openAiDelta({ reasoning_content: "internal reasoning" }),
        openAiDelta({ content: text }),
        {
          ...openAiDelta({}, "stop"),
          usage: { prompt_tokens: 7, completion_tokens: 2 },
        },
        "[DONE]",
      );
    case "qwen":
      return stream(
        {
          ...openAiDelta({ role: "assistant", content: "" }),
          object: "chat.completion.chunk",
        },
        openAiDelta({ content: text }),
        openAiDelta({}, "stop"),
        {
          choices: [],
          usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 9 },
        },
        "[DONE]",
      );
    case "anthropic":
      return stream(
        {
          type: "message_start",
          message: {
            role: "assistant",
            content: [],
            usage: { input_tokens: 7, output_tokens: 0 },
          },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "text", text: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "message_delta",
          delta: { stop_reason: "end_turn", stop_sequence: null },
          usage: { output_tokens: 2 },
        },
        { type: "message_stop" },
      );
    case "gemini":
      return stream(
        {
          candidates: [
            { content: { role: "model", parts: [{ text: text.slice(0, 1) }] } },
          ],
        },
        {
          candidates: [
            {
              content: { role: "model", parts: [{ text: text.slice(1) }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 7,
            candidatesTokenCount: 2,
            totalTokenCount: 9,
          },
        },
      );
    default:
      return stream(
        {
          ...openAiDelta({ role: "assistant", content: "" }),
          object: "chat.completion.chunk",
        },
        openAiDelta({ content: text }),
        openAiDelta({}, "stop"),
        { choices: [], usage: { prompt_tokens: 7, completion_tokens: 2 } },
        "[DONE]",
      );
  }
}

function checkRequest(
  preset: ProviderPreset,
  target: string | URL | Request,
  init: RequestInit | undefined,
): Record<string, unknown> {
  const url = String(target);
  const headers = new Headers(init?.headers);
  expect(init?.method).toBe("POST");
  expect(headers.get("Content-Type")).toBe("application/json");
  expect(url).not.toContain(fakeKey);
  expect(String(init?.body)).not.toContain(fakeKey);
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
  if (preset.type === "openai") {
    expect(url).toBe(`${preset.url}/chat/completions`);
    expect(headers.get("Authorization")).toBe(`Bearer ${fakeKey}`);
    expect(headers.has("x-api-key")).toBe(false);
    expect(headers.has("x-goog-api-key")).toBe(false);
    expect(body.model).toBe(preset.model);
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual(
      ["doubao", "deepseek", "qwen", "openai"].includes(preset.id)
        ? { include_usage: true }
        : undefined,
    );
  } else if (preset.type === "anthropic") {
    expect(url).toBe(`${preset.url}/messages`);
    expect(headers.get("x-api-key")).toBe(fakeKey);
    expect(headers.get("anthropic-version")).toBe("2023-06-01");
    expect(headers.get("anthropic-dangerous-direct-browser-access")).toBe(
      "true",
    );
    expect(headers.has("Authorization")).toBe(false);
    expect(body.model).toBe(preset.model);
    expect(body.stream).toBe(true);
  } else {
    expect(url).toBe(
      `${preset.url}/models/${encodeURIComponent(preset.model)}:streamGenerateContent?alt=sse`,
    );
    expect(headers.get("x-goog-api-key")).toBe(fakeKey);
    expect(headers.has("Authorization")).toBe(false);
    expect(headers.has("x-api-key")).toBe(false);
    expect(new URL(url).searchParams.has("key")).toBe(false);
  }
  return body;
}

function checkProbe(
  preset: ProviderPreset,
  body: Record<string, unknown>,
): void {
  expect(body.probe).toBeUndefined();
  expect(body.extra_body).toBeUndefined();
  if (preset.type === "gemini") {
    expect(body.generationConfig).toMatchObject({
      temperature: 0,
      maxOutputTokens: 128,
      thinkingConfig: { thinkingBudget: 0 },
    });
    expect(body.contents).toEqual([
      { role: "user", parts: [{ text: "Reply with OK." }] },
    ]);
    return;
  }
  expect(body.messages).toEqual([{ role: "user", content: "Reply with OK." }]);
  if (preset.id === "minimax") {
    // M2.5 cannot disable thinking; its total output budget includes reasoning.
    expect(body.max_completion_tokens).toBeGreaterThanOrEqual(4096);
    expect(body.max_tokens).toBeUndefined();
    expect(body.reasoning_split).toBe(true);
    expect(body.thinking).toBeUndefined();
    expect(body.temperature).toBe(0.01);
  } else if (preset.id === "kimi") {
    expect(body.temperature).toBeUndefined();
    if (/^kimi-k2\.(?:5|6)$/i.test(preset.model)) {
      expect(body.thinking).toEqual({ type: "disabled" });
      expect(body.temperature).toBeUndefined();
      expect(body.max_tokens).toBe(128);
    } else {
      // New K3 presets may require thinking; retain an adequate probe budget.
      expect(body.max_tokens).toBeGreaterThanOrEqual(4096);
    }
  } else {
    expect(body.max_tokens).toBe(128);
    expect(body.temperature).toBe(0);
    if (["doubao", "glm"].includes(preset.id))
      expect(body.thinking).toEqual({ type: "disabled" });
  }
}

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  credentials.lock();
  await db.open();
  await credentials.set("audit-key-ref", fakeKey);
});

afterEach(async () => {
  credentials.lock();
  vi.unstubAllGlobals();
  await db.delete();
});

describe("九家官方预设连接协议矩阵", () => {
  it.each<[string, boolean]>([
    ["deepseek-v4-flash", true],
    ["deepseek-v4-flash-vision-exp", true],
    ["deepseek-v4-vision-exp", false],
  ])("DeepSeek 模型 %s 精确匹配官方思考开关能力", async (model, supported) => {
    const preset = {
      ...providerPresets.find((entry) => entry.id === "deepseek")!,
      model,
    };
    const mock = vi.fn(
      async (target: string | URL | Request, init?: RequestInit) => {
        const body = checkRequest(preset, target, init);
        expect(body.thinking).toEqual(
          supported ? { type: "disabled" } : undefined,
        );
        expect(body.max_tokens).toBe(128);
        return reply(preset, "OK");
      },
    );
    vi.stubGlobal("fetch", mock);
    await expect(
      getProvider(preset.type).testConnection(connection(preset)),
    ).resolves.toMatchObject({ ok: true });
  });

  it("保留十个可编辑预设及现有非空配置", () => {
    expect(providerPresets.map((preset) => preset.id)).toEqual([
      "doubao",
      "glm",
      "kimi",
      "deepseek",
      "minimax",
      "qwen",
      "openai",
      "anthropic",
      "gemini",
      "grok",
    ]);
    for (const preset of providerPresets) {
      expect(preset.model.trim()).not.toBe("");
      expect(new URL(preset.url).protocol).toBe("https:");
    }
  });

  it.each(providerPresets)("$name 使用对应探测参数取得正文", async (preset) => {
    const saved = connection(preset);
    const snapshot = structuredClone(saved);
    const mock = vi.fn(
      async (target: string | URL | Request, init?: RequestInit) => {
        const body = checkRequest(preset, target, init);
        checkProbe(preset, body);
        return reply(preset, "OK");
      },
    );
    vi.stubGlobal("fetch", mock);
    await expect(
      getProvider(preset.type).testConnection(saved),
    ).resolves.toMatchObject({
      ok: true,
      models: [preset.model],
    });
    expect(mock).toHaveBeenCalledTimes(1);
    expect(saved).toEqual(snapshot);
  });

  it.each(providerPresets)(
    "$name 正常聊天保留用户请求参数并解析原生分片",
    async (preset) => {
      const saved = connection(preset);
      const snapshot = structuredClone(saved);
      const mock = vi.fn(
        async (target: string | URL | Request, init?: RequestInit) => {
          const body = checkRequest(preset, target, init);
          expect(body.thinking).toBeUndefined();
          expect(body.reasoning_split).toBeUndefined();
          if (preset.type === "gemini") {
            expect(body.generationConfig).toEqual({
              temperature: 0.7,
              maxOutputTokens: 2048,
            });
            expect(body.systemInstruction).toEqual({
              parts: [{ text: normalRequest.messages[0]!.content }],
            });
            expect(body.contents).toEqual([
              { role: "user", parts: [{ text: "你好。" }] },
              { role: "model", parts: [{ text: "你好！" }] },
              { role: "user", parts: [{ text: "请回复连接正常。" }] },
            ]);
          } else {
            expect(body.max_tokens ?? body.max_completion_tokens).toBe(2048);
            if (preset.id !== "kimi") expect(body.temperature).toBe(0.7);
            if (preset.type === "anthropic") {
              expect(body.system).toBe(normalRequest.messages[0]!.content);
              expect(body.messages).toEqual(normalRequest.messages.slice(1));
            } else expect(body.messages).toEqual(normalRequest.messages);
          }
          return reply(preset, "连接正常");
        },
      );
      vi.stubGlobal("fetch", mock);
      const chunks = [];
      for await (const chunk of getProvider(preset.type).streamChat(
        saved,
        { ...normalRequest, model: preset.model },
        new AbortController().signal,
      ))
        chunks.push(chunk);
      expect(chunks.map((chunk) => chunk.content).join("")).toBe("连接正常");
      expect(chunks.at(-1)).toMatchObject({
        done: true,
        usage: { promptTokens: 7, completionTokens: 2 },
      });
      expect(saved).toEqual(snapshot);
    },
  );

  it.each(["glm", "minimax"])(
    "%s 仅返回推理且耗尽预算仍不能冒报连接成功",
    async (id) => {
      const preset = providerPresets.find((entry) => entry.id === id)!;
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          stream(
            openAiDelta({ reasoning_content: "reasoning without an answer" }),
            openAiDelta({}, "length"),
            "[DONE]",
          ),
        ),
      );
      await expect(
        getProvider(preset.type).testConnection(connection(preset)),
      ).rejects.toMatchObject({ code: "EMPTY_RESPONSE" });
    },
  );

  it("Gemini 合法 MAX_TOKENS 空正文不能冒报成功", async () => {
    const preset = providerPresets.find((entry) => entry.id === "gemini")!;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        stream({
          candidates: [{ finishReason: "MAX_TOKENS" }],
          usageMetadata: {
            promptTokenCount: 7,
            thoughtsTokenCount: 128,
            totalTokenCount: 135,
          },
        }),
      ),
    );
    await expect(
      getProvider(preset.type).testConnection(connection(preset)),
    ).rejects.toMatchObject({ code: "EMPTY_RESPONSE" });
  });
});
