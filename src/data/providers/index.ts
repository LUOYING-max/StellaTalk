import type {
  AiConnection,
  ChatRequest,
  CompletionChunk,
  ProviderHealth,
  ProviderType,
  TokenUsage,
} from "../models";
import { credentials } from "../../core/security/credentials";
import { AppError } from "../../core/error";
import {
  readJson,
  requestStream,
  sseEvents,
  validateBaseUrl,
} from "../../core/network/transport";

export interface AiProvider {
  readonly type: ProviderType;
  testConnection(
    connection: AiConnection,
    signal?: AbortSignal,
  ): Promise<ProviderHealth>;
  streamChat(
    connection: AiConnection,
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncIterable<CompletionChunk>;
  estimateUsage(result: { usage?: TokenUsage }): Promise<TokenUsage | null>;
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Json)
    : {};
const array = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];
const str = (value: unknown): string =>
  typeof value === "string" ? value : "";
const num = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;
const parse = (value: string): Json => {
  try {
    return object(JSON.parse(value));
  } catch {
    throw new AppError("INVALID_RESPONSE");
  }
};
const domainIs = (hostname: string, domain: string) =>
  hostname === domain || hostname.endsWith(`.${domain}`);

/** 兼容协议的参数能力并不相同；只向已确认支持的服务发送扩展参数。 */
export function openAiPayload(
  base: string,
  request: ChatRequest,
): Record<string, unknown> {
  const hostname = new URL(base).hostname;
  const isKimi =
    domainIs(hostname, "moonshot.cn") || domainIs(hostname, "moonshot.ai");
  const isMinimax = [
    "minimax.cn",
    "minimax.io",
    "minimaxi.com",
    "minimax.chat",
  ].some((domain) => domainIs(hostname, domain));
  const isGlm = domainIs(hostname, "bigmodel.cn") || domainIs(hostname, "z.ai");
  const body: Record<string, unknown> = {
    model: request.model,
    messages: request.messages,
    max_tokens: request.maxOutputTokens,
    stream: true,
  };
  if (isMinimax) {
    // MiniMax M3 系列温度固定为 1，输出上限使用当前兼容接口推荐字段。
    delete body.max_tokens;
    body.max_completion_tokens = request.maxOutputTokens;
    if (!/minimax-m3/i.test(request.model))
      body.temperature = Math.max(0.01, Math.min(1, request.temperature));
  } else if (isKimi) {
    // Kimi 推理系列由服务使用其模型默认采样值，避免固定温度校验失败。
    if (!/kimi|thinking|reasoner/i.test(request.model))
      body.temperature = request.temperature;
  } else if (isGlm) {
    body.temperature =
      Math.round(Math.max(0, Math.min(1, request.temperature)) * 100) / 100;
  } else body.temperature = request.temperature;
  if (
    domainIs(hostname, "openai.com") ||
    domainIs(hostname, "deepseek.com") ||
    domainIs(hostname, "volces.com") ||
    domainIs(hostname, "aliyuncs.com") ||
    domainIs(hostname, "dashscope-intl.aliyuncs.com")
  )
    body.stream_options = { include_usage: true };
  return body;
}

class Provider implements AiProvider {
  constructor(readonly type: ProviderType) {}

