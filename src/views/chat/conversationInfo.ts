import { activeAccountId } from "../../data/db";
import type {
  MessageAttachment,
  MessageReplyReference,
} from "../../data/models";

export const conversationActions = [
  "history",
  "background",
  "reset-background",
  "summary",
  "export",
] as const;
export type ConversationAction = (typeof conversationActions)[number];

interface InfoDraft {
  text: string;
  attachments: MessageAttachment[];
  reply?: MessageReplyReference;
  scrollTop?: number;
}
const drafts = new Map<string, InfoDraft>();
const key = (id: string) => `${activeAccountId() || "local"}:${id}`;

export function rememberInfoDraft(id: string, draft: InfoDraft) {
  drafts.set(key(id), JSON.parse(JSON.stringify(draft)) as InfoDraft);
  if (drafts.size > 8) drafts.delete(drafts.keys().next().value!);
}
export function takeInfoDraft(id: string): InfoDraft | undefined {
  const value = drafts.get(key(id));
  drafts.delete(key(id));
  return value;
}
