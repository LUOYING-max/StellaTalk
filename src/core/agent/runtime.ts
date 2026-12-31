import type {
  ChatMessage,
  ChatRequest,
  CompletionChunk,
  ToolDefinition,
  ToolExecution,
  TokenUsage,
  GeneratedImage,
} from "../../data/models";
import { AppError } from "../error";

export interface RuntimeTool {
  definition: ToolDefinition;
  label: string;
  requiresConfirmation?: boolean;
  /** Revalidates returned media before a reply publishes its attachments. */
  validateMedia?: (signal: AbortSignal) => Promise<void>;
  suggestMedia?: (
    reply: string,
    signal: AbortSignal,
  ) => Promise<GeneratedImage[] | undefined>;
  /** Validates arguments and returns the exact description shown before a write. */
  preview?: (args: Record<string, unknown>) => string;
  execute: (
    args: Record<string, unknown>,
    signal: AbortSignal,
  ) => Promise<{
    content: string;
    isError?: boolean;
    images?: GeneratedImage[];
  }>;
}
export interface AgentRunOptions {
  request: ChatRequest;
  tools: RuntimeTool[];
  maxToolCalls: number;
  maxModelCalls?: number;
  signal: AbortSignal;
  stream: (
    request: ChatRequest,
    signal: AbortSignal,
  ) => AsyncIterable<CompletionChunk>;
  onExecution: (execution: ToolExecution) => Promise<void> | void;
  confirm: (execution: ToolExecution) => Promise<boolean>;
  onModelCall?: () => void;
}
const truncationMarker = "\n[内容已截短]";
const cappedText = (text: string, limit: number) =>
  text.length <= limit
    ? text
    : text.slice(0, Math.max(0, limit - truncationMarker.length)) +
      truncationMarker;
const check = (signal: AbortSignal) => {
  if (signal.aborted) throw new AppError("CANCELLED");
};
function addUsage(total: TokenUsage, usage: TokenUsage): TokenUsage {
  // A missing counter makes the cumulative count unknown for this reply.
  const promptCacheHitTokens =
    total.promptCacheHitTokens !== undefined &&
    usage.promptCacheHitTokens !== undefined
      ? total.promptCacheHitTokens + usage.promptCacheHitTokens
      : undefined;
  const promptCacheMissTokens =
    total.promptCacheMissTokens !== undefined &&
    usage.promptCacheMissTokens !== undefined
      ? total.promptCacheMissTokens + usage.promptCacheMissTokens
      : undefined;
  return {
    promptTokens: total.promptTokens + usage.promptTokens,
    completionTokens: total.completionTokens + usage.completionTokens,
    ...(promptCacheHitTokens === undefined ? {} : { promptCacheHitTokens }),
    ...(promptCacheMissTokens === undefined ? {} : { promptCacheMissTokens }),
  };
}

