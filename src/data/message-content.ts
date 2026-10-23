import type { Message } from "./models";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const rolePrefix =
  /^[\s\uFEFF]*(?:\[角色\s*[:：]\s*([^\]\r\n]{1,200})\]|【角色\s*[:：]\s*([^】\r\n]{1,200})】)[ \t]*(?:\r?\n)?/u;

/** Remove only the app's leading identity markers, never ordinary role prose. */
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
  return text;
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
