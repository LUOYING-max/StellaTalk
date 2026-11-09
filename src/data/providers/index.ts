import type {
  AiConnection,
  ChatRequest,
  CompletionChunk,
  GeneratedImage,
  ProviderHealth,
  ProviderType,
  TokenUsage,
} from "../models";
import { credentials } from "../../core/security/credentials";
import { AppError, httpError } from "../../core/error";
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
const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const object = (value: unknown): Json => (isObject(value) ? value : {});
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
const providerError = (value: Json): AppError => {
  const error = object(value.error);
  return httpError(0, [
    value.code,
    value.type,
    error.code,
    error.type,
    error.status,
  ]);
};

type RequestContent = ChatRequest["messages"][number]["content"];
function textContent(content: RequestContent): string {
  if (typeof content === "string") return content;
  if (content.some((part) => part.type !== "text"))
    throw new AppError("MEDIA_FORMAT");
  return content
    .map((part) => (part.type === "text" ? part.text : ""))
    .join("\n");
}
function inlineImage(url: string): { mediaType: string; data: string } {
  const image =
    /^data:(image\/(?:png|jpeg|webp));base64,([a-z0-9+/]+={0,2})$/i.exec(url);
  if (!image) throw new AppError("MEDIA_FORMAT");
  return { mediaType: image[1]!.toLowerCase(), data: image[2]! };
}
/** Some image models answer with data URLs or inline base64 parts. */
function dataUrlImage(value: string): GeneratedImage | undefined {
  const match =
    /^data:(image\/(?:png|jpeg|webp|gif));base64,([a-z0-9+/=\s]+)$/i.exec(
      value.trim(),
    );
  if (!match) return undefined;
  return {
    mimeType: match[1]!.toLowerCase(),
    data: match[2]!.replace(/\s+/g, ""),
  };
}
function collectImagePart(value: unknown, images: GeneratedImage[]): void {
  if (typeof value === "string") {
    const image = dataUrlImage(value);
    if (image) images.push(image);
    return;
  }
  const part = object(value);
  const url =
    str(part.url) ||
    (typeof part.image_url === "string" ? part.image_url : "") ||
    str(object(part.image_url).url);
  if (url) {
    const image = dataUrlImage(url);
    if (image) images.push(image);
    return;
  }
  const source = object(part.source);
  const mimeType =
    str(part.mime_type) || str(part.mimeType) || str(source.media_type);
  const data = str(part.b64_json) || str(part.data) || str(source.data);
  if (mimeType.startsWith("image/") && data)
    images.push({ mimeType: mimeType.toLowerCase(), data });
}
function validateImages(connection: AiConnection, request: ChatRequest) {
  for (const message of request.messages) {
    if (typeof message.content === "string") continue;
    for (const part of message.content) {
      if (part.type !== "image_url") continue;
      if (connection.supportsImages === false)
        throw new AppError("IMAGE_UNSUPPORTED");
      if (message.role === "system") throw new AppError("MEDIA_FORMAT");
      inlineImage(part.image_url.url);
    }
  }
}
function anthropicContent(content: RequestContent) {
  if (typeof content === "string") return content;
  return content.map((part) => {
    if (part.type === "text") return part;
    const image = inlineImage(part.image_url.url);
    return {
      type: "image",
      source: { type: "base64", media_type: image.mediaType, data: image.data },
    };
  });
}
function geminiParts(content: RequestContent) {
  if (typeof content === "string") return [{ text: content }];
  return content.map((part) => {
    if (part.type === "text") return { text: part.text };
    const image = inlineImage(part.image_url.url);
    return { inlineData: { mimeType: image.mediaType, data: image.data } };
  });
}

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
    for await (const chunk of this.generate(
      connection,
      {
        model: connection.defaultModel,
        messages: [{ role: "user", content: "Reply with OK." }],
        temperature: 0,
        maxOutputTokens: 128,
      },
      signal,
      true,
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
    yield* this.generate(connection, request, signal);
  }

  private async *generate(
    connection: AiConnection,
    request: ChatRequest,
    signal: AbortSignal,
    probe = false,
  ): AsyncGenerator<CompletionChunk> {
    validateImages(connection, request);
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
      if (
        probe &&
        domainIs(new URL(base).hostname, "volces.com") &&
        /^doubao-seed-(?:2|1-6)(?:-|$)/i.test(request.model)
      )
        // 仅已知支持开关的方舟模型在连接探测时跳过思考，不改变正常聊天。
        body.thinking = { type: "disabled" };
      if (
        probe &&
        ["moonshot.cn", "moonshot.ai"].some((domain) =>
          domainIs(new URL(base).hostname, domain),
        ) &&
        /^kimi-k2\.(?:5|6)$/i.test(request.model)
      ) {
        // K2.5/K2.6 默认思考可能耗尽探测的 128 token；仅探测使用官方 instant 参数。
        body.thinking = { type: "disabled" };
      }
      if (probe) {
        const hostname = new URL(base).hostname;
        const model = request.model.toLowerCase();
        const kimi = ["moonshot.cn", "moonshot.ai"].some((domain) =>
          domainIs(hostname, domain),
        );
        const glm = ["bigmodel.cn", "z.ai"].some((domain) =>
          domainIs(hostname, domain),
        );
        const minimax = [
          "minimax.cn",
          "minimax.io",
          "minimaxi.com",
          "minimax.chat",
        ].some((domain) => domainIs(hostname, domain));
        if (
          (glm &&
            [
              "glm-4.5",
              "glm-4.6",
              "glm-4.7",
              "glm-4.7-flash",
              "glm-5",
              "glm-5.1",
              "glm-5-turbo",
            ].includes(model)) ||
          (domainIs(hostname, "deepseek.com") &&
            [
              "deepseek-flash",
              "deepseek-v4-pro",
              "deepseek-v4-flash",
              "deepseek-v4-flash-vision-exp",
            ].includes(model)) ||
          (minimax && model === "minimax-m3")
        )
          body.thinking = { type: "disabled" };
        if (
          (kimi &&
            ["kimi-k3", "kimi-k2.7-code", "kimi-k2.7-code-highspeed"].includes(
              model,
            )) ||
          (glm && model === "glm-5.3")
        )
          body.max_tokens = 4096;
        if (glm && model === "glm-5.3") {
          // GLM-5.3 强制思考；探测仅降低推理强度，不发送不支持的 disabled。
          body.thinking = { type: "enabled" };
          body.reasoning_effort = "low";
        }
        if (
          minimax &&
          ["minimax-m2.5", "minimax-m3", "minimax-m3.1-flash"].includes(model)
        ) {
          // 强制思考模型需留出正文预算；分离推理，不能把思考文本当探测成功。
          body.reasoning_split = true;
          if (model !== "minimax-m3") body.max_completion_tokens = 4096;
        }
      }
    } else if (this.type === "anthropic") {
      url = `${base}/messages`;
      headers["x-api-key"] = key;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
      body = {
        model: request.model,
        system: request.messages
          .filter((m) => m.role === "system")
          .map((m) => textContent(m.content))
          .join("\n\n"),
        messages: request.messages
          .filter((m) => m.role !== "system")
          .map((m) => ({ role: m.role, content: anthropicContent(m.content) })),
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
            .map((m) => ({ text: textContent(m.content) })),
        },
        contents: request.messages
          .filter((m) => m.role !== "system")
          .map((m) => ({
            role: m.role === "assistant" ? "model" : "user",
            parts: geminiParts(m.content),
          })),
        generationConfig: {
          temperature: request.temperature,
          maxOutputTokens: request.maxOutputTokens,
        },
      };
      if (
        probe &&
        new URL(base).hostname === "generativelanguage.googleapis.com" &&
        request.model.replace(/^models\//, "").toLowerCase() ===
          "gemini-2.5-flash"
      )
        object(body.generationConfig).thinkingConfig = { thinkingBudget: 0 };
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
        if (result.error) throw providerError(result);
        const chunk = this.convert(result, true);
        if (!chunk.content.trim() && !chunk.images?.length)
          throw new AppError("EMPTY_RESPONSE");
        yield { ...chunk, done: true };
        return;
      }
      for await (const event of sseEvents(session)) {
        if (event.trim() === "[DONE]") {
          ended = true;
          break;
        }
        const value = parse(event);
        if (value.error || value.type === "error") throw providerError(value);
        if (value.type === "ping") continue;
        const chunk = this.convert(value);
        if (chunk.usage)
          usage = {
            promptTokens: chunk.usage.promptTokens || usage?.promptTokens || 0,
            completionTokens:
              chunk.usage.completionTokens || usage?.completionTokens || 0,
          };
        if (chunk.content || chunk.images?.length) {
          received ||=
            Boolean(chunk.content.trim()) || Boolean(chunk.images?.length);
          yield {
            content: chunk.content,
            usage,
            ...(chunk.images?.length ? { images: chunk.images } : {}),
          };
        } else if (chunk.usage) yield { content: "", usage };
        if (chunk.done) ended = true;
      }
      if (!received)
        throw new AppError(ended ? "EMPTY_RESPONSE" : "INVALID_RESPONSE");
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
      if (ordinary && !isObject(choice.message))
        throw new AppError("INVALID_RESPONSE");
      const delta = object(ordinary ? choice.message : choice.delta);
      const usage = object(value.usage);
      const images: GeneratedImage[] = [];
      let content = "";
      if (typeof delta.content === "string") content = delta.content;
      else if (Array.isArray(delta.content)) {
        for (const part of delta.content) {
          const item = object(part);
          if (item.type === "text" || item.type === "output_text")
            content += str(item.text);
          else collectImagePart(part, images);
        }
      }
      // OpenRouter-style image models put generated pictures beside the delta.
      for (const image of array(delta.images)) collectImagePart(image, images);
      if (delta.refusal) throw new AppError("PROVIDER");
      return {
        content,
        ...(images.length ? { images } : {}),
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
      if (ordinary && !Array.isArray(value.content))
        throw new AppError("INVALID_RESPONSE");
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
    if (ordinary && !Array.isArray(object(candidate.content).parts))
      throw new AppError("INVALID_RESPONSE");
    const images: GeneratedImage[] = [];
    let content = "";
    for (const raw of array(object(candidate.content).parts)) {
      const part = object(raw);
      content += str(part.text);
      const inline = object(part.inlineData ?? part.inline_data);
      const mimeType = (
        str(inline.mimeType) || str(inline.mime_type)
      ).toLowerCase();
      const data = str(inline.data);
      if (mimeType.startsWith("image/") && data)
        images.push({ mimeType, data });
    }
    const usage = object(value.usageMetadata);
    return {
      content,
      ...(images.length ? { images } : {}),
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
