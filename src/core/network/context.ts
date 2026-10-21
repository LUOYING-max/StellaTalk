import type { ChatRequest, Message } from "../../data/models";
import { AppError } from "../error";

export const estimateTokens = (text: string): number =>
  Math.ceil(
    Array.from(text).reduce(
      (n, c) => n + (c.codePointAt(0)! > 127 ? 1 : 0.28),
      0,
    ),
  );

/** 按完整消息裁剪旧上下文，保留系统提示与最近的用户消息。 */
export function buildContext(
  system: string,
  messages: Message[],
  budget = 12000,
): ChatRequest["messages"] {
  const history = messages.filter(
    (m) =>
      m.content &&
      m.senderType !== "system" &&
      (m.status === "sent" || m.senderType === "user"),
  );
  const result: ChatRequest["messages"] = [];
  let available = Math.max(0, budget - estimateTokens(system) - 12);
  let lastUser = -1;
  for (let i = history.length - 1; i >= 0; i--)
    if (history[i]!.senderType === "user") {
      lastUser = i;
      break;
    }
  if (
    estimateTokens(system) + 12 > budget ||
    (lastUser !== -1 &&
      estimateTokens(history[lastUser]!.content) + 6 > available)
  )
    throw new AppError("CONTEXT_LENGTH");
  if (lastUser !== -1)
    available -= estimateTokens(history[lastUser]!.content) + 6;
  for (let i = history.length - 1; i >= 0; i--) {
    const message = history[i]!;
    const cost = estimateTokens(message.content) + 6;
    if (i !== lastUser && cost > available) {
      if (i < lastUser) break;
      continue;
    }
    result.unshift({
      role: message.senderType === "user" ? "user" : "assistant",
      content: message.content,
    });
    if (i !== lastUser) available -= cost;
  }
  if (system) result.unshift({ role: "system", content: system });
  return result;
}
