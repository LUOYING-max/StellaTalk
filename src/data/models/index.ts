export type ProviderType = "openai" | "anthropic" | "gemini";
export interface AiConnection {
  id: string;
  providerType: ProviderType;
  displayName: string;
  baseUrl: string;
  apiKeyRef: string;
  defaultModel: string;
  enabled: boolean;
  requestTimeoutMs: number;
  maxRetries: number;
  allowLocalHttp?: boolean;
  createdAt: number;
  updatedAt: number;
}
export interface CredentialRecord {
  id: string;
  ciphertext: string;
  salt: string;
  iv: string;
  kdfParams: { iterations: number; hash: string };
  algorithmVersion: number;
}
export interface Persona {
  id: string;
  name: string;
  avatar: string;
  description: string;
  systemPrompt: string;
  // 独立于会话历史的长期记忆，兼容尚未包含此字段的本地角色。
  memory?: string;
  connectionId: string;
  model: string;
  temperature: number;
  maxOutputTokens: number;
  memoryEnabled: boolean;
  createdAt: number;
  updatedAt: number;
}
export type ConversationKind = "private" | "group";
export interface Conversation {
  id: string;
  kind: ConversationKind;
  title: string;
  personaId?: string;
  spaceId?: string;
  summary?: string;
  chatBackground?: string;
  pinnedAt?: number;
  unread?: boolean;
  lastMessageAt: number;
  createdAt: number;
}
export interface Space {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  groupPrompt: string;
  turnPolicy: "round_robin" | "moderator" | "mention";
  maxRounds: number;
  maxCalls: number;
  maxOutputTokens: number;
  createdAt: number;
  updatedAt: number;
}
export interface SpaceMember {
  spaceId: string;
  personaId: string;
  sortOrder: number;
  isModerator: boolean;
}
export type MessageStatus =
  "sending" | "streaming" | "sent" | "failed" | "cancelled";
export interface MessageReplyReference {
  messageId: string;
  senderName: string;
  content: string;
}
export interface Message {
  id: string;
  conversationId: string;
  senderType: "user" | "assistant" | "system";
  senderPersonaId?: string;
  // 助理回复对应的原始用户消息，独立于展示用的引用快照。
  promptMessageId?: string;
  content: string;
  replyTo?: MessageReplyReference;
  // 提及用稳定角色 ID 保存，展示仍使用消息中的 @姓名。
  mentionPersonaIds?: string[];
  status: MessageStatus;
  providerType?: string;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  createdAt: number;
  completedAt?: number;
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
}
export interface Schedule {
  id: string;
  name: string;
  enabled: boolean;
  scheduleType: "once" | "daily" | "weekly";
  localTime: string;
  weekdays: number[];
  nextRunAt: number;
  timezone: string;
  targetType: "persona" | "space";
  targetId: string;
  prompt: string;
  notificationEnabled: boolean;
  missedPolicy: "skip" | "latest";
  createdAt: number;
  updatedAt: number;
}
export interface ScheduleRun {
  id: string;
  scheduleId: string;
  scheduledFor: number;
  startedAt: number;
  finishedAt?: number;
  status: "pending" | "running" | "success" | "failed" | "skipped";
  conversationId?: string;
  errorCode?: string;
  errorMessage?: string;
  leaseExpiresAt: number;
  retryOf?: string;
}
export interface Setting {
  key: string;
  value: unknown;
}
// 统一主题值，供设置、备份校验与旧数据迁移共用。
export const APP_THEMES = [
  "light",
  "dark",
  "starry",
  "sakura",
  "system",
] as const;
export type AppTheme = (typeof APP_THEMES)[number];
export function isAppTheme(value: unknown): value is AppTheme {
  return (
    typeof value === "string" && APP_THEMES.some((theme) => theme === value)
  );
}
export interface AppSettings {
  theme: AppTheme;
  userAvatar: string;
  userCover: string;
  userName: string;
  userSignature: string;
  historyEnabled: boolean;
  enterToSend: boolean;
  cancelWhenHidden: boolean;
}
export const DEFAULT_USER_SIGNATURE = "云间灵玉宇，千念筑一城";
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
}
export interface CompletionChunk {
  content: string;
  usage?: TokenUsage;
  done?: boolean;
}
export interface ChatRequest {
  model: string;
  messages: { role: "system" | "user" | "assistant"; content: string }[];
  temperature: number;
  maxOutputTokens: number;
}
export interface ProviderHealth {
  ok: boolean;
  latencyMs: number;
  models: string[];
  message: string;
}
export interface SafeError {
  code: string;
  safeMessage: string;
  retryable: boolean;
  httpStatus?: number;
  diagnosticId?: string;
  providerRequestId?: string;
}
export const uid = () => crypto.randomUUID();
