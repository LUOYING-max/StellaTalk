import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  runAgent,
  type AgentRunOptions,
  type RuntimeTool,
} from "../src/core/agent/runtime";
import {
  confirmToolExecution,
  isToolConfirmationPending,
  requestToolConfirmation,
} from "../src/core/agent/confirmation";
import { validateRecord } from "../src/data/repositories/validation";
import { AppError } from "../src/core/error";
import type {
  ChatRequest,
  CompletionChunk,
  ToolCall,
  ToolExecution,
} from "../src/data/models";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}
const controllers: AbortController[] = [];
function controller() {
  const value = new AbortController();
  controllers.push(value);
  return value;
}
const call = (
  id = "call-a",
  args = '{"query":"weather"}',
  name = "lookup",
): ToolCall => ({ id, name, arguments: args });
const response = (...calls: ToolCall[]): CompletionChunk[] => [
  {
    content: "",
    toolCalls: calls,
    usage: { promptTokens: 10, completionTokens: 2 },
    done: true,
  },
];
const answer: CompletionChunk[] = [
  {
    content: "Finished with the actual result.",
    usage: { promptTokens: 10, completionTokens: 3 },
    done: true,
  },
];
function tool(overrides: Partial<RuntimeTool> = {}): RuntimeTool {
  return {
    definition: {
      name: "lookup",
      description: "Read a value",
      parameters: { type: "object", properties: { query: { type: "string" } } },
    },
    label: "查询资料",
    execute: vi.fn(async (args) => ({
      content: `Result for ${String(args.query)}`,
    })),
    ...overrides,
  };
}
function harness(rounds: CompletionChunk[][], tools: RuntimeTool[] = [tool()]) {
  const abort = controller();
  const requests: ChatRequest[] = [];
  const executions: ToolExecution[] = [];
  let round = 0;
  const options: AgentRunOptions = {
    request: {
      model: "model",
      temperature: 0.5,
      maxOutputTokens: 128,
      messages: [{ role: "user", content: "Please look this up." }],
    },
    tools,
    maxToolCalls: 3,
    signal: abort.signal,
    stream: vi.fn(async function* (request: ChatRequest) {
      requests.push(structuredClone(request));
      const chunks = rounds[round++];
      if (!chunks) throw new Error("Unexpected extra model request");
      for (const chunk of chunks) yield chunk;
    }),
    onExecution: (execution) => {
      executions.push({ ...execution });
    },
    confirm: vi.fn(async () => false),
    onModelCall: vi.fn(),
  };
  return { options, requests, executions, abort };
}
async function collect(options: AgentRunOptions) {
  const chunks: CompletionChunk[] = [];
  for await (const chunk of runAgent(options)) chunks.push(chunk);
  return chunks;
}
beforeEach(() => vi.stubGlobal("crypto", webcrypto));
afterEach(() => {
  for (const abort of controllers.splice(0)) abort.abort();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("bounded lightweight agent runtime", () => {
  it.each([true, false])(
    "aggregates cache counters only when all model calls report them (%s)",
    async (complete) => {
      const [first] = response(call());
      const [last] = answer;
      const run = harness([
        [
          {
            ...first!,
            usage: {
              ...first!.usage!,
              promptCacheHitTokens: 0,
              promptCacheMissTokens: 10,
            },
          },
        ],
        [
          {
            ...last!,
            usage: {
              ...last!.usage!,
              ...(complete
                ? { promptCacheHitTokens: 7, promptCacheMissTokens: 3 }
                : {}),
            },
          },
        ],
      ]);
      const chunks = await collect(run.options);
      expect(chunks.find((chunk) => chunk.usage)?.usage).toMatchObject({
        promptCacheHitTokens: 0,
        promptCacheMissTokens: 10,
      });
      expect(chunks.at(-1)?.usage).toEqual({
        promptTokens: 20,
        completionTokens: 5,
        ...(complete
          ? { promptCacheHitTokens: 7, promptCacheMissTokens: 13 }
          : {}),
      });
    },
  );

  it("does not invent an output budget when normal chat leaves it to the provider", async () => {
    const run = harness([response(call()), answer]);
    delete run.options.request.maxOutputTokens;
    const chunks = await collect(run.options);
    expect(run.requests).toHaveLength(2);
    for (const sent of run.requests)
      expect(sent).not.toHaveProperty("maxOutputTokens");
    expect(chunks.at(-1)?.done).toBe(true);
    expect(run.executions.at(-1)?.status).toBe("success");
  });
  it.each(["EMPTY_RESPONSE", "NETWORK", "INVALID_RESPONSE", "CANCELLED"])(
    "only accepts an empty final model reply when a successful tool already sent images (%s)",
    async (code) => {
      const picture = { mimeType: "image/png", data: "actual-image" };
      const run = harness([], [tool({ execute: vi.fn(async () => ({ content: "Image sent", images: [picture] })) })]);
      let round = 0;
      run.options.stream = async function* () {
        if (round++ === 0) { yield* response(call()); return; }
        throw new AppError(code);
      };
      if (code === "EMPTY_RESPONSE") {
        const chunks = await collect(run.options);
        expect(chunks.flatMap((chunk) => chunk.images ?? [])).toEqual([picture]);
        expect(chunks.at(-1)?.done).toBe(true);
      } else await expect(collect(run.options)).rejects.toMatchObject({ code });
    },
  );

  it("keeps a text-only empty response as a failure even after a successful non-media tool", async () => {
    const run = harness([]);
    let round = 0;
    run.options.stream = async function* () {
      if (round++ === 0) { yield* response(call()); return; }
      throw new AppError("EMPTY_RESPONSE");
    };
    await expect(collect(run.options)).rejects.toMatchObject({ code: "EMPTY_RESPONSE" });
  });

  it("successful media tools emit image chunks while model history and execution cards receive text only", async () => {
    const image = {
      mimeType: "image/png",
      data: "test-binary-payload",
      kind: "sticker" as const,
    };
    const lookup = tool({
      execute: vi.fn(async () => ({
        content: "已取得一张表情。",
        images: [image],
      })),
    });
    const run = harness([response(call()), answer], [lookup]);
    const output = await collect(run.options);
    expect(output.flatMap((chunk) => chunk.images ?? [])).toEqual([image]);
    expect(JSON.stringify(run.requests[1]?.messages)).not.toContain(image.data);
    expect(JSON.stringify(run.executions)).not.toContain(image.data);
    expect(run.executions.at(-1)?.status).toBe("success");
  });

  it("error media tool outcomes never emit pictures", async () => {
    const lookup = tool({
      execute: vi.fn(async () => ({
        content: "图片服务失败。",
        isError: true,
        images: [{ mimeType: "image/png", data: "private-binary" }],
      })),
    });
    const run = harness([response(call()), answer], [lookup]);
    expect(
      (await collect(run.options)).flatMap((chunk) => chunk.images ?? []),
    ).toEqual([]);
    expect(run.executions.at(-1)?.status).toBe("error");
  });

  it("executes at most three successive tools and reserves a final response without tools", async () => {
    const lookup = tool();
    const run = harness(
      [response(call("a")), response(call("b")), response(call("c")), answer],
      [lookup],
    );
    const output = await collect(run.options);
    expect(lookup.execute).toHaveBeenCalledTimes(3);
    expect(run.requests.map((request) => request.toolChoice)).toEqual([
      "auto",
      "auto",
      "auto",
      "none",
    ]);
    expect(run.options.onModelCall).toHaveBeenCalledTimes(4);
    expect(output.at(-1)).toEqual({
      content: "",
      usage: { promptTokens: 40, completionTokens: 9 },
      done: true,
    });
    expect(
      run.executions.filter((entry) => entry.status === "success"),
    ).toHaveLength(3);
    expect(run.options.request.messages).toHaveLength(1);
  });

  it("counts each call in a parallel batch and reports the unexecuted remainder truthfully", async () => {
    const lookup = tool();
    const calls = Array.from({ length: 5 }, (_, index) =>
      call(`batch-${index}`, JSON.stringify({ query: String(index) })),
    );
    const run = harness([response(...calls), answer], [lookup]);
    await collect(run.options);
    expect(lookup.execute).toHaveBeenCalledTimes(3);
    expect(
      vi.mocked(lookup.execute).mock.calls.map(([args]) => args.query),
    ).toEqual(["0", "1", "2"]);
    expect(run.requests).toHaveLength(2);
    expect(run.requests[1]!.toolChoice).toBe("none");
    const results = run.requests[1]!.messages.filter(
      (entry) => entry.role === "tool",
    );
    expect(results.map((entry) => entry.toolCallId)).toEqual(
      calls.map((entry) => entry.id),
    );
    expect(String(results[3]!.content)).toContain("调用次数已用完");
    expect(String(results[4]!.content)).toContain("调用次数已用完");
    expect(
      run.executions.filter((entry) => entry.status === "success"),
    ).toHaveLength(3);
  });

  it.each([
    ["unregistered tool", call("bad", "{}", "write_anywhere")],
    ["invalid JSON", call("bad", '{"query":')],
    ["array arguments", call("bad", "[]")],
    ["null arguments", call("bad", "null")],
  ])(
    "returns an error for %s without side effects or confirmation",
    async (_name, invalid) => {
      const lookup = tool({ requiresConfirmation: true });
      const run = harness([response(invalid), answer], [lookup]);
      await collect(run.options);
      expect(lookup.execute).not.toHaveBeenCalled();
      expect(run.options.confirm).not.toHaveBeenCalled();
      expect(run.executions.at(-1)?.status).toBe("error");
      const result = run.requests[1]!.messages.find(
        (entry) => entry.role === "tool",
      );
      expect(JSON.parse(String(result!.content))).toHaveProperty("error");
    },
  );

  it("validates a write preview before requesting confirmation", async () => {
    const write = tool({
      requiresConfirmation: true,
      preview: () => {
        throw new Error("Invalid reminder time; nothing was saved.");
      },
    });
    const run = harness([response(call()), answer], [write]);
    await collect(run.options);
    expect(write.execute).not.toHaveBeenCalled();
    expect(run.options.confirm).not.toHaveBeenCalled();
    expect(run.executions.at(-1)).toMatchObject({
      status: "error",
      summary: "Invalid reminder time; nothing was saved.",
    });
  });

  it("keeps expanded parameter previews inside the persisted message schema limit", async () => {
    const args = Object.fromEntries(
      Array.from({ length: 1200 }, (_, index) => [`k${index}`, index]),
    );
    const raw = JSON.stringify(args);
    expect(raw.length).toBeLessThan(16_384);
    expect(JSON.stringify(args, null, 2).length).toBeGreaterThan(16_384);
    const run = harness([response(call("large-arguments", raw)), answer]);
    await collect(run.options);
    const execution = run.executions.at(-1)!;
    expect(execution.status).toBe("success");
    expect(execution.arguments!.length).toBeLessThanOrEqual(16_384);
    expect(execution.arguments).toContain("内容已截短");
    expect(() =>
      validateRecord(
        "messages",
        {
          id: "message",
          conversationId: "chat",
          senderType: "assistant",
          content: "Finished",
          status: "sent",
          createdAt: 1,
          toolExecutions: [execution],
        },
        false,
      ),
    ).not.toThrow();
  });

  it("waits for the real current confirmation and saved cards cannot execute again", async () => {
    const write = tool({
      requiresConfirmation: true,
      preview: () => "Create tomorrow's reminder",
    });
    const run = harness([response(call()), answer], [write]);
    const displayed = deferred<ToolExecution>();
    run.options.confirm = (execution) =>
      requestToolConfirmation("approval-chat", execution.id, run.abort.signal);
    run.options.onExecution = (execution) => {
      run.executions.push({ ...execution });
      if (execution.status === "awaiting_confirmation")
        displayed.resolve(execution);
    };
    const completion = collect(run.options);
    const pending = await displayed.promise;
    expect(isToolConfirmationPending("approval-chat", pending.id)).toBe(true);
    expect(write.execute).not.toHaveBeenCalled();
    expect(confirmToolExecution("another-chat", pending.id, true)).toBe(false);
    expect(confirmToolExecution("approval-chat", pending.id, true)).toBe(true);
    await completion;
    expect(write.execute).toHaveBeenCalledOnce();
    expect(run.executions.at(-1)?.status).toBe("success");
    expect(isToolConfirmationPending("approval-chat", pending.id)).toBe(false);
    expect(confirmToolExecution("approval-chat", pending.id, true)).toBe(false);
  });

  it("returns a real rejection to the model without executing the requested write", async () => {
    const write = tool({ requiresConfirmation: true });
    const run = harness(
      [response(call(), call("follow-up-write")), answer],
      [write],
    );
    const displayed = deferred<ToolExecution>();
    run.options.confirm = (execution) =>
      requestToolConfirmation("rejection-chat", execution.id, run.abort.signal);
    run.options.onExecution = (execution) => {
      run.executions.push({ ...execution });
      if (execution.status === "awaiting_confirmation")
        displayed.resolve(execution);
    };
    const completion = collect(run.options);
    const pending = await displayed.promise;
    confirmToolExecution("rejection-chat", pending.id, false);
    await completion;
    expect(write.execute).not.toHaveBeenCalled();
    expect(run.executions.at(-1)?.status).toBe("rejected");
    expect(
      run.executions.some((execution) => execution.status === "success"),
    ).toBe(false);
    const result = run.requests[1]!.messages.find(
      (entry) => entry.role === "tool",
    );
    expect(JSON.parse(String(result!.content)).error).toContain("未获确认");
    expect(run.requests[1]!.toolChoice).toBe("none");
    const skipped = run.requests[1]!.messages.find(
      (entry) => entry.toolCallId === "follow-up-write",
    );
    expect(JSON.parse(String(skipped!.content)).error).toContain("用户已拒绝");
    expect(
      run.executions.filter(
        (execution) => execution.status === "awaiting_confirmation",
      ),
    ).toHaveLength(1);
  });

  it("cancels a live confirmation and removes its executable controls", async () => {
    const write = tool({ requiresConfirmation: true });
    const run = harness([response(call()), answer], [write]);
    const displayed = deferred<ToolExecution>();
    run.options.confirm = (execution) =>
      requestToolConfirmation("cancel-chat", execution.id, run.abort.signal);
    run.options.onExecution = (execution) => {
      run.executions.push({ ...execution });
      if (execution.status === "awaiting_confirmation")
        displayed.resolve(execution);
    };
    const completion = collect(run.options);
    const pending = await displayed.promise;
    run.abort.abort();
    await expect(completion).rejects.toMatchObject({ code: "CANCELLED" });
    expect(write.execute).not.toHaveBeenCalled();
    expect(run.executions.at(-1)?.status).toBe("cancelled");
    expect(isToolConfirmationPending("cancel-chat", pending.id)).toBe(false);
    expect(confirmToolExecution("cancel-chat", pending.id, true)).toBe(false);
    expect(run.requests).toHaveLength(1);
  });

  it("cancels an unresponsive running tool and aborts the signal provided to it", async () => {
    const started = deferred<AbortSignal>();
    const lookup = tool({
      execute: vi.fn(async (_args, signal) => {
        started.resolve(signal);
        return new Promise<{ content: string; isError?: boolean }>(() => {});
      }),
    });
    const run = harness([response(call()), answer], [lookup]);
    const completion = collect(run.options);
    const toolSignal = await started.promise;
    run.abort.abort();
    await expect(completion).rejects.toMatchObject({ code: "CANCELLED" });
    expect(toolSignal.aborted).toBe(true);
    expect(run.executions.at(-1)?.status).toBe("cancelled");
    expect(run.requests).toHaveLength(1);
  });

  it("observes confirmation cancellation immediately while its card is still being saved", async () => {
    const write = tool({ requiresConfirmation: true });
    const run = harness([response(call()), answer], [write]);
    const displayed = deferred<ToolExecution>();
    const saving = deferred<void>();
    run.options.confirm = (execution) =>
      requestToolConfirmation("slow-save-chat", execution.id, run.abort.signal);
    run.options.onExecution = async (execution) => {
      run.executions.push({ ...execution });
      if (execution.status === "awaiting_confirmation") {
        displayed.resolve(execution);
        await saving.promise;
      }
    };
    const completion = collect(run.options);
    const pending = await displayed.promise;
    run.abort.abort();
    try {
      await expect(completion).rejects.toMatchObject({ code: "CANCELLED" });
      expect(write.execute).not.toHaveBeenCalled();
      expect(run.executions.at(-1)?.status).toBe("cancelled");
      expect(isToolConfirmationPending("slow-save-chat", pending.id)).toBe(
        false,
      );
    } finally {
      saving.resolve(undefined);
    }
  });

  it("does not begin a side effect when cancellation occurs while its running card is saved", async () => {
    const lookup = tool();
    const run = harness([response(call()), answer], [lookup]);
    run.options.onExecution = (execution) => {
      run.executions.push({ ...execution });
      if (execution.status === "running") run.abort.abort();
    };
    await expect(collect(run.options)).rejects.toMatchObject({
      code: "CANCELLED",
    });
    expect(lookup.execute).not.toHaveBeenCalled();
    expect(run.executions.at(-1)?.status).toBe("cancelled");
  });

  it("keeps an aborted model stream cancelled when it closes without a final chunk", async () => {
    const run = harness([], []);
    run.options.stream = async function* () {
      yield { content: "Partial response" };
      run.abort.abort();
    };
    await expect(collect(run.options)).rejects.toMatchObject({
      code: "CANCELLED",
    });
  });

  it("passes full tool-call and reasoning metadata to the next model turn and counts usage once per model", async () => {
    const signedCall: ToolCall = {
      ...call(),
      thoughtSignature: "opaque-signature",
      providerMetadata: { geminiId: "native-call-id" },
    };
    const thought = {
      type: "thinking",
      thinking: "Private reasoning",
      signature: "signed-thinking",
    };
    const run = harness([
      [
        {
          content: "Checking.",
          reasoningContent: "Reason one.",
          usage: { promptTokens: 10, completionTokens: 1 },
          providerMetadata: { first: true },
        },
        { content: "", reasoningContent: "Reason two." },
        {
          content: "",
          toolCalls: [signedCall],
          usage: { promptTokens: 10, completionTokens: 4 },
          providerMetadata: { anthropicThinking: [thought], second: true },
          done: true,
        },
      ],
      [
        {
          content: "Actual result.",
          usage: { promptTokens: 20, completionTokens: 2 },
          done: true,
        },
      ],
    ]);
    const chunks = await collect(run.options);
    expect(run.requests[1]!.messages[1]).toEqual({
      role: "assistant",
      content: "Checking.",
      toolCalls: [signedCall],
      reasoningContent: "Reason one.Reason two.",
      providerMetadata: {
        first: true,
        second: true,
        anthropicThinking: [thought],
      },
    });
    expect(run.requests[1]!.maxOutputTokens).toBe(124);
    expect(chunks.at(-1)).toEqual({
      content: "",
      usage: { promptTokens: 30, completionTokens: 6 },
      done: true,
    });
    expect(chunks.map((chunk) => chunk.content).join("")).toBe(
      "Checking.\n\nActual result.",
    );
    expect(
      chunks.some(
        (chunk) =>
          chunk.reasoningContent || chunk.providerMetadata || chunk.toolCalls,
      ),
    ).toBe(false);
    expect(chunks.filter((chunk) => chunk.done)).toHaveLength(1);
  });

  it("reports a tool's real failure instead of marking it successful", async () => {
    const lookup = tool({
      execute: vi.fn(async () => ({
        content: "Service refused the request",
        isError: true,
      })),
    });
    const run = harness([response(call()), answer], [lookup]);
    await collect(run.options);
    expect(run.executions.at(-1)).toMatchObject({
      status: "error",
      summary: "Service refused the request",
    });
    expect(
      run.requests[1]!.messages.find((entry) => entry.role === "tool")?.content,
    ).toBe("Service refused the request");
  });

  it("never executes a tool when the available model or output budget is exhausted", async () => {
    const lookup = tool();
    const modelLimited = harness([response(call())], [lookup]);
    modelLimited.options.maxModelCalls = 1;
    await expect(collect(modelLimited.options)).rejects.toMatchObject({
      code: "AGENT_LIMIT",
    });
    const outputLimited = harness(
      [
        [
          {
            content: "",
            toolCalls: [call()],
            usage: { promptTokens: 1, completionTokens: 128 },
            done: true,
          },
        ],
      ],
      [lookup],
    );
    await expect(collect(outputLimited.options)).rejects.toMatchObject({
      code: "AGENT_LIMIT",
    });
    expect(lookup.execute).not.toHaveBeenCalled();
    expect(modelLimited.executions).toHaveLength(0);
    expect(outputLimited.executions).toHaveLength(0);
  });
});
