import {
  APP_THEMES,
  APP_LAYOUT_SIZES,
  BUBBLE_STYLES,
  DEFAULT_BUBBLE_STYLE,
  DEFAULT_LAYOUT_SIZE,
  DEFAULT_USER_SIGNATURE,
} from "../models";
import { validateAvatar } from "../../core/media/avatar";
import {
  DEFAULT_REPLY_SPEED,
  REPLY_SPEEDS,
} from "../../core/network/reply-pacing";
import { isCustomConversationPet } from "../../core/pet/custom";
import {
  validateBackground as validateCover,
  validatePersonaBackground as validatePersonaCover,
} from "../../core/media/background";
import { isStoredPersonaMediaLibrary } from "../../core/media/persona-library";
import { isPersonaMediaPackChoice } from "../../core/media/pack-selection";
import { isCustomThemeList, type CustomTheme } from "../../core/themes";
import {
  DEFAULT_CONVERSATION_PET_ID,
  isConversationPetId,
  isRetiredConversationPetId,
} from "../../core/pet/catalog";
import {
  mediaHeaderMatches,
  mediaSizeLimit,
  IMAGE_MIME_TYPES,
} from "../../core/media/attachments";
import type {
  AiConnection,
  Persona,
  Conversation,
  Space,
  SpaceMember,
  Message,
  Schedule,
  ScheduleRun,
  AppSettings,
  MediaRecord,
  Sticker,
  MessageAttachment,
} from "../models";

