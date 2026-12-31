import { activeAccountId } from "../../data/db";
import type { Message } from "../../data/models";
import { readableMessage } from "../../data/message-content";
import { authState } from "../auth/session";
import { showTaskCompletionNotification } from "../platform/notifications";
import { isConversationBeingRead } from "./conversation-reading";
import { isApplicationVisible } from "../platform/app-visibility";

export const INCOMING_MESSAGE_EVENT = "stellatalk:incoming-message";

export interface IncomingMessageEvent {
  accountId: string | null;
  message: Message;
  sender: { name: string; avatar?: string };
  conversationTitle?: string;
}

function messagePreview(message: Message): string {
  const content = readableMessage(message).content.trim();
  if (content) return content;
  const kinds = new Set(message.attachments?.map((item) => item.kind));
  return [
    kinds.has("image") ? "[图片]" : "",
    kinds.has("sticker") ? "[表情]" : "",
    kinds.has("audio") ? "[语音]" : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Deliver completed replies immediately through the same system channel as tasks. */
export function installIncomingMessageNotifications(): () => void {
  let disposed = false;
  const handled = new Set<string>();
  const receive = (event: Event) => {
    const detail = (event as CustomEvent<IncomingMessageEvent>).detail;
    const message = detail?.message;
    if (
      disposed ||
      !message?.id ||
      !message.conversationId ||
      message.senderType !== "assistant" ||
      message.status !== "sent" ||
      message.hidden ||
      !detail.sender ||
      detail.accountId !== (activeAccountId() ?? null)
    )
      return;
    const key = JSON.stringify([detail.accountId, message.id]);
    if (handled.has(key)) return;
    handled.add(key);
    if (handled.size > 1000) handled.delete(handled.values().next().value!);
    const content = messagePreview(message);
    if (
      !content ||
      isApplicationVisible() ||
      isConversationBeingRead(message.conversationId)
    )
      return;
    const token = authState.accessToken;
    const canShow = () =>
      !disposed &&
      detail.accountId === (activeAccountId() ?? null) &&
      authState.accessToken === token &&
      !isApplicationVisible() &&
      !isConversationBeingRead(message.conversationId);
    void showTaskCompletionNotification(
      "新消息",
      `chat:${key}`,
      message.conversationId,
      {
        senderName: detail.sender.name || "AI 伙伴",
        avatar: detail.sender.avatar,
        content,
        conversationTitle: detail.conversationTitle,
      },
      canShow,
    ).catch(() => {});
  };
  window.addEventListener(INCOMING_MESSAGE_EVENT, receive);
  return () => {
    disposed = true;
    handled.clear();
    window.removeEventListener(INCOMING_MESSAGE_EVENT, receive);
  };
}