/** A bounded single-agent loop. Only registered tools can execute. */
export async function* runAgent(
  options: AgentRunOptions,
): AsyncGenerator<CompletionChunk> {
  const { signal } = options;
  const budget = Math.max(
    1,
    Math.min(6, Math.floor(options.maxToolCalls) || 3),
  );
  const maxModels = Math.max(
    1,
    Math.min(budget + 1, options.maxModelCalls ?? budget + 1),
  );
  const tools = new Map(
    options.tools.map((tool) => [tool.definition.name, tool]),
  );
  const messages: ChatMessage[] = [...options.request.messages];
  let total: TokenUsage = {
    promptTokens: 0,
    completionTokens: 0,
    promptCacheHitTokens: 0,
    promptCacheMissTokens: 0,
  };
  let calls = 0;
  let userRejected = false;
  let emittedImages = false;
  let outputRemaining =
    options.request.maxOutputTokens ?? Number.POSITIVE_INFINITY;
  for (let step = 0; step < maxModels; step++) {
    check(signal);
    const canUseTools =
      !userRejected &&
      calls < budget &&
      step + 1 < maxModels &&
      outputRemaining > 1;
    const request: ChatRequest = {
      ...options.request,
      messages: [...messages],
      ...(Number.isFinite(outputRemaining)
        ? { maxOutputTokens: Math.max(1, outputRemaining) }
        : {}),
      ...(tools.size
        ? {
            tools: [...tools.values()].map((tool) => tool.definition),
            toolChoice: canUseTools ? "auto" : "none",
          }
        : {}),
    };
    options.onModelCall?.();
    let text = "";
    let reasoningContent = "";
    let providerMetadata: Record<string, unknown> | undefined;
    let toolCalls: NonNullable<CompletionChunk["toolCalls"]> = [];
    let usage: TokenUsage | undefined;
    try {
    for await (const chunk of options.stream(request, signal)) {
      check(signal);
      emittedImages ||= Boolean(chunk.images?.length);
      text += chunk.content;
      reasoningContent += chunk.reasoningContent ?? "";
      if (chunk.providerMetadata)
        providerMetadata = { ...providerMetadata, ...chunk.providerMetadata };
      if (chunk.toolCalls?.length) toolCalls = chunk.toolCalls;
      if (chunk.usage) usage = chunk.usage;
      yield {
        content: chunk.content,
        ...(chunk.images?.length ? { images: chunk.images } : {}),
        ...(usage ? { usage: addUsage(total, usage) } : {}),
      };
    }
    } catch (error) {
      // The reply is already useful when a tool sent an actual image. Providers
      // may finish its follow-up with no text; transport/format failures still fail.
      if (!(error instanceof AppError) || error.code !== "EMPTY_RESPONSE" || !emittedImages)
        throw error;
    }
    check(signal);
    const spent =
      usage?.completionTokens ??
      Math.max(
        1,
        Math.ceil((text.length + JSON.stringify(toolCalls).length) / 2),
      );
    total = addUsage(
      total,
      usage ?? { promptTokens: 0, completionTokens: spent },
    );
    outputRemaining = Math.max(0, outputRemaining - spent);
    if (!toolCalls.length) {
      yield { content: "", usage: total, done: true };
      return;
    }
    if (!canUseTools || outputRemaining < 1) throw new AppError("AGENT_LIMIT");
    messages.push({
      role: "assistant",
      content: text,
      toolCalls,
      ...(reasoningContent ? { reasoningContent } : {}),
      ...(providerMetadata ? { providerMetadata } : {}),
    });
    for (const call of toolCalls) {
      check(signal);
      if (userRejected || calls >= budget) {
        messages.push({
          role: "tool",
          toolCallId: call.id,
          content: JSON.stringify({
            error: userRejected
              ? "用户已拒绝本轮操作，请停止调用工具并回应用户。"
              : "本轮工具调用次数已用完，请根据已有结果回复。",
          }),
        });
        continue;
      }
      calls++;
      const tool = tools.get(call.name);
      const execution: ToolExecution = {
        id: crypto.randomUUID(),
        name: cappedText(call.name || "unknown", 200),
        label: cappedText(tool?.label ?? "未授权的工具", 200),
        status: "running",
        startedAt: Date.now(),
      };
      let result = "";
      try {
        if (!tool) throw new Error("此伙伴未开启该能力，工具未执行。");
        if (call.arguments.length > 16_384)
          throw new Error("工具参数过长，未执行。");
        const args: unknown = JSON.parse(call.arguments || "{}");
        if (!args || typeof args !== "object" || Array.isArray(args))
          throw new Error("工具参数格式无效，未执行。");
        const input = args as Record<string, unknown>;
        const preview = tool.preview?.(input);
        execution.arguments = cappedText(
          preview ?? JSON.stringify(input, null, 2),
          16_384,
        );
        if (preview) execution.summary = cappedText(preview, 1200);
        if (tool.requiresConfirmation) {
          execution.status = "awaiting_confirmation";
          // Register the live action before displaying its confirmation controls.
          const [approved] = await Promise.all([
            options.confirm(execution),
            options.onExecution({ ...execution }),
          ]);
          check(signal);
          if (!approved) {
            userRejected = true;
            execution.status = "rejected";
            execution.summary = "本次操作未获确认，未执行。";
            result = JSON.stringify({ error: execution.summary });
          }
        }
        if (execution.status !== "rejected") {
          execution.status = "running";
          await options.onExecution({ ...execution });
          check(signal);
          const controller = new AbortController();
          const abort = () => controller.abort();
          signal.addEventListener("abort", abort, { once: true });
          const timer = setTimeout(abort, 30_000);
          try {
            const outcome = await Promise.race([
              tool.execute(input, controller.signal),
              new Promise<never>((_, reject) => {
                if (controller.signal.aborted)
                  reject(new Error("工具执行已停止或超时。"));
                else
                  controller.signal.addEventListener(
                    "abort",
                    () => reject(new Error("工具执行已停止或超时。")),
                    { once: true },
                  );
              }),
            ]);
            check(signal);
            result = cappedText(outcome.content, 24_000);
            execution.status = outcome.isError ? "error" : "success";
            execution.summary = cappedText(outcome.content, 1200);
            if (!outcome.isError && outcome.images?.length) {
              emittedImages = true;
              yield { content: "", images: outcome.images.slice(0, 4) };
            }
          } finally {
            clearTimeout(timer);
            signal.removeEventListener("abort", abort);
          }
        }
      } catch (cause) {
        const wasWaiting = execution.status === "awaiting_confirmation";
        execution.status = signal.aborted ? "cancelled" : "error";
        execution.summary = signal.aborted
          ? wasWaiting
            ? "确认已取消，操作未执行。"
            : "处理已停止，请检查已开始操作的实际结果。"
          : cause instanceof Error
            ? cappedText(cause.message, 1200)
            : "工具执行失败。";
        result = JSON.stringify({ error: execution.summary });
      }
      execution.completedAt = Date.now();
      await options.onExecution({ ...execution });
      check(signal);
      messages.push({ role: "tool", toolCallId: call.id, content: result });
    }
    if (text.trim()) yield { content: "\n\n" };
  }
  throw new AppError("AGENT_LIMIT");
}