export interface BackupData {
  connections: AiConnection[];
  personas: Persona[];
  conversations: Conversation[];
  spaces: Space[];
  members: SpaceMember[];
  messages: Message[];
  schedules: Schedule[];
  runs: ScheduleRun[];
  settings: AppSettings;
  media: MediaRecord[];
  stickers: Sticker[];
}
type Rule = { validate: (value: unknown) => boolean; optional?: boolean };
type Shape = Record<string, Rule>;
const str = (max = 200, min = 0): Rule => ({
  validate: (value) =>
    typeof value === "string" && value.length >= min && value.length <= max,
});
const number = (min = 0, max = 8.64e15, integer = true): Rule => ({
  validate: (value) =>
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max &&
    (!integer || Number.isInteger(value)),
});
const bool: Rule = { validate: (value) => typeof value === "boolean" };
const one = (...values: string[]): Rule => ({
  validate: (value) => typeof value === "string" && values.includes(value),
});
const optional = (rule: Rule): Rule => ({ ...rule, optional: true });
const id = str(200, 1);
const stamp = { createdAt: number(), updatedAt: number() };
const attachmentShape: Shape = {
  id,
  kind: one("image", "sticker", "audio"),
  name: str(255, 1),
  mimeType: {
    validate: (value) => typeof value === "string" && mediaSizeLimit(value) > 0,
  },
  size: number(1, 10 * 1024 * 1024),
  width: optional(number(1, 16384)),
  height: optional(number(1, 16384)),
  durationMs: optional(number(0, 24 * 3600 * 1000)),
};
function matchesShape(
  value: unknown,
  shape: Shape,
): value is Record<string, unknown> {
  return (
    plain(value) &&
    Object.keys(value).every((key) => Object.hasOwn(shape, key)) &&
    Object.entries(shape).every(
      ([key, rule]) =>
        (value[key] === undefined && rule.optional) ||
        rule.validate(value[key]),
    )
  );
}
export function isMessageAttachment(
  value: unknown,
): value is MessageAttachment {
  if (!matchesShape(value, attachmentShape)) return false;
  const image = IMAGE_MIME_TYPES.includes(
    value.mimeType as (typeof IMAGE_MIME_TYPES)[number],
  );
  return (
    (value.size as number) <= mediaSizeLimit(value.mimeType as string) &&
    (value.kind === "audio" ? !image : image) &&
    (value.width === undefined ||
      value.height === undefined ||
      (value.width as number) * (value.height as number) <= 40_000_000)
  );
}
export const shapes = {
  connections: {
    id,
    providerType: one("openai", "anthropic", "gemini"),
    displayName: str(100, 1),
    baseUrl: str(2048, 1),
    apiKeyRef: id,
    defaultModel: str(200),
    enabled: bool,
    requestTimeoutMs: number(1000, 3_600_000),
    maxRetries: number(0, 5),
    allowLocalHttp: optional(bool),
    supportsImages: optional(bool),
    ...stamp,
  },
  personas: {
    id,
    name: str(100, 1),
    avatar: { validate: validateAvatar },
    cover: optional({ validate: validatePersonaCover }),
    mediaLibrary: optional({ validate: isStoredPersonaMediaLibrary }),
    mediaPackId: optional({
      validate: (value) =>
        isConversationPetId(value) && value.startsWith("character-"),
    }),
    mediaPackIds: optional({
      validate: (value) =>
        matchesShape(value, {
          image: optional({
            validate: (id) => isPersonaMediaPackChoice(id, "image"),
          }),
          sticker: optional({
            validate: (id) => isPersonaMediaPackChoice(id, "sticker"),
          }),
        }),
    }),
    description: str(2000),
    systemPrompt: str(100_000),
    memory: str(100_000),
    connectionId: str(),
    model: str(200),
    temperature: number(0, 2, false),
    maxOutputTokens: optional(number(1, 1_000_000)),
    memoryEnabled: bool,
    narrationEnabled: optional(bool),
    agent: optional({
      validate: (value) =>
        matchesShape(value, {
          enabled: bool,
          explicitlyDisabled: optional(bool),
          mediaExplicitlyDisabled: optional(bool),
          tools: {
            validate: (tools) =>
              Array.isArray(tools) &&
              tools.length <= 51 &&
              tools.filter((tool) => tool !== "send_media").length <= 50 &&
              new Set(tools).size === tools.length &&
              tools.every(
                (tool) =>
                  typeof tool === "string" &&
                  (/^(read_webpage|read_memory|search_chat_history|create_reminder|manage_moments|send_media)$/.test(
                    tool,
                  ) ||
                    /^mcp:[a-zA-Z0-9_-]{1,100}$/.test(tool)),
              ),
          },
          maxToolCalls: number(1, 6),
        }),
    }),
    voice: optional({
      validate: (value) =>
        matchesShape(value, {
          enabled: bool,
          connectionId: str(200),
          model: str(200),
          voice: str(200),
          speed: number(0.25, 4, false),
        }),
    }),
    ...stamp,
  },
  conversations: {
    id,
    kind: one("private", "group"),
    title: str(500, 1),
    personaId: optional(id),
    spaceId: optional(id),
    summary: optional(str(100_000)),
    chatBackground: optional({ validate: validateCover }),
    chatPetEnabled: optional(bool),
    chatPetId: optional({ validate: isConversationPetId }),
    customChatPet: optional({ validate: isCustomConversationPet }),
    pinnedAt: optional(number()),
    unread: optional(bool),
    unreadRevision: optional(number(0, Number.MAX_SAFE_INTEGER)),
    lastMessageAt: number(),
    createdAt: number(),
  },
  spaces: {
    id,
    name: str(100, 1),
    description: str(2000),
    icon: { validate: validateAvatar },
    color: str(100),
    groupPrompt: str(100_000),
    turnPolicy: one("round_robin", "moderator", "mention"),
    maxRounds: number(1, 20),
    maxCalls: number(1, 100),
    maxOutputTokens: optional(number(1, 1_000_000)),
    ...stamp,
  },
  members: {
    spaceId: id,
    personaId: id,
    sortOrder: number(0, 1000),
    isModerator: bool,
  },
  messages: {
    id,
    conversationId: id,
    senderType: one("user", "assistant", "system"),
    senderPersonaId: optional(id),
    hidden: optional(bool),
    promptMessageId: optional(id),
    content: str(2_000_000),
    attachments: optional({
      validate: (value) =>
        Array.isArray(value) &&
        value.length <= 10 &&
        value.every(isMessageAttachment) &&
        new Set(value.map((item) => item.id)).size === value.length,
    }),
    mentionPersonaIds: optional({
      validate: (value) =>
        Array.isArray(value) &&
        value.length <= 100 &&
        new Set(value).size === value.length &&
        value.every((entry) => id.validate(entry)),
    }),
    replyTo: optional({
      validate: (value) =>
        plain(value) &&
        Object.keys(value).length === 3 &&
        Object.keys(value).every((key) =>
          ["messageId", "senderName", "content"].includes(key),
        ) &&
        id.validate(value.messageId) &&
        str(100, 1).validate(value.senderName) &&
        str(4000).validate(value.content),
    }),
    status: one("sending", "streaming", "sent", "failed", "cancelled"),
    providerType: optional(str(100)),
    model: optional(str(200)),
    promptTokens: optional(number()),
    completionTokens: optional(number()),
    promptCacheHitTokens: optional(number()),
    promptCacheMissTokens: optional(number()),
    createdAt: number(),
    completedAt: optional(number()),
    errorCode: optional(str(100)),
    errorMessage: optional(str(1000)),
    durationMs: optional(number()),
    toolExecutions: optional({
      validate: (value) =>
        Array.isArray(value) &&
        value.length <= 12 &&
        new Set(value.map((entry) => (plain(entry) ? entry.id : undefined)))
          .size === value.length &&
        value.every((entry) =>
          matchesShape(entry, {
            id,
            name: str(200, 1),
            label: str(200, 1),
            status: one(
              "running",
              "success",
              "error",
              "cancelled",
              "awaiting_confirmation",
              "rejected",
            ),
            startedAt: number(),
            completedAt: optional(number()),
            summary: optional(str(2000)),
            arguments: optional(str(16384)),
          }),
        ),
    }),
  },
  schedules: {
    id,
    name: str(100, 1),
    enabled: bool,
    scheduleType: one("once", "daily", "weekly"),
    localTime: {
      validate: (value) =>
        typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value),
    },
    weekdays: {
      validate: (value) =>
        Array.isArray(value) &&
        value.length <= 7 &&
        new Set(value).size === value.length &&
        value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6),
    },
    nextRunAt: number(),
    timezone: str(100, 1),
    targetType: one("persona", "space"),
    targetId: id,
    prompt: str(100_000, 1),
    notificationEnabled: bool,
    missedPolicy: one("skip", "latest"),
    ...stamp,
  },
  runs: {
    id,
    scheduleId: id,
    scheduledFor: number(),
    startedAt: number(),
    finishedAt: optional(number()),
    status: one("pending", "running", "success", "failed", "skipped"),
    conversationId: optional(id),
    errorCode: optional(str(100)),
    errorMessage: optional(str(1000)),
    leaseExpiresAt: number(),
    retryOf: optional(id),
  },
  settings: {
    theme: one(...APP_THEMES),
    customThemes: { validate: isCustomThemeList },
    activeCustomThemeId: str(64),
    layoutSize: one(...APP_LAYOUT_SIZES),
    bubbleStyle: one(...BUBBLE_STYLES),
    userAvatar: { validate: validateAvatar },
    userCover: { validate: validateCover },
    userName: {
      validate: (value) =>
        typeof value === "string" &&
        value.trim().length > 0 &&
        value.length <= 40,
    },
    userSignature: str(500),
    historyEnabled: bool,
    enterToSend: bool,
    cancelWhenHidden: bool,
    replySpeed: one(...REPLY_SPEEDS),
  },
  media: {
    id,
    blob: { validate: (value) => value instanceof Blob },
    mimeType: {
      validate: (value) =>
        typeof value === "string" && mediaSizeLimit(value) > 0,
    },
    size: number(1, 10 * 1024 * 1024),
    name: str(255, 1),
    width: optional(number(1, 16384)),
    height: optional(number(1, 16384)),
    durationMs: optional(number(0, 24 * 3600 * 1000)),
    sha256: optional({
      validate: (value) =>
        typeof value === "string" && /^[a-f0-9]{64}$/.test(value),
    }),
    createdAt: number(),
  },
  stickers: {
    id,
    mediaId: id,
    name: str(255, 1),
    createdAt: number(),
    lastUsedAt: optional(number()),
    packId: optional({
      validate: (value) =>
        typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value),
    }),
    packName: optional(str(100, 1)),
    packRevision: optional(number(1, Number.MAX_SAFE_INTEGER)),
    packItemId: optional({
      validate: (value) =>
        typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value),
    }),
    packInstalledAt: optional(number()),
    packItemCount: optional(number(1, 200)),
  },
} satisfies Record<string, Shape>;
export type EntityName = keyof typeof shapes;

