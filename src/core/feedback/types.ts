export interface FeedbackAttachment {
  id: string;
  kind: "image";
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
}

export interface FeedbackMessage {
  id: string;
  sequence: number;
  threadId?: string;
  senderRole: "user" | "admin";
  body: string;
  attachments?: FeedbackAttachment[];
  createdAt: string;
}

export interface FeedbackThread {
  id: string;
  userId: string;
  username: string;
  displayName: string;
  preview: string;
  createdAt: string;
  updatedAt: string;
  lastSenderRole: "user" | "admin";
  messageCount: number;
  unreadCount: number;
  needsReply: boolean;
}

export interface FeedbackPage {
  items: FeedbackThread[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
  unreadCount: number;
}

export interface FeedbackDetail {
  thread: FeedbackThread;
  messages: FeedbackMessage[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
}

export interface FeedbackConversationMessage extends FeedbackMessage {
  threadId: string;
  senderRole: "user" | "admin";
}

/** Newest first; the conversation view reverses each page for display. */
export interface FeedbackConversation {
  items: FeedbackConversationMessage[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
  latestThreadId: string | null;
  unreadCount: number;
}

export interface FeedbackAttachmentInput {
  dataUrl: string;
}

export interface FeedbackInput {
  clientRequestId: string;
  body: string;
  attachments?: FeedbackAttachmentInput[];
}

export function normalizeFeedbackBody(
  body: string,
  attachmentCount = 0,
): string {
  const value = body.replace(/\r\n?/g, "\n").trim();
  if ((!value && attachmentCount === 0) || Array.from(value).length > 4000)
    throw new Error("请填写 1–4000 字的反馈内容。");
  return value;
}

/** Keep the same id on a network retry, but never reuse it for edited content. */
export function feedbackSubmission(
  body: string,
  threadId: string,
  previous?: FeedbackInput & { threadId: string },
  attachments: FeedbackAttachmentInput[] = [],
) {
  const value = normalizeFeedbackBody(body, attachments.length);
  const signature = attachments.map((item) => item.dataUrl).join("|");
  const previousSignature = previous?.attachments?.map((item) => item.dataUrl).join("|") ?? "";
  return previous?.body === value &&
    previous.threadId === threadId &&
    previousSignature === signature
    ? previous
    : {
        body: value,
        threadId,
        clientRequestId: crypto.randomUUID(),
        attachments: attachments.length ? attachments : undefined,
      };
}

export function feedbackDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "时间暂不可用"
    : new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(date);
}
