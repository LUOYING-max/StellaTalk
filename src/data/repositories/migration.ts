import { isAppTheme, isAppLayoutSize } from "../models";
import type {
  AiConnection,
  Persona,
  Space,
  Conversation,
  Message,
  Schedule,
  ScheduleRun,
} from "../models";
import {
  DEFAULT_SETTINGS,
  MAX_BACKUP_BYTES,
  invalid,
  plain,
  validateRecord,
  validateReferences,
  type BackupData,
} from "./validation";

export const LEGACY_KEY = "stellatalk:mvp:v1";
export const MIGRATION_MARKER = "migration:legacy:v1";
type Legacy = Record<string, unknown>;
const text = (value: unknown, fallback = "") =>
  typeof value === "string" ? value : fallback;
function date(value: unknown, fallback: number): number {
  const stamp =
    typeof value === "number"
      ? value
      : typeof value === "string"
        ? Date.parse(value)
        : fallback;
  if (!Number.isFinite(stamp) || stamp < 0)
    invalid("旧版时间字段无效，原始数据未修改。");
  return stamp;
}
function list(root: Legacy, key: string): Legacy[] {
  const value = root[key];
  if (value === undefined) return [];
  if (
    !Array.isArray(value) ||
    value.length > (key === "messages" ? 100_000 : 10_000) ||
    value.some((item) => !plain(item))
  )
    invalid(`旧版 ${key} 格式无效，原始数据未修改。`);
  return value as Legacy[];
}
function strings(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string"))
    invalid("旧版关联列表无效。");
  return value as string[];
}