export function plain(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
export function invalid(message: string): never {
  throw new Error(`本地数据校验失败：${message}`);
}

export function validateRecord<T>(
  name: EntityName,
  input: unknown,
  strict = true,
): T {
  if (!plain(input)) invalid(`${name} 应为对象。`);
  const shape: Shape = shapes[name];
  if (
    strict &&
    Object.keys(input).some(
      (key) => !Object.prototype.hasOwnProperty.call(shape, key),
    )
  )
    invalid(`${name} 含有不支持的字段。`);
  const result: Record<string, unknown> = {};
  for (const [key, rule] of Object.entries(shape)) {
    // 旧设置和 v2 备份的新字段使用默认值，其他必填校验保持严格。
    let value =
      input[key] === undefined && name === "settings" && key === "layoutSize"
        ? DEFAULT_LAYOUT_SIZE
        : name === "conversations" &&
            key === "kind" &&
            input.kind === "task_run"
          ? input.personaId && !input.spaceId
            ? "private"
            : input.spaceId && !input.personaId
              ? "group"
              : input[key]
          : input[key] === undefined &&
              name === "settings" &&
              key === "userSignature"
            ? DEFAULT_USER_SIGNATURE
            : input[key] === undefined &&
                name === "personas" &&
                key === "memoryEnabled"
              ? true
              : input[key] === undefined &&
                  name === "settings" &&
                  key === "userName"
                ? "我"
                : input[key] === undefined &&
                    ((name === "settings" &&
                      (key === "userAvatar" || key === "userCover")) ||
                      (name === "personas" && key === "memory"))
                  ? ""
                  : input[key];
    if (name === "settings" && value === undefined) {
      if (key === "customThemes") value = [];
      if (key === "activeCustomThemeId") value = "";
      if (key === "replySpeed") value = DEFAULT_REPLY_SPEED;
      if (key === "bubbleStyle") value = DEFAULT_BUBBLE_STYLE;
    }
    if (
      name === "conversations" &&
      key === "chatPetId" &&
      isRetiredConversationPetId(value)
    )
      value = DEFAULT_CONVERSATION_PET_ID;
    // Retired persona output limits must not prevent an old backup from saving.
    if (
      name === "personas" &&
      key === "maxOutputTokens" &&
      !rule.validate(value)
    )
      continue;
    if (value === undefined && rule.optional) continue;
    if (!rule.validate(value)) invalid(`${name}.${key} 格式无效。`);
    result[key] = value;
  }
  if (
    name === "settings" &&
    result.activeCustomThemeId &&
    !(result.customThemes as CustomTheme[]).some(
      (theme) => theme.id === result.activeCustomThemeId,
    )
  )
    invalid("settings.activeCustomThemeId 引用的主题不存在。");
  if (name === "spaces") delete result.maxOutputTokens;
  if (name === "stickers") {
    const fields = [
      "packId",
      "packName",
      "packRevision",
      "packItemId",
      "packInstalledAt",
    ];
    const count = fields.filter((key) => result[key] !== undefined).length;
    if (count !== 0 && count !== fields.length)
      invalid("表情包归属信息不完整。");
    if (count === 0 && result.packItemCount !== undefined)
      invalid("表情包归属信息不完整。");
  }
  if (
    name === "conversations" &&
    result.chatPetId !== undefined &&
    result.customChatPet !== undefined
  )
    invalid("conversations.customChatPet 不能与内置宠物同时设置。");
  if (name === "connections") {
    if (result.supportsImages === undefined) result.supportsImages = true;
    let url: URL;
    try {
      url = new URL(String(result.baseUrl));
    } catch {
      invalid("服务地址无效。");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && local && result.allowLocalHttp))
    )
      invalid("服务地址必须为 HTTPS，不能包含凭据或查询参数。");
  }
  if (name === "schedules") {
    try {
      new Intl.DateTimeFormat("en", {
        timeZone: String(result.timezone),
      }).format();
    } catch {
      invalid("任务时区无效。");
    }
    if (
      result.scheduleType === "weekly" &&
      !(result.weekdays as number[]).length
    )
      invalid("每周任务至少选择一天。");
  }
  if (
    name === "messages" &&
    result.promptMessageId &&
    result.senderType !== "assistant"
  )
    invalid("仅助理回复可关联原始用户消息。");
  if (
    name === "media" &&
    ((result.blob as Blob).type !== result.mimeType ||
      (result.blob as Blob).size !== result.size ||
      (result.size as number) > mediaSizeLimit(String(result.mimeType)))
  )
    invalid("媒体内容与元数据不符。");
  if (
    name === "media" &&
    result.width !== undefined &&
    result.height !== undefined &&
    (result.width as number) * (result.height as number) > 40_000_000
  )
    invalid("媒体像素尺寸过大。");
  return result as T;
}

