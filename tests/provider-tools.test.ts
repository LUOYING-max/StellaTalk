import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getProvider } from "../src/data/providers";
import type {
  AiConnection,
  ChatRequest,
  CompletionChunk,
  ProviderType,
  ToolCall,
} from "../src/data/models";

vi.mock("../src/core/security/credentials", () => ({
  credentials: { has: () => true, get: () => "local-fake-key" },
}));

const request: ChatRequest = {
  model: "tool-model",
  messages: [{ role: "user", content: "What is the weather in Paris?" }],
  temperature: 0.4,
  maxOutputTokens: 512,
  tools: [
    {
      name: "get_weather",
      description: "Get current weather",
      parameters: {
        type: "object",
        properties: { city: { type: "string" } },
        required: ["city"],
      },
    },
  ],
  toolChoice: "auto",
};
const connection = (type: ProviderType): AiConnection => ({
  id: "tools",
  providerType: type,
  displayName: "Tools",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "test-key",
  defaultModel: "tool-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
});
function json(value: unknown) {
  return new Response(JSON.stringify(value), {
    headers: { "Content-Type": "application/json" },
  });
}
function sse(...values: unknown[]) {
  return new Response(
    values
      .map(
        (value) =>
          `data: ${typeof value === "string" ? value : JSON.stringify(value)}\n\n`,
      )
      .join(""),
    {
      headers: { "Content-Type": "text/event-stream" },
    },
  );
}
function delta(value: unknown, finishReason: string | null = null) {
  return { choices: [{ index: 0, delta: value, finish_reason: finishReason }] };
}
async function collect(type: ProviderType, input = request) {
  const chunks: CompletionChunk[] = [];
  for await (const chunk of getProvider(type).streamChat(
    connection(type),
    input,
    new AbortController().signal,
  ))
    chunks.push(chunk);
  return chunks;
}
function payload() {
  return JSON.parse(String(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.body));
}
function continuation(calls: ToolCall[], chunk?: CompletionChunk): ChatRequest {
  return {
    ...request,
    messages: [
      ...request.messages,
      {
        role: "assistant",
        content: "",
        toolCalls: calls,
        ...(chunk?.providerMetadata
          ? { providerMetadata: chunk.providerMetadata }
          : {}),
      },
      ...calls.map((call) => ({
        role: "tool" as const,
        content: "21 degrees",
        toolCallId: call.id,
      })),
    ],
  };
}
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => vi.unstubAllGlobals());

