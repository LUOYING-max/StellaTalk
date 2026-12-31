import type { Message } from "./models";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const rolePrefix =
  /^[\s\uFEFF]*(?:\[角色\s*[:：]\s*([^\]\r\n]{1,200})\]|【角色\s*[:：]\s*([^】\r\n]{1,200})】)[ \t]*(?:\r?\n)?/u;

// These are transport/context labels, not image descriptions or reply prose.
const mediaPlaceholder =
  /^\[(?:Image\s*#\s*\d+|(?:图片|表情)(?:[；;]\s*(?:未提供可供模型查看的(?:图片|表情)内容|当前连接未启用图片理解[，,]\s*无法查看(?:图片|表情)内容|引用摘要不含图片内容))?)\]$/iu;
const partialMediaPlaceholder =
  /^\[(?:I(?:m(?:a(?:g(?:e(?:\s*(?:#\s*\d*)?)?)?)?)?)?|图(?:片(?:[；;][^\]\r\n]*)?)?|表(?:情(?:[；;][^\]\r\n]*)?)?)?$/iu;
const mediaHistoryRecord =
  /^（附件记录：此条历史消息已发送\d+ 张(?:图片|表情)(?:和\d+ 张(?:图片|表情))?，不含画面识别结果。）$/u;

/** Strip standalone/trailing internal labels, preserving quoted prose and Markdown. */
function cleanMediaPlaceholders(content: string, streaming: boolean): string {
  const lines = content.split("\n");
  const kept: string[] = [];
  let fence: { marker: string; length: number } | undefined;
  let changed = false;
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const trimmed = line.trim();
    const codeFence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (codeFence) {
      if (!fence) fence = { marker: codeFence[0]!, length: codeFence.length };
      else if (
        codeFence[0] === fence.marker &&
        codeFence.length >= fence.length
      )
        fence = undefined;
      kept.push(line);
      continue;
    }
    // Indented code, block quotes, inline code and link labels stay literal.
    if (fence || /^(?: {4}|\t)/u.test(line)) {
      kept.push(line);
      continue;
    }
    const standalone =
      mediaPlaceholder.test(trimmed) || mediaHistoryRecord.test(trimmed);
    const pending =
      streaming &&
      index === lines.length - 1 &&
      partialMediaPlaceholder.test(trimmed);
    if (standalone || pending) {
      changed = true;
      continue;
    }
    const tagStart = line.lastIndexOf("[");
    if (tagStart > 0 && !line.includes("`")) {
      const prefix = line.slice(0, tagStart).trimEnd();
      const suffix = line.slice(tagStart).trim();
      if (
        /[。！？!?]$/u.test(prefix) &&
        (mediaPlaceholder.test(suffix) ||
          (streaming &&
            index === lines.length - 1 &&
            partialMediaPlaceholder.test(suffix)))
      ) {
        kept.push(prefix);
        changed = true;
        continue;
      }
    }
    kept.push(line);
  }
  if (!changed) return content;
  return kept.join("\n").replace(/^[\r\n]+|[\r\n]+$/gu, "");
}

/** Clean app identity and media labels, preserving ordinary conversation prose. */
export function assistantContent(
  content: string,
  personaId?: string,
  streaming = false,
): string {
  let text = content;
  while (true) {
    const match = rolePrefix.exec(text);
    if (!match) break;
    const identity = (match[1] ?? match[2]!).trim();
    if (identity !== personaId && !uuid.test(identity)) break;
    text = text.slice(match[0].length);
  }
  if (streaming) {
    const prefix = text.replace(/^[\s\uFEFF]*/u, "");
    // A marker may span several SSE chunks. Keep it out of the live bubble
    // until it is complete; ordinary brackets/Markdown become visible as soon
    // as they no longer match a possible internal marker.
    if (
      ["[角色", "【角色"].some((start) => start.startsWith(prefix)) ||
      (prefix.length <= 210 &&
        /^(?:\[角色\s*[:：][^\]\r\n]*|【角色\s*[:：][^】\r\n]*)$/u.test(prefix))
    )
      return "";
  }
  return cleanMediaPlaceholders(text, streaming);
}

/** A read projection also cleans old messages without rewriting local history. */
export function readableMessage(message: Message): Message {
  if (message.senderType !== "assistant") return message;
  const content = assistantContent(
    message.content,
    message.senderPersonaId,
    message.status === "streaming",
  );
  return content === message.content ? message : { ...message, content };
}