export const DEFAULT_SETTINGS: AppSettings = {
  theme: "light",
  customThemes: [],
  activeCustomThemeId: "",
  layoutSize: DEFAULT_LAYOUT_SIZE,
  bubbleStyle: DEFAULT_BUBBLE_STYLE,
  userAvatar: "",
  userCover: "",
  userName: "我",
  userSignature: DEFAULT_USER_SIGNATURE,
  historyEnabled: true,
  enterToSend: true,
  cancelWhenHidden: false,
  replySpeed: DEFAULT_REPLY_SPEED,
};
export const BACKUP_VERSION = 3;
export const MAX_BACKUP_BYTES = 128 * 1024 * 1024;

export function validateReferences(data: BackupData) {
  const ids = <T extends { id: string }>(values: T[], label: string) => {
    const set = new Set(values.map((item) => item.id));
    if (set.size !== values.length) invalid(`${label} 存在重复标识。`);
    return set;
  };
  const connections = ids(data.connections, "连接");
  const personas = ids(data.personas, "角色");
  const conversations = ids(data.conversations, "会话");
  const spaces = ids(data.spaces, "空间");
  const schedules = ids(data.schedules, "任务");
  const runs = ids(data.runs, "运行记录");
  const media = new Map((data.media ?? []).map((item) => [item.id, item]));
  ids(data.media ?? [], "媒体");
  ids(data.stickers ?? [], "表情");
  ids(data.messages, "消息");
  const messageById = new Map(
    data.messages.map((message) => [message.id, message]),
  );
  if (
    new Set(data.connections.map((item) => item.apiKeyRef)).size !==
    data.connections.length
  )
    invalid("不同连接不能共享凭据标识。");
  for (const persona of data.personas) {
    if (persona.connectionId && !connections.has(persona.connectionId))
      invalid("角色引用了不存在的连接。");
    if (
      persona.voice?.connectionId &&
      !connections.has(persona.voice.connectionId)
    )
      invalid("角色语音引用了不存在的连接。");
  }
  const packMemberships = new Map<
    string,
    { name: string; revision: number; installedAt: number; items: Set<string> }
  >();
  for (const sticker of data.stickers ?? []) {
    const record = media.get(sticker.mediaId);
    if (!record || !record.mimeType.startsWith("image/"))
      invalid("表情引用的图片不存在。");
    if (sticker.packId) {
      let pack = packMemberships.get(sticker.packId);
      if (!pack) {
        pack = {
          name: sticker.packName!,
          revision: sticker.packRevision!,
          installedAt: sticker.packInstalledAt!,
          items: new Set(),
        };
        packMemberships.set(sticker.packId, pack);
      }
      if (
        pack.name !== sticker.packName ||
        pack.revision !== sticker.packRevision ||
        pack.installedAt !== sticker.packInstalledAt ||
        pack.items.has(sticker.packItemId!) ||
        pack.items.size >= 200
      )
        invalid("表情包成员信息不一致或重复。");
      pack.items.add(sticker.packItemId!);
    }
  }
  for (const conversation of data.conversations) {
    if (conversation.personaId && !personas.has(conversation.personaId))
      invalid("会话角色不存在。");
    if (conversation.spaceId && !spaces.has(conversation.spaceId))
      invalid("会话空间不存在。");
    if (
      conversation.kind === "private" &&
      (!conversation.personaId || conversation.spaceId)
    )
      invalid("私聊必须且仅引用一个角色。");
    if (
      conversation.kind === "group" &&
      (!conversation.spaceId || conversation.personaId)
    )
      invalid("群聊必须且仅引用一个空间。");
  }
  const memberKeys = new Set<string>();
  for (const member of data.members) {
    const key = JSON.stringify([member.spaceId, member.personaId]);
    if (memberKeys.has(key)) invalid("空间中有重复成员。");
    memberKeys.add(key);
    if (!spaces.has(member.spaceId) || !personas.has(member.personaId))
      invalid("空间成员引用不存在。");
  }
  for (const space of data.spaces)
    if (
      data.members.filter(
        (member) => member.spaceId === space.id && member.isModerator,
      ).length > 1
    )
      invalid("一个空间只能设置一位主持人。");
  for (const message of data.messages) {
    for (const attachment of message.attachments ?? []) {
      const record = media.get(attachment.id);
      if (
        !record ||
        record.mimeType !== attachment.mimeType ||
        record.size !== attachment.size
      )
        invalid("消息附件引用不存在或元数据不一致。");
    }
    if (
      !conversations.has(message.conversationId) ||
      (message.senderPersonaId && !personas.has(message.senderPersonaId))
    )
      invalid("消息引用不存在。");
    const prompt = message.promptMessageId
      ? messageById.get(message.promptMessageId)
      : undefined;
    // 原问题可被删除，快照中保留的可选关联不阻止备份恢复。
    if (
      prompt &&
      (prompt.senderType !== "user" ||
        prompt.conversationId !== message.conversationId)
    )
      invalid("回复关联的原问题无效。");
  }
  for (const schedule of data.schedules)
    if (
      !(schedule.targetType === "persona" ? personas : spaces).has(
        schedule.targetId,
      )
    )
      invalid("任务执行目标不存在。");
  const slots = new Set<string>();
  for (const run of data.runs) {
    if (
      !schedules.has(run.scheduleId) ||
      (run.conversationId && !conversations.has(run.conversationId)) ||
      (run.retryOf && (!runs.has(run.retryOf) || run.retryOf === run.id))
    )
      invalid("运行记录引用不存在或指向自身。");
    const slot = JSON.stringify([run.scheduleId, run.scheduledFor]);
    if (slots.has(slot)) invalid("任务运行时点重复。");
    slots.add(slot);
  }
}

