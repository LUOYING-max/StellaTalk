import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { credentials } from "../src/core/security/credentials";
import { db } from "../src/data/db";
import type { AiConnection } from "../src/data/models";
import { getProvider } from "../src/data/providers";

const connection = (baseUrl: string, model = "glm-5.3"): AiConnection => ({
  id: "glm-test",
  providerType: "openai",
  displayName: "GLM test",
  baseUrl,
  apiKeyRef: "glm-key-ref",
  defaultModel: model,
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
});

function mockReply() {
  return new Response(
    [
      { choices: [{ delta: { reasoning_content: "test reasoning" } }] },
      { choices: [{ delta: { content: "OK" }, finish_reason: "stop" }] },
      "[DONE]",
    ]
      .map(
        (event) =>
          `data: ${typeof event === "string" ? event : JSON.stringify(event)}\n\n`,
      )
      .join(""),
    { headers: { "content-type": "text/event-stream" } },
  );
}

beforeEach(async () => {
  vi.stubGlobal("crypto", webcrypto);
  credentials.lock();
  await db.open();
  await credentials.set("glm-key-ref", "glm-local-fake-key");
});

afterEach(async () => {
  credentials.lock();
  vi.unstubAllGlobals();
  await db.delete();
});

describe("GLM-5.3 连接探测", () => {
  it.each([
    "https://open.bigmodel.cn/api/paas/v4",
    "https://open.bigmodel.cn/api/coding/paas/v4",
    "https://api.z.ai/api/paas/v4",
  ])("%s 探测使用轻量思考并留出正文预算", async (baseUrl) => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body).toMatchObject({
        model: "glm-5.3",
        max_tokens: 4096,
        thinking: { type: "enabled" },
        reasoning_effort: "low",
      });
      return mockReply();
    });
    vi.stubGlobal("fetch", fetch);
    await expect(
      getProvider("openai").testConnection(connection(baseUrl)),
    ).resolves.toMatchObject({ ok: true, models: ["glm-5.3"] });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("普通聊天保留用户输出上限和模型默认思考策略", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        expect(body.max_tokens).toBe(2048);
        expect(body.thinking).toBeUndefined();
        expect(body.reasoning_effort).toBeUndefined();
        return mockReply();
      }),
    );
    const chunks = [];
    for await (const chunk of getProvider("openai").streamChat(
      connection("https://open.bigmodel.cn/api/paas/v4"),
      {
        model: "glm-5.3",
        messages: [{ role: "user", content: "Hi" }],
        temperature: 0.7,
        maxOutputTokens: 2048,
      },
      new AbortController().signal,
    ))
      chunks.push(chunk);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("OK");
  });

  it("未知服务不会因为模型同名而接收智谱专用参数", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body));
        expect(body.max_tokens).toBe(128);
        expect(body.thinking).toBeUndefined();
        expect(body.reasoning_effort).toBeUndefined();
        return mockReply();
      }),
    );
    await expect(
      getProvider("openai").testConnection(
        connection("https://example.test/v1"),
      ),
    ).resolves.toMatchObject({ ok: true });
  });
});