  async testConnection(
    connection: AiConnection,
    signal = new AbortController().signal,
  ): Promise<ProviderHealth> {
    const start = performance.now();
    for await (const chunk of this.streamChat(
      connection,
      {
        model: connection.defaultModel,
        messages: [{ role: "user", content: "Reply with OK." }],
        temperature: 0,
        maxOutputTokens: 16,
      },
      signal,
    )) {
      void chunk;
    }
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      models: [connection.defaultModel],
      message: "连接成功，模型已返回响应。",
    };
  }

  async estimateUsage(result: {
    usage?: TokenUsage;
  }): Promise<TokenUsage | null> {
    return result.usage ?? null;
  }

  async *streamChat(
    connection: AiConnection,
    request: ChatRequest,
    signal: AbortSignal,
  ): AsyncGenerator<CompletionChunk> {
    const base = validateBaseUrl(connection.baseUrl, connection.allowLocalHttp);
    if (!credentials.has(connection.apiKeyRef))
      throw new AppError("CREDENTIAL_LOCKED");
    const key = credentials.get(connection.apiKeyRef);
    if (!connection.enabled || !request.model.trim())
      throw new AppError("CONFIGURATION");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    let url: string;
    let body: Record<string, unknown>;
    if (this.type === "openai") {
      url = `${base}/chat/completions`;
      headers.Authorization = `Bearer ${key}`;
      body = openAiPayload(base, request);
    } else if (this.type === "anthropic") {
      url = `${base}/messages`;
      headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      body = {
        model: request.model,
        system: request.messages
          .filter((m) => m.role === "system")
          .map((m) => m.content)
          .join("\n\n"),
        messages: request.messages
          .filter((m) => m.role !== "system")
          .map((m) => ({ role: m.role, content: m.content })),
        temperature: request.temperature,
        max_tokens: request.maxOutputTokens,
        stream: true,
      };
    } else {
      url = `${base}/models/${encodeURIComponent(request.model.replace(/^models\//, ""))}:streamGenerateContent?alt=sse`;
      headers["x-goog-api-key"] = key;
      body = {
        systemInstruction: {
          parts: request.messages
            .filter((m) => m.role === "system")
            .map((m) => ({ text: m.content })),
        },
        contents: request.messages
          .filter((m) => m.role !== "system")
          .map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: [{ text: m.content }],
          })),
        generationConfig: {
          temperature: request.temperature,
          maxOutputTokens: request.maxOutputTokens,
        },
      };
    }
    const session = await requestStream(
      url,
      { method: "POST", headers, body: JSON.stringify(body) },
      signal,
      connection.requestTimeoutMs,
    );
    let received = false;
    let usage: TokenUsage | undefined;
    let ended = false;
    try {
      // 媒体类型不区分大小写，且分号后可以附带字符集等参数。
      const responseType = (session.response.headers.get("content-type") ?? "")
        .split(";")[0]
        ?.trim()
        .toLowerCase();
      if (responseType !== "text/event-stream") {
        const result = object(await readJson(session));
        if (result.error) throw new AppError("PROVIDER");
        const chunk = this.convert(result, true);
        if (!chunk.content && !chunk.usage)
          throw new AppError("INVALID_RESPONSE");
        yield { ...chunk, done: true };
        return;
      }
      for await (const event of sseEvents(session)) {
        if (event.trim() === "[DONE]") {
          ended = true;
          break;
        }
        const value = parse(event);
        if (value.error || value.type === "error")
          throw new AppError("PROVIDER");
        if (value.type === "ping") continue;
        const chunk = this.convert(value);
        if (chunk.usage)
          usage = {
            promptTokens: chunk.usage.promptTokens || usage?.promptTokens || 0,
            completionTokens:
              chunk.usage.completionTokens || usage?.completionTokens || 0,
          };
        if (chunk.content) {
          received = true;
          yield { content: chunk.content, usage };
        } else if (chunk.usage) yield { content: "", usage };
        if (chunk.done) ended = true;
      }
      if (!received && !ended) throw new AppError("INVALID_RESPONSE");
      // 流被截断时保留已有内容，但不能标记为成功。
      if (!ended) throw new AppError("NETWORK", true);
      yield { content: "", usage, done: true };
    } finally {
      session.close();
    }
  }

  private convert(value: Json, ordinary = false): CompletionChunk {
    if (this.type === "openai") {
      const choice = object(array(value.choices)[0]);
      const delta = object(ordinary ? choice.message : choice.delta);
      const usage = object(value.usage);
      const content = str(delta.content);
      if (delta.refusal) throw new AppError("PROVIDER");
      return {
        content,
        done:
          choice.finish_reason !== null && choice.finish_reason !== undefined,
        usage: value.usage
          ? {
              promptTokens: num(usage.prompt_tokens),
              completionTokens: num(usage.completion_tokens),
            }
          : undefined,
      };
    }
    if (this.type === "anthropic") {
      const message = object(value.message);
      const usage = object(value.usage ?? message.usage);
      const content = ordinary
        ? array(value.content)
            .map((v) => str(object(v).text))
            .join("")
        : str(object(value.delta).text);
      return {
        content,
        done: value.type === "message_stop" || ordinary,
        usage:
          value.usage || message.usage
            ? {
                promptTokens: num(usage.input_tokens),
                completionTokens: num(usage.output_tokens),
              }
            : undefined,
      };
    }
    const candidate = object(array(value.candidates)[0]);
    const feedback = object(value.promptFeedback);
    if (
      feedback.blockReason ||
      ["SAFETY", "RECITATION", "PROHIBITED_CONTENT"].includes(
        str(candidate.finishReason),
      )
    )
      throw new AppError("PROVIDER");
    const content = array(object(candidate.content).parts)
      .map((v) => str(object(v).text))
      .join("");
    const usage = object(value.usageMetadata);
    return {
      content,
      done: Boolean(candidate.finishReason),
      usage: value.usageMetadata
        ? {
            promptTokens: num(usage.promptTokenCount),
            completionTokens: num(usage.candidatesTokenCount),
          }
        : undefined,
    };
  }
}

const providers = {
  openai: new Provider("openai"),
  anthropic: new Provider("anthropic"),
  gemini: new Provider("gemini"),
};
export function getProvider(type: ProviderType): AiProvider {
  return providers[type] ?? providers.openai;
}
