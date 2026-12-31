import { ref } from "vue";
import { releaseAttachmentMedia, retainAttachmentMedia } from "./attachments";
import type { MessageAttachment } from "../../data/models";

const drafts = new Map<string, MessageAttachment[]>();
export const sharedDraftRevision = ref(0);
export function queueSharedDraft(
  conversationId: string,
  attachments: MessageAttachment[],
) {
  const current = drafts.get(conversationId) ?? [];
  const next = [
    ...new Map(
      [...current, ...attachments].map((attachment) => [
        attachment.id,
        attachment,
      ]),
    ).values(),
  ];
  if (next.length > 4)
    throw new Error("每条消息最多添加 4 张图片或表情，请先发送已有草稿。");
  retainAttachmentMedia(`shared-draft:${conversationId}`, next);
  drafts.set(conversationId, next);
  sharedDraftRevision.value++;
}
export function takeSharedDraft(
  conversationId: string,
  capacity = 4,
): MessageAttachment[] {
  const attachments = drafts.get(conversationId) ?? [];
  if (attachments.length > capacity) return [];
  drafts.delete(conversationId);
  // The consumer retains these synchronously before its next asynchronous work.
  releaseAttachmentMedia(`shared-draft:${conversationId}`);
  return attachments;
}
export function pruneSharedDrafts(
  conversationIds: readonly string[],
): string[] {
  const existing = new Set(conversationIds);
  const removed: string[] = [];
  for (const [conversationId, attachments] of drafts) {
    if (existing.has(conversationId)) continue;
    removed.push(...attachments.map((attachment) => attachment.id));
    drafts.delete(conversationId);
    releaseAttachmentMedia(`shared-draft:${conversationId}`);
  }
  return removed;
}
