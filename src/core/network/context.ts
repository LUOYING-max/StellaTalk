import type { ChatRequest, Message } from "../../data/models";
import { AppError } from "../error";
import {
  buildMessageTimeContext,
  buildMessageTimeIndex,
  buildConversationTimeAwareness,
  MESSAGE_TIME_GUIDANCE,
} from "./time-context";

// Internal references are resolved from local media only after context trimming.
// They must never reach a provider request (providers validate inline images).
export const MEDIA_REFERENCE_PREFIX = "stellatalk-media:";
export const IMAGE_TOKEN_ALLOWANCE = 3072;
export interface ContextOptions {
  supportsImages?: boolean;
  includeMessageTimes?: boolean;
  now?: Date;
  timeZone?: string;
}

function attachmentContent(
  message: Message,
  text: string,
  options: ContextOptions,
): ChatRequest["messages"][number]["content"] {
  const notes: string[] = [];
  const images: { type: "image_url"; image_url: { url: string } }[] = [];
  for (const attachment of message.attachments ?? []) {
    if (attachment.kind === "audio") {
      if (!text.trim())
        notes.push(`[语音：${attachment.name}；未提供语音转写]`);
    } else if (options.supportsImages && message.senderType === "user") {
      images.push({
        type: "image_url",
        image_url: { url: MEDIA_REFERENCE_PREFIX + attachment.id },
      });
      notes.push(`[${attachment.kind === "sticker" ? "表情" : "图片"}]`);
    } else {
      const label = attachment.kind === "sticker" ? "表情" : "图片";
      // Filenames (often just numbers) are identifiers, never image descriptions.
      notes.push(
        options.supportsImages
          ? `[${label}；未提供可供模型查看的${label}内容]`
          : `[${label}；当前连接未启用图片理解，无法查看${label}内容]`,
      );
    }
  }
  const content = [text, ...notes].filter(Boolean).join("\n");
  return images.length
    ? [
        ...(content ? [{ type: "text" as const, text: content }] : []),
        ...images,
      ]
    : content;
}

export function estimateContentTokens(
  content: ChatRequest["messages"][number]["content"],
): number {
  return typeof content === "string"
    ? estimateTokens(content)
    : content.reduce(
        (total, part) =>
          total +
          (part.type === "text"
            ? estimateTokens(part.text)
            : IMAGE_TOKEN_ALLOWANCE),
        0,
      );
}

export const estimateTokens = (text: string): number =>
  Math.ceil(
    Array.from(text).reduce(
      (n, c) => n + (c.codePointAt(0)! > 127 ? 1 : 0.28),
      0,
    ),
  );

function referencedContent(message: Message, referenceBudget: number): string {
  if (!message.replyTo || referenceBudget <= 0) return message.content;
  const header = `引用消息（${message.replyTo.senderName}）：\n`;
  const suffix = "\n\n我的回复：\n";
  const limit =
    Math.min(1024, referenceBudget) - estimateTokens(header + suffix) - 1;
  if (limit < 1) return message.content;
  let quote = "";
  let used = 0;
  for (const char of message.replyTo.content) {
    const cost = char.codePointAt(0)! > 127 ? 1 : 0.28;
    if (used + cost > limit) break;
    quote += char;
    used += cost;
  }
  if (quote.length < message.replyTo.content.length) quote += "…";
  return `${header}${quote}${suffix}${message.content}`;
}

/** 按完整消息裁剪旧上下文，保留系统提示与最近的用户消息。 */
export function buildContext(
  system: string,
  messages: Message[],
  budget = 12000,
  options: ContextOptions = {},
): ChatRequest["messages"] {
  const requestNow = options.now ?? new Date();
  const source = messages.filter(
    (m) =>
      (m.content || m.attachments?.length) &&
      m.senderType !== "system" &&
      (m.status === "sent" || m.senderType === "user"),
  );
  let lastUser = -1;
  for (let i = source.length - 1; i >= 0; i--)
    if (source[i]!.senderType === "user") {
      lastUser = i;
      break;
    }
  const metadata = source.map((message) => ({
    role:
      message.senderType === "user"
        ? ("user" as const)
        : ("assistant" as const),
    sentAt: options.includeMessageTimes
      ? buildMessageTimeContext(message.createdAt, options.timeZone)
      : "",
  }));
  const systemFor = (indices: number[]) =>
    [
      system,
      options.includeMessageTimes ? MESSAGE_TIME_GUIDANCE : "",
      options.includeMessageTimes
        ? buildConversationTimeAwareness(
            indices.map((index) => source[index]!),
            requestNow,
            options.timeZone,
          )
        : "",
      options.includeMessageTimes
        ? buildMessageTimeIndex(indices.map((index) => metadata[index]!))
        : "",
    ]
      .filter(Boolean)
      .join("\n\n");
  const mandatory = lastUser >= 0 ? [lastUser] : [];
  // Reserve the mandatory message's time entry before allocating its quote.
  const available = budget - estimateTokens(systemFor(mandatory)) - 12;
  const history = source.map((message, index) =>
    attachmentContent(
      message,
      referencedContent(
        message,
        index === lastUser
          ? available -
              estimateContentTokens(
                attachmentContent(message, message.content, options),
              ) -
              6
          : 1024,
      ),
      options,
    ),
  );
  const costs = history.map((content) => estimateContentTokens(content) + 6);
  const totalCost = (indices: number[]) =>
    estimateTokens(systemFor(indices)) +
    12 +
    indices.reduce((sum, index) => sum + costs[index]!, 0);
  let chosen = mandatory;
  if (totalCost(chosen) > budget) throw new AppError("CONTEXT_LENGTH");
  for (let index = history.length - 1; index >= 0; index--) {
    if (index === lastUser) continue;
    const candidate = [...chosen, index].sort((a, b) => a - b);
    if (totalCost(candidate) > budget) {
      if (index < lastUser) break;
      continue;
    }
    chosen = candidate;
  }
  const result: ChatRequest["messages"] = chosen.map((index) => ({
    role: metadata[index]!.role,
    content: history[index]!,
  }));
  const finalSystem = systemFor(chosen);
  if (finalSystem) result.unshift({ role: "system", content: finalSystem });
  return result;
}
