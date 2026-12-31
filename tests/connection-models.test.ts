import { afterEach, describe, expect, it, vi } from "vitest";
import { listConnectionModels } from "../src/core/network/models";
import type { AiConnection } from "../src/data/models";

const connection: AiConnection = {
  id: "connection",
  providerType: "openai",
  displayName: "测试连接",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "ref",
  defaultModel: "custom-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json" },
  });
const options = () => ({
  key: "test-key-not-in-url",
  signal: new AbortController().signal,
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("真实模型列表接口", () => {
  it("OpenAI 兼容接口使用授权头，保留服务端模型 ID 并去重", async () => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        data: [
          { id: "provider/custom-model" },
          { id: "model-b" },
          { id: "model-b" },
          { id: "" },
          { id: 123 },
        ],
      }),
    );
    vi.stubGlobal("fetch", fetch);
    await expect(listConnectionModels(connection, options())).resolves.toEqual([
      "model-b",
      "provider/custom-model",
    ]);
    expect(fetch).toHaveBeenCalledWith(
      "https://example.test/v1/models",
      expect.objectContaining({
        method: "GET",
        headers: {
          Accept: "application/json",
          Authorization: "Bearer test-key-not-in-url",
        },
        redirect: "error",
      }),
    );
  });

  it("Anthropic 带原生请求头获取分页模型，不额外产生聊天调用", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          data: [{ id: "custom-claude-a" }],
          has_more: true,
          last_id: "cursor-one",
        }),
      )
      .mockResolvedValueOnce(
        json({ data: [{ id: "custom-claude-b" }], has_more: false }),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(
      listConnectionModels(
        { ...connection, providerType: "anthropic" },
        options(),
      ),
    ).resolves.toEqual(["custom-claude-a", "custom-claude-b"]);
    const urls = fetch.mock.calls.map((call) => call[0] as string);
    expect(urls).toEqual([
      "https://example.test/v1/models?limit=100",
      "https://example.test/v1/models?limit=100&after_id=cursor-one",
    ]);
    expect(fetch.mock.calls[0]![1].headers).toMatchObject({
      "x-api-key": "test-key-not-in-url",
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
    });
    expect(urls.join(" ")).not.toContain("test-key-not-in-url");
  });

  it("Gemini 使用 header 传 Key，翻页并过滤仅用于嵌入的模型", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({
          models: [
            {
              name: "models/chat-model",
              supportedGenerationMethods: ["generateContent"],
            },
            {
              name: "models/embedding-model",
              supportedGenerationMethods: ["embedContent"],
            },
          ],
          nextPageToken: "next/token",
        }),
      )
      .mockResolvedValueOnce(
        json({
          models: [
            {
              name: "models/another-chat",
              supportedGenerationMethods: ["generateContent"],
            },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(
      listConnectionModels(
        { ...connection, providerType: "gemini" },
        options(),
      ),
    ).resolves.toEqual(["another-chat", "chat-model"]);
    expect(fetch.mock.calls[0]![1].headers).toMatchObject({
      "x-goog-api-key": "test-key-not-in-url",
    });
    const second = new URL(fetch.mock.calls[1]![0]);
    expect(second.searchParams.get("pageToken")).toBe("next/token");
    expect(fetch.mock.calls.map((call) => call[0]).join(" ")).not.toContain(
      "test-key-not-in-url",
    );
  });

  it("重复的分页游标终止继续请求，避免无限循环", async () => {
    const fetch = vi
      .fn()
      .mockImplementation(() =>
        Promise.resolve(
          json({
            data: [{ id: "one-model" }],
            has_more: true,
            last_id: "repeated",
          }),
        ),
      );
    vi.stubGlobal("fetch", fetch);
    await expect(
      listConnectionModels(
        { ...connection, providerType: "anthropic" },
        options(),
      ),
    ).resolves.toEqual(["one-model"]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("服务端不提供模型接口时返回安全错误，保留用户原模型设置", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          json({ error: { message: "secret provider details" } }, 404),
        ),
    );
    await expect(
      listConnectionModels(connection, options()),
    ).rejects.toMatchObject({ code: "PROVIDER" });
    expect(connection.defaultModel).toBe("custom-model");
  });

  it("错误响应结构不当作可用模型列表", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(json({ message: "no models" })),
    );
    await expect(
      listConnectionModels(connection, options()),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});