export function migrateLegacy(source: string, now = Date.now()): BackupData {
  if (
    source.length > MAX_BACKUP_BYTES ||
    new TextEncoder().encode(source).byteLength > MAX_BACKUP_BYTES
  )
    invalid("旧版本地数据超过 128 MB，请先备份。");
  let old: unknown;
  try {
    old = JSON.parse(source);
  } catch {
    invalid("旧版本地数据不是有效的 JSON，原始数据未修改。");
  }
  if (!plain(old)) invalid("旧版本地数据格式无效。");
  const data: BackupData = {
    connections: [],
    personas: [],
    conversations: [],
    spaces: [],
    members: [],
    messages: [],
    schedules: [],
    runs: [],
    media: [],
    stickers: [],
    settings: { ...DEFAULT_SETTINGS },
  };
  const legacyConnections = list(old, "connections");
  const legacyPersonas = list(old, "personas");
  const legacyConversations = list(old, "conversations");
  const legacySpaces = list(old, "spaces");
  for (const connection of legacyConnections) {
    const provider = text(connection.provider, "mock")
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
    if (provider === "mock") continue;
    if (
      ![
        "deepseek",
        "openai",
        "openai_compatible",
        "anthropic",
        "gemini",
      ].includes(provider)
    )
      invalid("旧版服务类型不支持，请先备份并修正配置。");
    data.connections.push(
      validateRecord<AiConnection>("connections", {
        id: connection.id,
        providerType:
          provider === "anthropic" || provider === "gemini"
            ? provider
            : "openai",
        displayName: text(connection.name, "迁移的连接"),
        baseUrl: text(
          connection.endpoint,
          provider === "deepseek"
            ? "https://api.deepseek.com"
            : "https://api.openai.com/v1",
        ),
        apiKeyRef: text(
          connection.apiKeyRef,
          `legacy-key-${text(connection.id)}`,
        ),
        defaultModel: text(connection.model),
        enabled: true,
        requestTimeoutMs: 120_000,
        maxRetries: 0,
        supportsImages:
          connection.supportsImages === undefined
            ? true
            : connection.supportsImages,
        createdAt: date(connection.createdAt, now),
        updatedAt: date(connection.updatedAt, now),
      }),
    );
  }
  for (const persona of legacyPersonas)
    data.personas.push(
      validateRecord<Persona>("personas", {
        id: persona.id,
        name: text(persona.name, "迁移的角色"),
        avatar: text(persona.avatar, "✦"),
        description: text(persona.description),
        systemPrompt: text(persona.instructions),
        memory: text(persona.memory),
        connectionId: "",
        model: "",
        temperature: 0.7,
        maxOutputTokens: 2048,
        memoryEnabled: true,
        createdAt: date(persona.createdAt, now),
        updatedAt: date(persona.updatedAt, now),
      }),
    );

  const idSet = new Set<string>(
    [
      ...data.connections,
      ...data.personas,
      ...legacyConversations,
      ...legacySpaces,
    ].map((item) => text(item.id)),
  );
  function nextId(base: string): string {
    let result = base;
    let suffix = 0;
    while (idSet.has(result)) result = `${base}-${++suffix}`;
    idSet.add(result);
    return result;
  }
  const derived = new Map<string, string>();
  function personaFor(
    originalId: string | undefined,
    oldConnectionId: unknown,
  ): string {
    const connection = data.connections.find(
      (item) => item.id === oldConnectionId,
    );
    if (
      oldConnectionId &&
      !legacyConnections.some((item) => item.id === oldConnectionId)
    )
      invalid("旧版会话引用了不存在的连接。");
    const original = originalId
      ? data.personas.find((item) => item.id === originalId)
      : undefined;
    if (originalId && !original) invalid("旧版会话引用了不存在的角色。");
    if (original && !connection) return original.id;
    const key = JSON.stringify([originalId ?? "", connection?.id ?? ""]);
    const known = derived.get(key);
    if (known) return known;
    const persona: Persona = {
      id: nextId("legacy-persona"),
      name: original?.name ?? "迁移的助手",
      avatar: original?.avatar ?? "✦",
      description: original?.description ?? "从旧版会话迁移，请检查连接设置",
      systemPrompt: original?.systemPrompt ?? "请用清晰、友好的中文帮助用户。",
      memory: original?.memory ?? "",
      connectionId: connection?.id ?? "",
      model: connection?.defaultModel ?? "",
      temperature: original?.temperature ?? 0.7,
      maxOutputTokens: original?.maxOutputTokens ?? 2048,
      memoryEnabled: true,
      createdAt: original?.createdAt ?? now,
      updatedAt: now,
    };
    data.personas.push(persona);
    derived.set(key, persona.id);
    return persona.id;
  }
  const conversationPersonas = new Map<string, string[]>();
  for (const conversation of legacyConversations) {
    const ids = strings(conversation.memberPersonaIds);
    conversationPersonas.set(
      text(conversation.id),
      (ids.length ? ids : [undefined]).map((id) =>
        personaFor(id, conversation.connectionId),
      ),
    );
  }
  const baseSpace = (space: Legacy, generatedId?: string): Space =>
    validateRecord<Space>("spaces", {
      id: generatedId ?? space.id,
      name: text(space.name, text(space.title, "迁移的空间")),
      description: text(space.description),
      icon: "◈",
      color: "#8b7dbe",
      groupPrompt: "",
      turnPolicy: "round_robin",
      maxRounds: 1,
      maxCalls: 12,
      createdAt: date(space.createdAt, now),
      updatedAt: date(space.updatedAt, now),
    });
  for (const space of legacySpaces) {
    const mapped = baseSpace(space);
    data.spaces.push(mapped);
    const members = new Set<string>();
    for (const conversationId of strings(space.conversationIds)) {
      const participants = conversationPersonas.get(conversationId);
      if (!participants) invalid("旧版空间引用了不存在的会话。");
      participants.forEach((id) => members.add(id));
    }
    Array.from(members).forEach((personaId, sortOrder) =>
      data.members.push({
        spaceId: mapped.id,
        personaId,
        sortOrder,
        isModerator: sortOrder === 0,
      }),
    );
  }
  for (const conversation of legacyConversations) {
    const id = text(conversation.id);
    const participants = conversationPersonas.get(id)!;
    const group = conversation.type === "group";
    let spaceId: string | undefined;
    if (group) {
      const container = legacySpaces.find((space) =>
        strings(space.conversationIds).includes(id),
      );
      if (container) spaceId = text(container.id);
      else {
        const space = baseSpace(conversation, nextId("legacy-space"));
        data.spaces.push(space);
        spaceId = space.id;
        participants.forEach((personaId, sortOrder) =>
          data.members.push({
            spaceId: space.id,
            personaId,
            sortOrder,
            isModerator: sortOrder === 0,
          }),
        );
      }
    }
    data.conversations.push(
      validateRecord<Conversation>("conversations", {
        id,
        kind: group ? "group" : "private",
        title: text(conversation.title, "迁移的会话"),
        ...(group ? { spaceId } : { personaId: participants[0] }),
        createdAt: date(conversation.createdAt, now),
        lastMessageAt: date(
          conversation.updatedAt,
          date(conversation.createdAt, now),
        ),
      }),
    );
  }
  for (const message of list(old, "messages")) {
    const status =
      message.status === "complete" || message.status === "completed"
        ? "sent"
        : message.status === "streaming" || message.status === "sending"
          ? "failed"
          : text(message.status, "sent");
    const interrupted =
      message.status === "streaming" || message.status === "sending";
    const conversation = data.conversations.find(
      (item) => item.id === message.conversationId,
    );
    const sender =
      message.role === "assistant" && text(message.authorName)
        ? data.personas.find((item) => item.name === message.authorName)
        : undefined;
    const mapped = validateRecord<Message>("messages", {
      id: message.id,
      conversationId: message.conversationId,
      senderType: message.role,
      ...(sender ? { senderPersonaId: sender.id } : {}),
      content: text(message.content),
      status,
      createdAt: date(message.createdAt, now),
      ...(interrupted
        ? {
            errorCode: "INTERRUPTED",
            errorMessage: "旧版页面关闭时回复中断，请检查后手动重试。",
            completedAt: now,
          }
        : {}),
    });
    data.messages.push(mapped);
    if (conversation)
      conversation.lastMessageAt = Math.max(
        conversation.lastMessageAt,
        mapped.createdAt,
      );
  }
  for (const schedule of list(old, "schedules")) {
    const next = date(schedule.nextRunAt, now);
    const local = new Date(next);
    data.schedules.push(
      validateRecord<Schedule>("schedules", {
        id: schedule.id,
        name: text(schedule.name, "迁移的任务"),
        enabled: schedule.enabled !== false,
        scheduleType: text(schedule.scheduleType, "daily"),
        localTime: `${String(local.getHours()).padStart(2, "0")}:${String(local.getMinutes()).padStart(2, "0")}`,
        weekdays: schedule.scheduleType === "weekly" ? [local.getDay()] : [],
        nextRunAt: next,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        targetType: "space",
        targetId: schedule.spaceId,
        prompt:
          text(schedule.prompt).trim() ||
          `请完成“${text(schedule.name, "计划任务")}”的下一步工作。`,
        notificationEnabled: false,
        missedPolicy: "skip",
        createdAt: date(schedule.createdAt, now),
        updatedAt: date(schedule.updatedAt, now),
      }),
    );
  }
  const runSlots = new Set<string>();
  for (const run of list(old, "runs")) {
    const startedAt = date(run.startedAt, now);
    let scheduledFor = startedAt;
    while (runSlots.has(JSON.stringify([run.scheduleId, scheduledFor])))
      scheduledFor += 1;
    runSlots.add(JSON.stringify([run.scheduleId, scheduledFor]));
    const interrupted = run.status === "running" || run.status === "pending";
    data.runs.push(
      validateRecord<ScheduleRun>("runs", {
        id: run.id,
        scheduleId: run.scheduleId,
        scheduledFor,
        startedAt,
        finishedAt: date(run.finishedAt, now),
        status:
          run.status === "completed"
            ? "success"
            : interrupted
              ? "failed"
              : run.status,
        leaseExpiresAt: 0,
        ...(interrupted
          ? {
              errorCode: "INTERRUPTED",
              errorMessage: "旧版页面关闭时任务中断，未自动重新调用。",
            }
          : run.status === "failed"
            ? {
                errorCode: "LEGACY_ERROR",
                errorMessage: "旧版任务未成功，请检查后重试。",
              }
            : {}),
      }),
    );
  }
  if (plain(old.settings)) {
    if (old.settings.userName !== undefined)
      data.settings = validateRecord("settings", {
        ...data.settings,
        userName: old.settings.userName,
      });
    if (old.settings.userSignature !== undefined)
      data.settings = validateRecord("settings", {
        ...data.settings,
        userSignature: old.settings.userSignature,
      });
    if (old.settings.userAvatar !== undefined)
      data.settings = validateRecord("settings", {
        ...data.settings,
        userAvatar: old.settings.userAvatar,
      });
    if (old.settings.userCover !== undefined)
      data.settings = validateRecord("settings", {
        ...data.settings,
        userCover: old.settings.userCover,
      });
    if (isAppTheme(old.settings.theme))
      data.settings.theme = old.settings.theme;
    if (isAppLayoutSize(old.settings.layoutSize))
      data.settings.layoutSize = old.settings.layoutSize;
    if (typeof old.settings.enterToSend === "boolean")
      data.settings.enterToSend = old.settings.enterToSend;
  }
  validateReferences(data);
  return data;
}