describe("normalized provider tool calling", () => {
  it("assembles fragmented parallel OpenAI calls, emitting executable calls only after completion", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      sse(
        delta({ reasoning_content: "Check the weather first." }),
        delta({
          tool_calls: [
            {
              index: 1,
              id: "call-b",
              type: "function",
              function: { name: "get_weather", arguments: '{"city":"Rome"}' },
            },
          ],
        }),
        delta({
          tool_calls: [
            {
              index: 0,
              id: "call-a",
              type: "function",
              function: { name: "get_", arguments: '{"ci' },
            },
          ],
        }),
        delta({
          tool_calls: [
            {
              index: 0,
              function: { name: "weather", arguments: 'ty":"Paris"}' },
            },
          ],
        }),
        delta({}, "tool_calls"),
        { choices: [], usage: { prompt_tokens: 20, completion_tokens: 8 } },
        "[DONE]",
      ),
    );
    const chunks = await collect("openai");
    expect(chunks.filter((chunk) => chunk.toolCalls)).toHaveLength(1);
    expect(chunks.at(-1)).toMatchObject({
      done: true,
      usage: { promptTokens: 20, completionTokens: 8 },
      toolCalls: [
        { id: "call-a", name: "get_weather", arguments: '{"city":"Paris"}' },
        { id: "call-b", name: "get_weather", arguments: '{"city":"Rome"}' },
      ],
    });
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("");
    expect(chunks.map((chunk) => chunk.reasoningContent ?? "").join("")).toBe(
      "Check the weather first.",
    );
    expect(payload().tools[0]).toEqual({
      type: "function",
      function: request.tools![0],
    });

    vi.mocked(fetch).mockResolvedValueOnce(
      json({
        choices: [
          { message: { content: "Paris is warm." }, finish_reason: "stop" },
        ],
      }),
    );
    const next = continuation(chunks.at(-1)!.toolCalls!);
    next.messages[1]!.reasoningContent = "Check the weather first.";
    await collect("openai", next);
    expect(payload().messages[1]).toEqual({
      role: "assistant",
      content: null,
      reasoning_content: "Check the weather first.",
      tool_calls: [
        {
          id: "call-a",
          type: "function",
          function: { name: "get_weather", arguments: '{"city":"Paris"}' },
        },
        {
          id: "call-b",
          type: "function",
          function: { name: "get_weather", arguments: '{"city":"Rome"}' },
        },
      ],
    });
    expect(payload().messages[2]).toEqual({
      role: "tool",
      content: "21 degrees",
      tool_call_id: "call-a",
    });
    expect(JSON.stringify(payload())).not.toContain("toolCalls");
  });

  it("assembles Anthropic JSON deltas and returns signed thinking for native continuation", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      sse(
        {
          type: "message_start",
          message: { usage: { input_tokens: 12, output_tokens: 0 } },
        },
        {
          type: "content_block_start",
          index: 0,
          content_block: { type: "thinking", thinking: "" },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "thinking_delta", thinking: "Check weather." },
        },
        {
          type: "content_block_delta",
          index: 0,
          delta: { type: "signature_delta", signature: "signed-thinking" },
        },
        { type: "content_block_stop", index: 0 },
        {
          type: "content_block_start",
          index: 1,
          content_block: {
            type: "tool_use",
            id: "use-a",
            name: "get_weather",
            input: {},
          },
        },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '{"city":' },
        },
        {
          type: "content_block_delta",
          index: 1,
          delta: { type: "input_json_delta", partial_json: '"Paris"}' },
        },
        { type: "content_block_stop", index: 1 },
        {
          type: "message_delta",
          delta: { stop_reason: "tool_use" },
          usage: { output_tokens: 7 },
        },
        { type: "message_stop" },
      ),
    );
    const chunks = await collect("anthropic");
    const final = chunks.at(-1)!;
    expect(final).toMatchObject({
      done: true,
      toolCalls: [
        { id: "use-a", name: "get_weather", arguments: '{"city":"Paris"}' },
      ],
    });
    expect(final.providerMetadata?.anthropicThinking).toEqual([
      {
        type: "thinking",
        thinking: "Check weather.",
        signature: "signed-thinking",
      },
    ]);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("");
    expect(payload().tools[0]).toEqual({
      name: "get_weather",
      description: "Get current weather",
      input_schema: request.tools![0]!.parameters,
    });

    vi.mocked(fetch).mockResolvedValueOnce(
      json({ content: [{ type: "text", text: "It is warm." }] }),
    );
    await collect("anthropic", continuation(final.toolCalls!, final));
    expect(payload().messages[1].content).toEqual([
      {
        type: "thinking",
        thinking: "Check weather.",
        signature: "signed-thinking",
      },
      {
        type: "tool_use",
        id: "use-a",
        name: "get_weather",
        input: { city: "Paris" },
      },
    ]);
    expect(payload().messages[2]).toEqual({
      role: "user",
      content: [
        { type: "tool_result", tool_use_id: "use-a", content: "21 degrees" },
      ],
    });
  });

  it("preserves Gemini function IDs and thought signatures without displaying reasoning", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      sse({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: "Need weather.",
                  thought: true,
                  thoughtSignature: "thought-token",
                },
                {
                  functionCall: {
                    id: "native-a",
                    name: "get_weather",
                    args: { city: "Paris" },
                  },
                  thoughtSignature: "call-signature",
                },
              ],
            },
            finishReason: "STOP",
          },
        ],
      }),
    );
    const chunks = await collect("gemini"),
      final = chunks.at(-1)!;
    expect(final.toolCalls).toEqual([
      {
        id: "native-a",
        name: "get_weather",
        arguments: '{"city":"Paris"}',
        thoughtSignature: "call-signature",
        providerMetadata: { geminiId: "native-a" },
      },
    ]);
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("");
    expect(chunks.map((chunk) => chunk.reasoningContent ?? "").join("")).toBe(
      "Need weather.",
    );
    vi.mocked(fetch).mockResolvedValueOnce(
      json({
        candidates: [
          { content: { parts: [{ text: "Warm." }] }, finishReason: "STOP" },
        ],
      }),
    );
    await collect("gemini", continuation(final.toolCalls!, final));
    expect(payload().contents[1].parts).toEqual([
      {
        text: "Need weather.",
        thought: true,
        thoughtSignature: "thought-token",
      },
      {
        functionCall: {
          id: "native-a",
          name: "get_weather",
          args: { city: "Paris" },
        },
        thoughtSignature: "call-signature",
      },
    ]);
    expect(payload().contents[2]).toEqual({
      role: "user",
      parts: [
        {
          functionResponse: {
            id: "native-a",
            name: "get_weather",
            response: { result: "21 degrees" },
          },
        },
      ],
    });
  });

  it("uses normalized IDs internally when Gemini omits IDs and never fabricates native IDs", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      json({
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: "get_weather",
                    args: { city: "Paris" },
                  },
                  thoughtSignature: "sig",
                },
              ],
            },
            finishReason: "STOP",
          },
        ],
      }),
    );
    const final = (await collect("gemini")).at(-1)!;
    expect(final.toolCalls![0]!.id).toMatch(/^gemini_/);
    vi.mocked(fetch).mockResolvedValueOnce(
      json({
        candidates: [
          { content: { parts: [{ text: "Warm." }] }, finishReason: "STOP" },
        ],
      }),
    );
    await collect("gemini", continuation(final.toolCalls!, final));
    expect(payload().contents[1].parts[0].functionCall).toEqual({
      name: "get_weather",
      args: { city: "Paris" },
    });
    expect(payload().contents[2].parts[0].functionResponse).not.toHaveProperty(
      "id",
    );
  });

  it("groups parallel tool results into a single native Anthropic or Gemini response turn", async () => {
    const calls = [
      { id: "a", name: "get_weather", arguments: '{"city":"Paris"}' },
      { id: "b", name: "get_weather", arguments: '{"city":"Rome"}' },
    ];
    vi.mocked(fetch).mockResolvedValueOnce(
      json({ content: [{ type: "text", text: "Both are warm." }] }),
    );
    await collect("anthropic", continuation(calls));
    expect(payload().messages).toHaveLength(3);
    expect(payload().messages[2].content).toHaveLength(2);
    vi.mocked(fetch).mockResolvedValueOnce(
      json({
        candidates: [
          {
            content: { parts: [{ text: "Both are warm." }] },
            finishReason: "STOP",
          },
        ],
      }),
    );
    await collect("gemini", continuation(calls));
    expect(payload().contents).toHaveLength(3);
    expect(payload().contents[2].parts).toHaveLength(2);
  });

  it.each([
    [
      "openai",
      {
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "a",
                  type: "function",
                  function: {
                    name: "get_weather",
                    arguments: '{"city":"Paris"}',
                  },
                },
              ],
            },
            finish_reason: "tool_calls",
          },
        ],
      },
    ],
    [
      "anthropic",
      {
        content: [
          {
            type: "tool_use",
            id: "a",
            name: "get_weather",
            input: { city: "Paris" },
          },
        ],
        stop_reason: "tool_use",
      },
    ],
    [
      "gemini",
      {
        candidates: [
          {
            content: {
              parts: [
                {
                  functionCall: {
                    name: "get_weather",
                    args: { city: "Paris" },
                  },
                },
              ],
            },
            finishReason: "STOP",
          },
        ],
      },
    ],
  ] as const)(
    "accepts %s nonstreaming tool-only responses",
    async (provider, response) => {
      vi.mocked(fetch).mockResolvedValueOnce(json(response));
      const chunks = await collect(provider);
      expect(chunks).toHaveLength(1);
      expect(chunks[0]).toMatchObject({
        done: true,
        content: "",
        toolCalls: [{ name: "get_weather", arguments: '{"city":"Paris"}' }],
      });
    },
  );

  it.each([
    [
      "openai",
      {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [
                { id: "a", function: { name: "get_weather", arguments: "{}" } },
              ],
            },
            finish_reason: "length",
          },
        ],
      },
    ],
    [
      "anthropic",
      {
        content: [
          { type: "tool_use", id: "a", name: "get_weather", input: {} },
        ],
        stop_reason: "max_tokens",
      },
    ],
    [
      "gemini",
      {
        candidates: [
          {
            content: {
              parts: [{ functionCall: { name: "get_weather", args: {} } }],
            },
            finishReason: "MAX_TOKENS",
          },
        ],
      },
    ],
  ] as const)(
    "rejects truncated %s tool calls even when their partial arguments parse",
    async (provider, response) => {
      vi.mocked(fetch).mockResolvedValueOnce(json(response));
      await expect(collect(provider)).rejects.toMatchObject({
        code: "INVALID_RESPONSE",
      });
    },
  );

  it("does not expose calls from an interrupted stream and rejects malformed function arguments", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      sse(
        delta({
          tool_calls: [
            {
              index: 0,
              id: "a",
              function: { name: "get_weather", arguments: "{}" },
            },
          ],
        }),
      ),
    );
    await expect(collect("openai")).rejects.toMatchObject({ code: "NETWORK" });
    vi.mocked(fetch).mockResolvedValueOnce(
      sse(
        delta({
          tool_calls: [
            {
              index: 0,
              id: "a",
              function: { name: "get_weather", arguments: '{"city":' },
            },
          ],
        }),
        delta({}, "tool_calls"),
        "[DONE]",
      ),
    );
    await expect(collect("openai")).rejects.toMatchObject({
      code: "INVALID_RESPONSE",
    });
  });

  it("rejects unsolicited tool calls in ordinary chat or after tools are disabled", async () => {
    const answer = {
      choices: [
        {
          message: {
            content: "",
            tool_calls: [
              { id: "a", function: { name: "get_weather", arguments: "{}" } },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
    };
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    await expect(
      collect("openai", { ...request, tools: undefined }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
    vi.mocked(fetch).mockResolvedValueOnce(json(answer));
    await expect(
      collect("openai", { ...request, toolChoice: "none" }),
    ).rejects.toMatchObject({ code: "INVALID_RESPONSE" });
  });
});
