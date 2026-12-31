import type { ConversationPetId } from "../../core/pet/catalog";
import type { CustomTheme } from "../../core/themes";

export type { CustomTheme } from "../../core/themes";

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
  // 图片发送开关默认开启；旧配置缺字段等同开启，显式 false 保留用户选择。
  supportsImages?: boolean;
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
export interface AgentConfiguration {
  enabled: boolean;
  // Distinguishes a user choice from the old editor's automatic false/[] default.
  explicitlyDisabled?: boolean;
  // Missing on older partners; only an explicit opt-out disables default media.
  mediaExplicitlyDisabled?: boolean;
  tools: string[];
  maxToolCalls: number;
}
export interface ToolExecution {
  id: string;
  name: string;
  label: string;
  status:
    | "running"
    | "success"
    | "error"
    | "cancelled"
    | "awaiting_confirmation"
    | "rejected";
  startedAt: number;
  completedAt?: number;
  summary?: string;
  arguments?: string;
}
export interface Persona {
  id: string;
  name: string;
  avatar: string;
  // A private inline bitmap; absent or empty keeps the default Moments cover.
  cover?: string;
  mediaLibrary?: PersonaMedia[];
  // Per-device bindings; either kind may be "conversation-pet" to follow the chat pet.
  // Missing both bindings defaults images and stickers to the pet; an empty map opts out.
  mediaPackId?: string;
  mediaPackIds?: Partial<Record<"image" | "sticker", string>>;
  description: string;
  systemPrompt: string;
  // 独立于会话历史的长期记忆，兼容尚未包含此字段的本地角色。
  memory?: string;
  connectionId: string;
  model: string;
  temperature: number;
  // Legacy backups may contain this setting. Chat generation ignores it.
  maxOutputTokens?: number;
  memoryEnabled: boolean;
  // Older partners default to direct dialogue without narration.
  narrationEnabled?: boolean;
  // Missing configuration uses the partner's built-in capabilities.
  agent?: AgentConfiguration;
  voice?: {
    enabled: boolean;
    connectionId: string;
    model: string;
    voice: string;
    speed: number;
  };
  createdAt: number;
  updatedAt: number;
}
export interface PersonaMedia {
  id: string;
  kind: "image" | "sticker";
  name: string;
  tags?: string[];
  category?: string;
  // Missing means general-purpose within this partner's library.
  characterId?: string;
  url: string;
  createdAt: number;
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
  chatPetEnabled?: boolean;
  chatPetId?: ConversationPetId;
  customChatPet?: import("../../core/pet/custom").CustomConversationPet;
  pinnedAt?: number;
  unread?: boolean;
  unreadRevision?: number;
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
  // 只兼容旧群聊数据，执行时忽略，保存和备份时移除。
  maxOutputTokens?: number;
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
export interface MessageAttachment {
  id: string;
  kind: "image" | "sticker" | "audio";
  name: string;
  mimeType: string;
  size: number;
  width?: number;
  height?: number;
  durationMs?: number;
}
export interface MediaRecord {
  id: string;
  blob: Blob;
  mimeType: string;
  size: number;
  name: string;
  width?: number;
  height?: number;
  durationMs?: number;
  sha256?: string;
  createdAt: number;
}
export interface Sticker {
  id: string;
  mediaId: string;
  name: string;
  createdAt: number;
  lastUsedAt?: number;
  /** Downloaded packs own memberships, while media blobs may be shared. */
  packId?: string;
  packName?: string;
  packRevision?: number;
  packItemId?: string;
  packInstalledAt?: number;
  packItemCount?: number;
}
export interface Message {
  id: string;
  conversationId: string;
  senderType: "user" | "assistant" | "system";
  senderPersonaId?: string;
  // 定时任务触发输入保留为模型上下文，不在聊天界面展示。
  hidden?: boolean;
  // 助理回复对应的原始用户消息，独立于展示用的引用快照。
  promptMessageId?: string;
  content: string;
  attachments?: MessageAttachment[];
  replyTo?: MessageReplyReference;
  // 提及用稳定角色 ID 保存，展示仍使用消息中的 @姓名。
  mentionPersonaIds?: string[];
  status: MessageStatus;
  providerType?: string;
  model?: string;
  promptTokens?: number;
  completionTokens?: number;
  promptCacheHitTokens?: number;
  promptCacheMissTokens?: number;
  createdAt: number;
  completedAt?: number;
  errorCode?: string;
  errorMessage?: string;
  durationMs?: number;
  toolExecutions?: ToolExecution[];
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
export const APP_LAYOUT_SIZES = ["compact", "standard", "comfortable"] as const;
export type AppLayoutSize = (typeof APP_LAYOUT_SIZES)[number];
export const DEFAULT_LAYOUT_SIZE: AppLayoutSize = "compact";
export function isAppLayoutSize(value: unknown): value is AppLayoutSize {
  return (
    typeof value === "string" && APP_LAYOUT_SIZES.some((size) => size === value)
  );
}
export const BUBBLE_STYLES = ["classic", "combined"] as const;
export type BubbleStyle = (typeof BUBBLE_STYLES)[number];
export const DEFAULT_BUBBLE_STYLE: BubbleStyle = "classic";
export interface AppSettings {
  theme: AppTheme;
  customThemes?: CustomTheme[];
  activeCustomThemeId?: string;
  layoutSize: AppLayoutSize;
  bubbleStyle?: BubbleStyle;
  userAvatar: string;
  userCover: string;
  userName: string;
  userSignature: string;
  historyEnabled: boolean;
  enterToSend: boolean;
  cancelWhenHidden: boolean;
  replySpeed?: import("../../core/network/reply-pacing").ReplySpeed;
}
export const DEFAULT_USER_SIGNATURE = "云间灵玉宇，千念筑一城";
export interface TokenUsage {
  promptTokens: number;
  completionTokens: number;
  promptCacheHitTokens?: number;
  promptCacheMissTokens?: number;
}
export interface GeneratedImage {
  mimeType: string;
  // Base64 payload without the data: URI prefix.
  data: string;
  name?: string;
  kind?: "image" | "sticker";
}
export interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export interface ToolCall {
  id: string;
  name: string;
  arguments: string;
  thoughtSignature?: string;
  providerMetadata?: Record<string, unknown>;
}
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content:
    | string
    | (
        | { type: "text"; text: string }
        | { type: "image_url"; image_url: { url: string } }
      )[];
  toolCalls?: ToolCall[];
  toolCallId?: string;
  reasoningContent?: string;
  providerMetadata?: Record<string, unknown>;
}
export interface CompletionChunk {
  content: string;
  usage?: TokenUsage;
  done?: boolean;
  // Image parts returned by models or successfully executed media tools.
  images?: GeneratedImage[];
  // Complete calls are emitted once, after the provider response ends.
  toolCalls?: ToolCall[];
  reasoningContent?: string;
  providerMetadata?: Record<string, unknown>;
}
export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  temperature: number;
  // Internal probes and summaries may request a bounded response.
  maxOutputTokens?: number;
  tools?: ToolDefinition[];
  toolChoice?: "auto" | "none";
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