export function parseBackup(
  text: string,
  legacyConversationIds?: Set<string>,
): BackupData {
  if (
    typeof text !== "string" ||
    text.length > MAX_BACKUP_BYTES ||
    new TextEncoder().encode(text).byteLength > MAX_BACKUP_BYTES
  )
    invalid("备份文件超过 128 MB。");
  let document: unknown;
  try {
    document = JSON.parse(text);
  } catch {
    invalid("备份不是有效的 JSON。");
  }
  if (
    !plain(document) ||
    Object.keys(document).some(
      (key) => !["version", "exportedAt", "data"].includes(key),
    ) ||
    (document.version !== 2 && document.version !== BACKUP_VERSION) ||
    typeof document.exportedAt !== "number" ||
    !Number.isFinite(document.exportedAt) ||
    !plain(document.data)
  )
    invalid("备份版本或结构不支持。");
  const raw = document.data;
  const keys = [
    "connections",
    "personas",
    "conversations",
    "spaces",
    "members",
    "messages",
    "schedules",
    "runs",
    "stickers",
  ] as const;
  if (
    Object.keys(raw).some(
      (key) =>
        ![...keys, "settings", "media"].includes(key as (typeof keys)[number]),
    )
  )
    invalid("备份含有不支持的数据表。");
  const result = {} as BackupData;
  for (const key of keys) {
    const values =
      raw[key] ??
      (document.version === 2 && key === "stickers" ? [] : undefined);
    if (
      !Array.isArray(values) ||
      values.length > (key === "messages" ? 100_000 : 10_000)
    )
      invalid(`${key} 数量或格式无效。`);
    (result[key] as unknown[]) = values.map((value) =>
      validateRecord(key, value),
    );
    if (key === "conversations" && legacyConversationIds)
      for (const value of values)
        if (
          plain(value) &&
          value.kind === "task_run" &&
          typeof value.id === "string"
        )
          legacyConversationIds.add(value.id);
  }
  const rawMedia = raw.media ?? (document.version === 2 ? [] : undefined);
  if (!Array.isArray(rawMedia) || rawMedia.length > 10000)
    invalid("媒体数量或格式无效。");
  result.media = rawMedia.map((value) => {
    if (
      !plain(value) ||
      Object.keys(value).some(
        (key) =>
          ![
            "id",
            "mimeType",
            "size",
            "name",
            "width",
            "height",
            "durationMs",
            "sha256",
            "createdAt",
            "data",
          ].includes(key),
      ) ||
      typeof value.data !== "string" ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value.data) ||
      value.data.length % 4 !== 0
    )
      invalid("媒体备份格式无效。");
    let bytes: Uint8Array;
    try {
      const binary = atob(value.data);
      if (btoa(binary) !== value.data) invalid("媒体编码无效。");
      bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    } catch {
      invalid("媒体编码无效。");
    }
    if (!mediaHeaderMatches(String(value.mimeType), bytes))
      invalid("媒体内容与格式不符。");
    const metadata = { ...value };
    delete metadata.data;
    return validateRecord<MediaRecord>("media", {
      ...metadata,
      blob: new Blob([new Uint8Array(bytes).buffer], {
        type: String(value.mimeType),
      }),
    });
  });
  result.settings = validateRecord("settings", raw.settings);
  validateReferences(result);
  return result;
}
