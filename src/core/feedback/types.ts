export interface FeedbackMessage {
  id: string;
  sequence: number;
  senderRole: "user" | "admin";
  body: string;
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

export interface FeedbackInput {
  clientRequestId: string;
  body: string;
}

export function normalizeFeedbackBody(body: string): string {
  const value = body.replace(/\r\n?/g, "\n").trim();
  if (!value || Array.from(value).length > 4000)
    throw new Error("请填写 1–4000 字的反馈内容。");
  return value;
}

/** Keep the same id on a network retry, but never reuse it for edited text. */
export function feedbackSubmission(
  body: string,
  threadId: string,
  previous?: FeedbackInput & { threadId: string },
) {
  const value = normalizeFeedbackBody(body);
  return previous?.body === value && previous.threadId === threadId
    ? previous
    : { body: value, threadId, clientRequestId: crypto.randomUUID() };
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
