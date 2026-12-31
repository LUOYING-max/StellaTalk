import {
  isCustomConversationPet,
  type CustomConversationPet,
} from "../../core/pet/custom";
import {
  activeAccountId,
  db,
  mayImportLegacyLocalStorage,
  type StellaDatabase,
} from "../db";
import Dexie from "dexie";
import { Capacitor } from "@capacitor/core";
import { readableMessage } from "../message-content";
import { peekMessageWindow, readMessagePage } from "../message-window-cache";
import { credentials } from "../../core/security/credentials";
import {
  DEFAULT_CONVERSATION_PET_ID,
  isConversationPetId,
  isRetiredConversationPetId,
  type ConversationPetId,
} from "../../core/pet/catalog";
import {
  uid,
  type AiConnection,
  type Persona,
  type Conversation,
  type Space,
  type SpaceMember,
  type Message,
  type Schedule,
  type ScheduleRun,
  type AppSettings,
  type MediaRecord,
  type MessageAttachment,
  type Sticker,
} from "../models";
import {
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  DEFAULT_SETTINGS,
  invalid,
  parseBackup,
  validateRecord,
  validateReferences,
  isMessageAttachment,
  type BackupData,
} from "./validation";
import { LEGACY_KEY, MIGRATION_MARKER, migrateLegacy } from "./migration";
import { removeUnusedDemoPersonas } from "./demo-cleanup";
import {
  isFinishedScheduleRun,
  isScheduleRunDeleted,
  isScheduleSlotClaimed,
  rememberDeletedScheduleRuns,
} from "./schedule-run-history";
import {
  DATA_REPLACEMENT_KEY,
  assertRuntimeCurrent,
  hasActiveChat,
  withDataReplacement,
} from "../../core/security/runtime";
import { AppError } from "../../core/error";
import type {
  DownloadedSticker,
  StickerPack,
} from "../../core/media/sticker-packs";
import {
  bytesBase64,
  isMediaRetained,
  mediaHeaderMatches,
  mediaSizeLimit,
  readBlobBytes,
} from "../../core/media/attachments";

export type MessageCursor = Pick<Message, "createdAt" | "id">;
export interface SaveMediaOptions {
  kind: MessageAttachment["kind"];
  name?: string;
  width?: number;
  height?: number;
  durationMs?: number;
  /** Optional scope guard for media prepared by a cancellable background reply. */
  current?: () => boolean;
}
export interface StickerMutationOptions {
  database?: StellaDatabase;
  current?: () => boolean;
}
function attachmentFor(
  record: MediaRecord,
  kind: MessageAttachment["kind"],
  name = record.name,
): MessageAttachment {
  return {
    id: record.id,
    kind,
    name,
    mimeType: record.mimeType,
    size: record.size,
    ...(record.width !== undefined ? { width: record.width } : {}),
    ...(record.height !== undefined ? { height: record.height } : {}),
    ...(record.durationMs !== undefined
      ? { durationMs: record.durationMs }
      : {}),
  };
}
async function deleteUnusedMedia(
  ids: Iterable<string>,
  database: StellaDatabase = db.media.db as StellaDatabase,
): Promise<void> {
  const candidates = new Set([...ids].filter((id) => !isMediaRetained(id)));
  if (!candidates.size) return;
  await database.messages.toCollection().each((message) => {
    for (const attachment of message.attachments ?? [])
      candidates.delete(attachment.id);
  });
  if (!candidates.size) return;
  await database.stickers
    .where("mediaId")
    .anyOf([...candidates])
    .each((sticker) => {
      candidates.delete(sticker.mediaId);
    });
  if (candidates.size) await database.media.bulkDelete([...candidates]);
}

const tables = () => db.tables;
async function replaceDataTransaction(
  action: () => Promise<void>,
): Promise<void> {
  credentials.lock();
  try {
    await db.transaction("rw", tables(), action);
  } catch (cause) {
    // 仅数据库回滚时恢复原凭据；已提交后的原生清理失败不复活旧 Key。
    await credentials.restore().catch(() => undefined);
    throw cause;
  }
}
async function clearTables() {
  for (const table of tables()) {
    // 无 Web Locks 的浏览器也必须在整次替换提交后保留独占标识。
    if (table.name === "settings")
      await db.settings.where("key").notEqual(DATA_REPLACEMENT_KEY).delete();
    else await table.clear();
  }
}
const fail = (message: string): never => {
  throw new Error(message);
};
async function assertNotReplacing(settings = db.settings) {
  const replacement = (await settings.get(DATA_REPLACEMENT_KEY))?.value;
  if (typeof replacement === "number" && replacement > Date.now())
    throw new AppError("DATA_REPLACING");
}
const requireEntity = async (
  table: { get: (id: string) => Promise<unknown> },
  id: string,
  label: string,
) => {
  if (!(await table.get(id))) fail(`${label}不存在，请刷新后重试。`);
};

async function businessData(): Promise<BackupData> {
  const [
    connections,
    personas,
    conversations,
    spaces,
    members,
    messages,
    schedules,
    runs,
    settings,
    media,
    stickers,
  ] = await Promise.all([
    db.ai_connections.toArray(),
    db.personas.toArray(),
    db.conversations.toArray(),
    db.spaces.toArray(),
    db.space_members.toArray(),
    db.messages.toArray(),
    db.schedules.toArray(),
    db.schedule_runs.toArray(),
    getSettings(),
    db.media.toArray(),
    db.stickers.toArray(),
  ]);
  return {
    connections,
    personas,
    conversations,
    spaces,
    members,
    messages,
    schedules,
    runs,
    settings,
    media,
    stickers,
  };
}
async function getSettings(): Promise<AppSettings> {
  const saved = await db.settings.get("preferences");
  return saved
    ? validateRecord<AppSettings>("settings", saved.value)
    : { ...DEFAULT_SETTINGS };
}
async function putData(data: BackupData) {
  await db.ai_connections.bulkPut(data.connections);
  await db.personas.bulkPut(data.personas);
  await db.conversations.bulkPut(data.conversations);
  await db.spaces.bulkPut(data.spaces);
  await db.space_members.bulkPut(data.members);
  await db.messages.bulkPut(data.messages);
  await db.schedules.bulkPut(data.schedules);
  await db.schedule_runs.bulkPut(data.runs);
  await db.media.bulkPut(data.media);
  await db.stickers.bulkPut(data.stickers);
  await db.settings.put({ key: "preferences", value: data.settings });
}
async function expireRunningRuns() {
  const now = Date.now();
  await db.schedule_runs
    .where("status")
    .anyOf("running", "pending")
    .filter((run) => run.leaseExpiresAt <= now)
    .modify({
      status: "failed",
      finishedAt: now,
      leaseExpiresAt: 0,
      errorCode: "INTERRUPTED",
      errorMessage: "上次任务已中断，未自动重新调用。可检查结果后手动重试。",
    });
}
async function removeConversation(id: string) {
  const media = new Set<string>();
  await db.messages
    .where("conversationId")
    .equals(id)
    .each((message) => {
      for (const attachment of message.attachments ?? [])
        media.add(attachment.id);
    });
  await db.messages.where("conversationId").equals(id).delete();
  await deleteUnusedMedia(media);
  await db.schedule_runs
    .where("conversationId")
    .equals(id)
    .modify((run) => {
      delete run.conversationId;
    });
  await db.conversations.delete(id);
}
async function recoverInterruptedMessages(): Promise<void> {
  const conversations = new Set(
    (
      await db.messages.where("status").anyOf("sending", "streaming").toArray()
    ).map((message) => message.conversationId),
  );
  for (const conversationId of conversations) {
    const recover = async () => {
      await db.transaction("rw", db.messages, db.settings, async () => {
        if (await hasActiveChat(conversationId)) return;
        const now = Date.now();
        await db.messages
          .where("conversationId")
          .equals(conversationId)
          .filter(
            (message) =>
              message.status === "sending" || message.status === "streaming",
          )
          .modify((message) => {
            message.status = "failed";
            message.completedAt = now;
            message.errorCode = "INTERRUPTED";
            message.errorMessage =
              "页面关闭时回复中断，已保留收到的内容。请检查后手动重试。";
            for (const execution of message.toolExecutions ?? []) {
              if (
                execution.status === "running" ||
                execution.status === "awaiting_confirmation"
              ) {
                execution.status = "cancelled";
                execution.completedAt = now;
                execution.summary =
                  "上次操作已中断，请检查执行结果后再决定是否重试。";
              }
            }
          });
      });
    };
    if (typeof navigator !== "undefined" && navigator.locks) {
      await navigator.locks.request(
        `stellatalk:chat:${conversationId}`,
        { ifAvailable: true },
        async (lock) => {
          if (lock) await recover();
        },
      );
    } else await recover();
  }
}

/** 事务内统一旧任务会话，并将同一目标的历史归入一个稳定会话。 */
async function mergeDuplicateConversations(
  legacyConversationIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  const all = await db.conversations.toArray();
  const groups = new Map<string, Conversation[]>();
  for (const conversation of all) {
    const key = conversation.personaId
      ? `persona:${conversation.personaId}`
      : conversation.spaceId
        ? `space:${conversation.spaceId}`
        : "";
    if (!key) continue;
    const group = groups.get(key) ?? [];
    group.push(conversation);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    // 其他页面仍在写入时延后合并，保留当前生成和运行租约的所属关系。
    if (
      group.length > 1 &&
      ((await Promise.all(group.map((item) => hasActiveChat(item.id)))).some(
        Boolean,
      ) ||
        (await db.schedule_runs
          .where("conversationId")
          .anyOf(group.map((item) => item.id))
          .filter(
            (run) =>
              (run.status === "running" || run.status === "pending") &&
              run.leaseExpiresAt > Date.now(),
          )
          .count()))
    )
      continue;
    if (group.length > 1) {
      // 合并前分别识别原会话的提问，避免并发旧会话交错后重试错题。
      for (const source of group) {
        const history = (
          await db.messages.where("conversationId").equals(source.id).toArray()
        ).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
        let promptMessageId: string | undefined;
        const changes: Message[] = [];
        for (const message of history) {
          if (message.senderType === "user") promptMessageId = message.id;
          else if (
            message.senderType === "assistant" &&
            !message.promptMessageId &&
            promptMessageId
          )
            changes.push({ ...message, promptMessageId });
        }
        if (changes.length) await db.messages.bulkPut(changes);
      }
    }
    group.sort(
      (a, b) =>
        Number(
          (a.kind as string) === "task_run" || legacyConversationIds.has(a.id),
        ) -
          Number(
            (b.kind as string) === "task_run" ||
              legacyConversationIds.has(b.id),
          ) ||
        a.createdAt - b.createdAt ||
        a.id.localeCompare(b.id),
    );
    const first = group[0]!;
    const canonical: Conversation = {
      ...first,
      kind: first.personaId ? "private" : "group",
      createdAt: Math.min(...group.map((item) => item.createdAt)),
      lastMessageAt: Math.max(...group.map((item) => item.lastMessageAt)),
    };
    if (group.some((item) => item.unread)) canonical.unread = true;
    if (group.some((item) => item.unreadRevision !== undefined))
      canonical.unreadRevision = Math.max(
        ...group.map((item) => item.unreadRevision ?? 0),
      );
    if (
      (first.kind as string) === "task_run" ||
      legacyConversationIds.has(first.id)
    ) {
      const target = first.personaId
        ? await db.personas.get(first.personaId)
        : first.spaceId
          ? await db.spaces.get(first.spaceId)
          : undefined;
      if (target)
        canonical.title = first.personaId
          ? `与${target.name}的对话`
          : target.name;
    }
    const latest = [...group].sort((a, b) => b.lastMessageAt - a.lastMessageAt);
    canonical.summary ??= latest.find((item) => item.summary)?.summary;
    canonical.chatBackground ??= latest.find(
      (item) => item.chatBackground,
    )?.chatBackground;
    const petPreference = latest.find(
      (item) => item.chatPetEnabled !== undefined,
    );
    if (canonical.chatPetEnabled === undefined && petPreference)
      canonical.chatPetEnabled = petPreference.chatPetEnabled;
    const petSelection = latest.find(
      (item) =>
        item.chatPetId !== undefined || item.customChatPet !== undefined,
    );
    if (
      canonical.chatPetId === undefined &&
      canonical.customChatPet === undefined &&
      petSelection
    ) {
      if (petSelection.customChatPet)
        canonical.customChatPet = petSelection.customChatPet;
      else canonical.chatPetId = petSelection.chatPetId;
    }
    await db.conversations.put(canonical);
    for (const duplicate of group.slice(1)) {
      await db.messages.where("conversationId").equals(duplicate.id).modify({
        conversationId: canonical.id,
      });
      await db.schedule_runs
        .where("conversationId")
        .equals(duplicate.id)
        .modify({
          conversationId: canonical.id,
        });
      await db.conversations.delete(duplicate.id);
    }
  }
}

const signatureMigrationKey = "migration:default-signature:v1";

export const repository = {
  async initialize(): Promise<void> {
    await db.open();
    const storage = typeof localStorage === "undefined" ? null : localStorage;
    // A newly created account must not import the pre-account local workspace
    // that another account has already claimed.
    const source = (await mayImportLegacyLocalStorage())
      ? storage?.getItem(LEGACY_KEY)
      : null;
    if (source) {
      const migrated = await db.settings.get(MIGRATION_MARKER);
      if (!migrated?.value) {
        const incoming = migrateLegacy(source);
        await db.transaction("rw", tables(), async () => {
          await assertNotReplacing();
          // 多标签页可能同时读到旧来源，事务内再次检查只迁移一次。
          if ((await db.settings.get(MIGRATION_MARKER))?.value) return;
          const current = await businessData();
          // 保留已有新版本数据，任何主键或计划时点冲突都会中止整个迁移。
          const merged: BackupData = {
            connections: [...current.connections, ...incoming.connections],
            personas: [...current.personas, ...incoming.personas],
            conversations: [
              ...current.conversations,
              ...incoming.conversations,
            ],
            spaces: [...current.spaces, ...incoming.spaces],
            members: [...current.members, ...incoming.members],
            messages: [...current.messages, ...incoming.messages],
            schedules: [...current.schedules, ...incoming.schedules],
            runs: [...current.runs, ...incoming.runs],
            media: [...current.media, ...incoming.media],
            stickers: [...current.stickers, ...incoming.stickers],
            settings: incoming.settings,
          };
          validateReferences(merged);
          await putData(incoming);
          await db.settings.put({ key: MIGRATION_MARKER, value: true });
        });
      }
      // 仅成功提交数据库后移除原始来源；失败时让调用方显示恢复入口。
      storage?.removeItem(LEGACY_KEY);
    }
    await db.transaction("rw", tables(), async () => {
      await assertNotReplacing();
      // 仅补齐旧版未声明的开关，已有的显式关闭始终保持关闭。
      await db.ai_connections
        .filter((connection) => connection.supportsImages === undefined)
        .modify({ supportsImages: true });
      if (!(await db.settings.get("preferences")))
        await db.settings.put({
          key: "preferences",
          value: { ...DEFAULT_SETTINGS },
        });
      if (!(await db.settings.get(signatureMigrationKey))?.value) {
        const settings = await getSettings();
        if (!settings.userSignature.trim())
          await db.settings.put({
            key: "preferences",
            value: {
              ...settings,
              userSignature: DEFAULT_SETTINGS.userSignature,
            },
          });
        await db.settings.put({ key: signatureMigrationKey, value: true });
      }
      await mergeDuplicateConversations();
      await db.conversations
        .filter((conversation) =>
          isRetiredConversationPetId(conversation.chatPetId),
        )
        .modify({ chatPetId: DEFAULT_CONVERSATION_PET_ID });
      await removeUnusedDemoPersonas();
      await db.settings.put({ key: "initialized", value: true });
      await expireRunningRuns();
    });
    await recoverInterruptedMessages();
    await credentials.restore();
  },
  async all() {
    const [
      connections,
      personas,
      conversations,
      spaces,
      members,
      schedules,
      runs,
    ] = await Promise.all([
      db.ai_connections.toArray(),
      db.personas.toArray(),
      db.conversations.orderBy("lastMessageAt").reverse().toArray(),
      db.spaces.toArray(),
      db.space_members.toArray(),
      db.schedules.toArray(),
      db.schedule_runs.toArray(),
    ]);
    return {
      connections,
      personas,
      conversations,
      spaces,
      members,
      schedules,
      runs,
    };
  },
  async saveConnection(connection: AiConnection): Promise<void> {
    const safe = validateRecord<AiConnection>("connections", connection, false);
    await db.transaction("rw", db.ai_connections, db.credentials, async () => {
      if (
        await db.ai_connections
          .filter(
            (item) => item.id !== safe.id && item.apiKeyRef === safe.apiKeyRef,
          )
          .count()
      )
        fail("此凭据标识已被其他连接使用。");
      const previous = await db.ai_connections.get(safe.id);
      if (previous && previous.apiKeyRef !== safe.apiKeyRef)
        fail("已有连接的凭据标识不可更改，请新建连接。");
      await db.ai_connections.put(safe);
    });
  },
  async assertConnectionDeletable(id: string): Promise<void> {
    if (
      await db.personas
        .filter(
          (persona) =>
            persona.connectionId === id || persona.voice?.connectionId === id,
        )
        .count()
    )
      fail("此连接正被角色使用，请先修改角色的连接。");
  },
  async deleteConnection(id: string): Promise<void> {
    let ref: string | undefined;
    await db.transaction(
      "rw",
      db.ai_connections,
      db.personas,
      db.credentials,
      async () => {
        if (
          await db.personas
            .filter(
              (persona) =>
                persona.connectionId === id ||
                persona.voice?.connectionId === id,
            )
            .count()
        )
          fail("此连接正被角色使用，请先修改角色的连接。");
        ref = (await db.ai_connections.get(id))?.apiKeyRef;
        if (ref) await db.credentials.delete(ref);
        await db.ai_connections.delete(id);
      },
    );
    if (ref) await credentials.remove(ref);
  },
  async savePersona(persona: Persona): Promise<void> {
    const safe = validateRecord<Persona>("personas", persona, false);
    const accountId = activeAccountId();
    const tables = {
      personas: db.personas,
      connections: db.ai_connections,
      conversations: db.conversations,
    };
    const database = tables.personas.db;
    const assertCurrent = () => {
      if (activeAccountId() !== accountId || db.personas.db !== database)
        fail("账号已切换，请在当前账号重新保存伙伴。");
    };
    await database.transaction(
      "rw",
      tables.personas,
      tables.connections,
      tables.conversations,
      async () => {
        assertCurrent();
        if (safe.connectionId)
          await requireEntity(
            tables.connections,
            safe.connectionId,
            "角色的连接",
          );
        if (safe.voice?.connectionId)
          await requireEntity(
            tables.connections,
            safe.voice.connectionId,
            "角色语音连接",
          );
        const previous = await tables.personas.get(safe.id);
        assertCurrent();
        await tables.personas.put(safe);
        if (previous && previous.name !== safe.name) {
          // Only titles generated for this previous name follow a rename. Custom titles stay intact.
          await tables.conversations
            .where("personaId")
            .equals(safe.id)
            .filter(
              (chat) =>
                chat.kind === "private" &&
                chat.title === `与${previous.name}的对话`,
            )
            .modify({ title: `与${safe.name}的对话` });
        }
        assertCurrent();
      },
    );
  },
  async setPersonaNarrationEnabled(id: string, enabled: boolean): Promise<Persona> {
    if (typeof enabled !== "boolean") invalid("旁白状态无效。");
    const account = activeAccountId();
    const personas = db.personas;
    const settings = db.settings;
    const database = personas.db;
    const assertCurrent = () => {
      if (account !== activeAccountId() || database !== db.personas.db)
        fail("账号已切换，请重新设置旁白。");
    };
    return database.transaction("rw", personas, settings, async () => {
      assertCurrent();
      await assertNotReplacing();
      const persona = await personas.get(id);
      assertCurrent();
      if (!persona) fail("伙伴已不存在，请刷新后重试。");
      const safe = validateRecord<Persona>(
        "personas",
        { ...persona, narrationEnabled: enabled, updatedAt: Date.now() },
        false,
      );
      await personas.put(safe);
      assertCurrent();
      return safe;
    });
  },
  // 删除伙伴即级联清理其私聊、群聊成员身份与定时任务；群聊历史消息保留但解除角色引用。
  async deletePersona(id: string): Promise<void> {
    await db.transaction(
      "rw",
      [
        db.personas,
        db.conversations,
        db.space_members,
        db.schedules,
        db.schedule_runs,
        db.messages,
        db.media,
        db.stickers,
      ],
      async () => {
        const conversations = await db.conversations
          .where("personaId")
          .equals(id)
          .toArray();
        for (const conversation of conversations)
          await removeConversation(conversation.id);
        const memberships = await db.space_members
          .where("personaId")
          .equals(id)
          .toArray();
        for (const membership of memberships) {
          await db.space_members.delete([
            membership.spaceId,
            membership.personaId,
          ]);
          if (!membership.isModerator) continue;
          const [successor] = (
            await db.space_members
              .where("spaceId")
              .equals(membership.spaceId)
              .toArray()
          ).sort((a, b) => a.sortOrder - b.sortOrder);
          if (successor)
            await db.space_members.update(
              [successor.spaceId, successor.personaId],
              { isModerator: true },
            );
        }
        const schedules = await db.schedules
          .where("[targetType+targetId]")
          .equals(["persona", id])
          .toArray();
        for (const schedule of schedules) {
          const runs = await db.schedule_runs
            .where("scheduleId")
            .equals(schedule.id)
            .toArray();
          const runIds = new Set(runs.map((run) => run.id));
          await db.schedule_runs
            .filter((run) => Boolean(run.retryOf && runIds.has(run.retryOf)))
            .modify((run) => {
              delete run.retryOf;
            });
          await db.schedule_runs.bulkDelete(runs.map((run) => run.id));
          await db.schedules.delete(schedule.id);
        }
        await db.messages
          .where("senderPersonaId")
          .equals(id)
          .modify((message) => {
            delete message.senderPersonaId;
            if (message.mentionPersonaIds) {
              message.mentionPersonaIds = message.mentionPersonaIds.filter(
                (personaId) => personaId !== id,
              );
              if (!message.mentionPersonaIds.length)
                delete message.mentionPersonaIds;
            }
          });
        await db.personas.delete(id);
      },
    );
  },
  async saveSpace(space: Space, members: SpaceMember[]): Promise<void> {
    const safe = validateRecord<Space>("spaces", space, false);
    const safeMembers = members.map((member) =>
      validateRecord<SpaceMember>("members", member, false),
    );
    if (
      safeMembers.some((member) => member.spaceId !== safe.id) ||
      new Set(safeMembers.map((member) => member.personaId)).size !==
        safeMembers.length ||
      safeMembers.filter((member) => member.isModerator).length > 1
    )
      invalid("空间成员重复或主持人设置无效。");
    await db.transaction(
      "rw",
      db.spaces,
      db.space_members,
      db.personas,
      async () => {
        for (const member of safeMembers)
          await requireEntity(db.personas, member.personaId, "空间成员");
        await db.spaces.put(safe);
        await db.space_members.where("spaceId").equals(safe.id).delete();
        await db.space_members.bulkPut(safeMembers);
      },
    );
  },
  async deleteSpace(id: string): Promise<void> {
    await db.transaction(
      "rw",
      [
        db.spaces,
        db.space_members,
        db.schedules,
        db.conversations,
        db.messages,
        db.schedule_runs,
        db.media,
        db.stickers,
      ],
      async () => {
        if (
          await db.schedules
            .where("[targetType+targetId]")
            .equals(["space", id])
            .count()
        )
          fail("此空间正被任务使用，请先删除或修改对应任务。");
        const conversations = await db.conversations
          .where("spaceId")
          .equals(id)
          .toArray();
        for (const conversation of conversations)
          await removeConversation(conversation.id);
        await db.space_members.where("spaceId").equals(id).delete();
        await db.spaces.delete(id);
      },
    );
  },
  async saveSchedule(schedule: Schedule): Promise<void> {
    const account = activeAccountId();
    const database = db.schedules.db;
    if (account !== activeAccountId() || database !== db.schedules.db)
      fail("账号已切换，请重新保存任务。");
    const safe = validateRecord<Schedule>("schedules", schedule, false);
    await db.transaction(
      "rw",
      db.schedules,
      db.personas,
      db.spaces,
      async () => {
        await requireEntity(
          safe.targetType === "persona" ? db.personas : db.spaces,
          safe.targetId,
          "任务目标",
        );
        await db.schedules.put(safe);
      },
    );
  },
  async deleteSchedule(id: string): Promise<void> {
    await db.transaction("rw", db.schedules, db.schedule_runs, async () => {
      const runs = await db.schedule_runs
        .where("scheduleId")
        .equals(id)
        .toArray();
      const runIds = new Set(runs.map((run) => run.id));
      await db.schedule_runs
        .filter((run) => Boolean(run.retryOf && runIds.has(run.retryOf)))
        .modify((run) => {
          delete run.retryOf;
        });
      await db.schedule_runs.bulkDelete(runs.map((run) => run.id));
      await db.schedules.delete(id);
    });
  },
  async createConversation(conversation: Conversation): Promise<Conversation> {
    const safe = validateRecord<Conversation>(
      "conversations",
      conversation,
      false,
    );
    return db.transaction(
      "rw",
      db.conversations,
      db.personas,
      db.spaces,
      db.settings,
      async () => {
        await assertNotReplacing();
        if (
          (safe.kind === "private" && (!safe.personaId || safe.spaceId)) ||
          (safe.kind === "group" && (!safe.spaceId || safe.personaId))
        )
          invalid("会话目标无效。");
        if (safe.personaId)
          await requireEntity(db.personas, safe.personaId, "会话角色");
        if (safe.spaceId)
          await requireEntity(db.spaces, safe.spaceId, "会话空间");
        const existing = await db.conversations
          .where(safe.personaId ? "personaId" : "spaceId")
          .equals((safe.personaId ?? safe.spaceId)!)
          .first();
        if (existing) {
          if (safe.chatBackground !== undefined) {
            existing.chatBackground = safe.chatBackground;
            await db.conversations.put(existing);
          }
          return existing;
        }
        await db.conversations.add(safe);
        return safe;
      },
    );
  },
  async setConversationBackground(
    id: string,
    chatBackground: string,
  ): Promise<void> {
    await db.transaction("rw", db.conversations, db.settings, async () => {
      await assertNotReplacing();
      const conversation = await db.conversations.get(id);
      if (!conversation) fail("会话不存在，请刷新后重试。");
      const safe = validateRecord<Conversation>(
        "conversations",
        {
          ...conversation,
          chatBackground,
        },
        false,
      );
      await db.conversations.put(safe);
    });
  },
  async setConversationPetEnabled(id: string, enabled: boolean): Promise<void> {
    if (typeof enabled !== "boolean") invalid("会话宠物状态无效。");
    const account = activeAccountId();
    const conversations = db.conversations;
    const settings = db.settings;
    const database = conversations.db;
    if (account !== activeAccountId() || database !== db.conversations.db)
      fail("账号已切换，请重新设置宠物。");
    await database.transaction("rw", conversations, settings, async () => {
      await assertNotReplacing();
      if (account !== activeAccountId() || database !== db.conversations.db)
        fail("账号已切换，请重新设置宠物。");
      const conversation = await conversations.get(id);
      if (account !== activeAccountId() || database !== db.conversations.db)
        fail("账号已切换，请重新设置宠物。");
      if (!conversation) fail("会话不存在，请刷新后重试。");
      const safe = validateRecord<Conversation>(
        "conversations",
        { ...conversation, chatPetEnabled: enabled },
        false,
      );
      await conversations.put(safe);
    });
  },
  async setConversationPet(
    id: string,
    petId: ConversationPetId,
  ): Promise<void> {
    if (!isConversationPetId(petId)) invalid("会话宠物角色无效。");
    const account = activeAccountId();
    const conversations = db.conversations;
    const settings = db.settings;
    const database = conversations.db;
    if (account !== activeAccountId() || database !== db.conversations.db)
      fail("账号已切换，请重新设置宠物。");
    await database.transaction("rw", conversations, settings, async () => {
      await assertNotReplacing();
      if (account !== activeAccountId() || database !== db.conversations.db)
        fail("账号已切换，请重新设置宠物。");
      const conversation = await conversations.get(id);
      if (account !== activeAccountId() || database !== db.conversations.db)
        fail("账号已切换，请重新设置宠物。");
      if (!conversation) fail("会话不存在，请刷新后重试。");
      const safe = validateRecord<Conversation>(
        "conversations",
        { ...conversation, chatPetId: petId, customChatPet: undefined },
        false,
      );
      await conversations.put(safe);
    });
  },
  async setCustomConversationPet(
    id: string,
    pet: CustomConversationPet,
  ): Promise<void> {
    if (!isCustomConversationPet(pet)) invalid("自定义宠物资料无效。");
    const selection = { ...pet, name: pet.name.trim() };
    const account = activeAccountId();
    const conversations = db.conversations;
    const settings = db.settings;
    const database = conversations.db;
    if (account !== activeAccountId() || database !== db.conversations.db)
      fail("账号已切换，请重新设置宠物。");
    await database.transaction("rw", conversations, settings, async () => {
      await assertNotReplacing();
      if (account !== activeAccountId() || database !== db.conversations.db)
        fail("账号已切换，请重新设置宠物。");
      const conversation = await conversations.get(id);
      if (account !== activeAccountId() || database !== db.conversations.db)
        fail("账号已切换，请重新设置宠物。");
      if (!conversation) fail("会话不存在，请刷新后重试。");
      const safe = validateRecord<Conversation>(
        "conversations",
        {
          ...conversation,
          chatPetId: undefined,
          customChatPet: selection,
        },
        false,
      );
      await conversations.put(safe);
    });
  },
  async deleteConversation(id: string): Promise<void> {
    await db.transaction(
      "rw",
      db.conversations,
      db.messages,
      db.schedule_runs,
      db.media,
      db.stickers,
      async () => removeConversation(id),
    );
  },
  async setConversationPinned(id: string, pinned: boolean): Promise<void> {
    if (typeof pinned !== "boolean") invalid("置顶状态无效。");
    await db.transaction("rw", db.conversations, db.settings, async () => {
      await assertNotReplacing();
      const conversation = await db.conversations.get(id);
      if (!conversation) return fail("会话不存在，请刷新后重试。");
      if (pinned) conversation.pinnedAt ||= Date.now();
      else delete conversation.pinnedAt;
      await db.conversations.put(
        validateRecord<Conversation>("conversations", conversation, false),
      );
    });
  },
  async markConversationUnread(id: string, unread: boolean): Promise<void> {
    if (typeof unread !== "boolean") invalid("未读状态无效。");
    await db.transaction("rw", db.conversations, db.settings, async () => {
      await assertNotReplacing();
      const conversation = await db.conversations.get(id);
      if (!conversation) return fail("会话不存在，请刷新后重试。");
      if (Boolean(conversation.unread) === unread) return;
      conversation.unread = unread;
      if (unread)
        conversation.unreadRevision = (conversation.unreadRevision ?? 0) + 1;
      await db.conversations.put(
        validateRecord<Conversation>("conversations", conversation, false),
      );
    });
  },
  async markConversationRead(
    id: string,
    readThrough: number,
    unreadRevision = 0,
  ): Promise<boolean> {
    if (!Number.isSafeInteger(readThrough) || readThrough < 0)
      invalid("已读消息时间无效。");
    if (!Number.isSafeInteger(unreadRevision) || unreadRevision < 0)
      invalid("已读消息版本无效。");
    const conversations = db.conversations;
    const settings = db.settings;
    return db.transaction("rw", conversations, settings, async () => {
      await assertNotReplacing(settings);
      const conversation = await conversations.get(id);
      if (!conversation) return fail("会话不存在，请刷新后重试。");
      // A delayed read must never consume a message that arrived after it.
      if (
        conversation.lastMessageAt > readThrough ||
        (conversation.unreadRevision ?? 0) !== unreadRevision
      )
        return false;
      if (conversation.unread) {
        await conversations.put(
          validateRecord<Conversation>(
            "conversations",
            { ...conversation, unread: false },
            false,
          ),
        );
      }
      return true;
    });
  },
  async conversationPreviews(
    conversationIds: readonly string[],
  ): Promise<Record<string, string>> {
    // 按会话复合索引各取一条，聊天列表无需加载完整消息历史。
    const entries = await Promise.all(
      [...new Set(conversationIds)].map(async (id) => {
        const message = await db.messages
          .where("[conversationId+createdAt+id]")
          .between([id, 0, ""], [id, 8.64e15, "\uffff"], true, true)
          .reverse()
          .filter(
            (message) =>
              !message.hidden &&
              !(
                message.senderType === "assistant" &&
                message.status === "failed"
              ),
          )
          .first();
        const preview =
          (message ? readableMessage(message).content : "") ||
          (message?.attachments?.length
            ? message.attachments
                .map((item) =>
                  item.kind === "sticker"
                    ? `[表情：${item.name}]`
                    : item.kind === "audio"
                      ? "[语音]"
                      : "[图片]",
                )
                .join(" ")
            : "") ||
          (message?.status === "failed" ? message.errorMessage || "" : "");
        return [id, preview] as const;
      }),
    );
    return Object.fromEntries(entries);
  },
  cachedMessages(conversationId: string) {
    return peekMessageWindow(db.messages.db as StellaDatabase, conversationId);
  },
  async messages(
    conversationId: string,
    before?: number | MessageCursor,
    limit = 50,
  ): Promise<Message[]> {
    const time = typeof before === "number" ? before : before?.createdAt;
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 1000 ||
      (time !== undefined && (!Number.isSafeInteger(time) || time < 0)) ||
      (typeof before === "object" &&
        (typeof before.id !== "string" || !before.id))
    )
      invalid("消息分页参数无效。");
    const upper =
      before === undefined
        ? [conversationId, 8.64e15, "\uffff"]
        : [conversationId, time!, typeof before === "number" ? "" : before.id];
    const database = db.messages.db as StellaDatabase;
    return readMessagePage(database, conversationId, before, limit, async () =>
      (
        await database.messages
          .where("[conversationId+createdAt+id]")
          .between([conversationId, 0, ""], upper, true, before === undefined)
          .reverse()
          .limit(limit)
          .toArray()
      ).reverse().map(readableMessage),
    );
  },
  async searchMessages(
    conversationId: string,
    keyword: string,
    before?: MessageCursor,
    limit = 50,
  ): Promise<Message[]> {
    if (
      typeof keyword !== "string" ||
      keyword.length > 2000 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 1000 ||
      (before !== undefined &&
        (before === null ||
          typeof before !== "object" ||
          !Number.isSafeInteger(before.createdAt) ||
          before.createdAt < 0 ||
          typeof before.id !== "string" ||
          !before.id))
    )
      invalid("消息搜索参数无效。");
    const query = keyword.trim().toLocaleLowerCase();
    const upper = before
      ? [conversationId, before.createdAt, before.id]
      : [conversationId, 8.64e15, "\uffff"];
    const found = await db.messages
      .where("[conversationId+createdAt+id]")
      .between([conversationId, 0, ""], upper, true, before === undefined)
      .reverse()
      .filter(
        (message) =>
          !message.hidden &&
          readableMessage(message).content.toLocaleLowerCase().includes(query),
      )
      .limit(limit)
      .toArray();
    return found.reverse().map(readableMessage);
  },
  async messagesAround(
    conversationId: string,
    messageId: string,
    radius = 25,
  ): Promise<Message[]> {
    if (!Number.isInteger(radius) || radius < 1 || radius > 200)
      invalid("消息定位参数无效。");
    return db.transaction("r", db.messages, async () => {
      const target = await db.messages.get(messageId);
      if (!target || target.conversationId !== conversationId) return [];
      const anchor = [conversationId, target.createdAt, target.id];
      const [before, after] = await Promise.all([
        db.messages
          .where("[conversationId+createdAt+id]")
          .between([conversationId, 0, ""], anchor, true, false)
          .reverse()
          .limit(radius)
          .toArray(),
        db.messages
          .where("[conversationId+createdAt+id]")
          .between(anchor, [conversationId, 8.64e15, "\uffff"], false, true)
          .limit(radius)
          .toArray(),
      ]);
      return [...before.reverse(), target, ...after].map(readableMessage);
    });
  },
  async saveMedia(
    blob: Blob,
    metadata: SaveMediaOptions,
  ): Promise<MessageAttachment> {
    const check = () => {
      if (metadata.current && !metadata.current())
        throw new AppError("CANCELLED");
    };
    check();
    const mediaTable = db.media;
    const settingsTable = db.settings;
    if (
      !(blob instanceof Blob) ||
      !blob.size ||
      blob.size > mediaSizeLimit(blob.type)
    )
      invalid("媒体格式不支持或文件过大。");
    const bytes = await readBlobBytes(blob);
    check();
    if (!mediaHeaderMatches(blob.type, bytes))
      invalid("媒体文件内容与格式不符。");
    const sha256 = crypto.subtle
      ? Array.from(
          new Uint8Array(
            await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer),
          ),
          (byte) => byte.toString(16).padStart(2, "0"),
        ).join("")
      : undefined;
    check();
    const record = validateRecord<MediaRecord>("media", {
      id: uid(),
      blob,
      mimeType: blob.type,
      size: blob.size,
      name: metadata.name || (metadata.kind === "audio" ? "语音" : "图片"),
      ...(metadata.width !== undefined ? { width: metadata.width } : {}),
      ...(metadata.height !== undefined ? { height: metadata.height } : {}),
      ...(metadata.durationMs !== undefined
        ? { durationMs: metadata.durationMs }
        : {}),
      ...(sha256 ? { sha256 } : {}),
      createdAt: Date.now(),
    });
    const attachment = attachmentFor(record, metadata.kind);
    if (!isMessageAttachment(attachment)) invalid("附件类型或尺寸无效。");
    return mediaTable.db.transaction(
      "rw",
      mediaTable,
      settingsTable,
      async () => {
        check();
        await assertNotReplacing(settingsTable);
        check();
        const existing = sha256
          ? await mediaTable.where("sha256").equals(sha256).first()
          : undefined;
        check();
        if (existing && existing.mimeType === blob.type)
          return attachmentFor(existing, metadata.kind, record.name);
        await mediaTable.add(record);
        check();
        return attachment;
      },
    );
  },
  async getMedia(id: string): Promise<MediaRecord | undefined> {
    return db.media.get(id);
  },
  async cleanupMedia(
    ids: readonly string[],
    database: StellaDatabase = db.media.db as StellaDatabase,
  ): Promise<void> {
    if (!database.isOpen()) {
      // A late send cleanup must not recreate an account the user deleted.
      if (!(await Dexie.exists(database.name))) return;
      await database.open().catch(() => undefined);
      if (!database.isOpen()) return;
    }
    await database.transaction(
      "rw",
      database.media,
      database.messages,
      database.stickers,
      database.settings,
      async () => {
        await assertNotReplacing(database.settings);
        await deleteUnusedMedia(ids, database);
      },
    );
  },
  async addSticker(
    attachment: MessageAttachment,
    name?: string,
    options: StickerMutationOptions = {},
  ): Promise<Sticker> {
    const database = options.database ?? (db.media.db as StellaDatabase);
    const check = () => {
      if (options.current && !options.current())
        throw new AppError("CANCELLED");
    };
    check();
    if (!isMessageAttachment(attachment) || attachment.kind === "audio")
      invalid("只能将图片添加为表情。");
    return database.transaction(
      "rw",
      database.media,
      database.stickers,
      database.settings,
      async () => {
        check();
        await assertNotReplacing(database.settings);
        check();
        const media = await database.media.get(attachment.id);
        check();
        if (
          !media ||
          media.mimeType !== attachment.mimeType ||
          media.size !== attachment.size
        )
          invalid("表情图片不存在，请重新导入。");
        const existing = await database.stickers
          .where("mediaId")
          .equals(media.id)
          .filter((sticker) => !sticker.packId)
          .first();
        check();
        if (existing) return existing;
        const sticker = validateRecord<Sticker>("stickers", {
          id: uid(),
          mediaId: media.id,
          name: name?.trim() || attachment.name,
          createdAt: Date.now(),
        });
        await database.stickers.add(sticker);
        check();
        return sticker;
      },
    );
  },
  async stickers(): Promise<Sticker[]> {
    return (await db.stickers.toArray()).sort(
      (a, b) =>
        (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0) ||
        b.createdAt - a.createdAt ||
        a.id.localeCompare(b.id),
    );
  },
  async installStickerPack(
    pack: Pick<StickerPack, "id" | "name" | "revision">,
    items: DownloadedSticker[],
    options: StickerMutationOptions = {},
  ): Promise<void> {
    const database = options.database ?? (db.media.db as StellaDatabase);
    const check = () => {
      if (options.current && !options.current())
        throw new AppError("CANCELLED");
    };
    check();
    check();
    if (
      !items.length ||
      items.length > 200 ||
      new Set(items.map((item) => item.id)).size !== items.length
    )
      invalid("表情包条目数量无效。");
    const installedAt = Date.now();
    const prepared = items.map((item) => ({
      record: validateRecord<MediaRecord>("media", item.record),
      sticker: validateRecord<Sticker>("stickers", {
        id: uid(),
        mediaId: item.record.id,
        name: item.name,
        createdAt: installedAt,
        packId: pack.id,
        packName: pack.name,
        packRevision: pack.revision,
        packItemId: item.id,
        packInstalledAt: installedAt,
        packItemCount: items.length,
      }),
    }));
    for (const { record } of prepared) {
      const bytes = await readBlobBytes(record.blob);
      check();
      if (
        !record.mimeType.startsWith("image/") ||
        record.size !== bytes.length ||
        record.size > 512 * 1024 ||
        !mediaHeaderMatches(record.mimeType, bytes) ||
        !record.sha256 ||
        !record.width ||
        !record.height ||
        record.width > 2048 ||
        record.height > 2048
      )
        invalid("表情包图片数据无效。");
      const hash = [
        ...new Uint8Array(
          await crypto.subtle.digest("SHA-256", new Uint8Array(bytes).buffer),
        ),
      ]
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("");
      check();
      if (hash !== record.sha256) invalid("表情包图片校验失败。");
    }
    if (
      prepared.reduce((sum, item) => sum + item.record.size, 0) >
      30 * 1024 * 1024
    )
      invalid("表情包过大。");
    await database.transaction(
      "rw",
      [database.stickers, database.media, database.messages, database.settings],
      async () => {
        check();
        await assertNotReplacing(database.settings);
        check();
        const previous = await database.stickers
          .filter((item) => item.packId === pack.id)
          .toArray();
        check();
        if (previous.some((item) => item.packRevision! > pack.revision))
          throw new Error("本机已有较新的表情包，请刷新目录。");
        await database.stickers.bulkDelete(previous.map((item) => item.id));
        check();
        for (const { record, sticker } of prepared) {
          const existing = await database.media
            .where("sha256")
            .equals(record.sha256!)
            .filter((item) => item.mimeType === record.mimeType)
            .first();
          check();
          if (existing) sticker.mediaId = existing.id;
          else await database.media.add(record);
          check();
          await database.stickers.add(sticker);
          check();
        }
        await deleteUnusedMedia(
          previous.map((item) => item.mediaId),
          database,
        );
        check();
      },
    );
  },
  async removeStickerPack(
    id: string,
    options: StickerMutationOptions = {},
  ): Promise<void> {
    const database = options.database ?? (db.media.db as StellaDatabase);
    const check = () => {
      if (options.current && !options.current())
        throw new AppError("CANCELLED");
    };
    check();
    await database.transaction(
      "rw",
      [database.stickers, database.media, database.messages, database.settings],
      async () => {
        check();
        await assertNotReplacing(database.settings);
        check();
        const members = await database.stickers
          .filter((item) => item.packId === id)
          .toArray();
        check();
        await database.stickers.bulkDelete(members.map((item) => item.id));
        check();
        await deleteUnusedMedia(
          members.map((item) => item.mediaId),
          database,
        );
        check();
      },
    );
  },
  async touchSticker(
    id: string,
    options: StickerMutationOptions = {},
  ): Promise<void> {
    const database = options.database ?? (db.media.db as StellaDatabase);
    const check = () => {
      if (options.current && !options.current())
        throw new AppError("CANCELLED");
    };
    check();
    await database.transaction(
      "rw",
      database.stickers,
      database.settings,
      async () => {
        check();
        await assertNotReplacing(database.settings);
        check();
        await database.stickers.update(id, { lastUsedAt: Date.now() });
        check();
      },
    );
  },
  async removeSticker(
    id: string,
    options: StickerMutationOptions = {},
  ): Promise<void> {
    const database = options.database ?? (db.media.db as StellaDatabase);
    const check = () => {
      if (options.current && !options.current())
        throw new AppError("CANCELLED");
    };
    check();
    await database.transaction(
      "rw",
      database.stickers,
      database.media,
      database.messages,
      database.settings,
      async () => {
        check();
        await assertNotReplacing(database.settings);
        check();
        const sticker = await database.stickers.get(id);
        check();
        if (!sticker) return;
        await database.stickers.delete(id);
        check();
        await deleteUnusedMedia([sticker.mediaId], database);
        check();
      },
    );
  },
  async saveMessage(message: Message): Promise<void> {
    await repository.saveMessages([message]);
  },
  async deleteMessage(
    conversationId: string,
    messageId: string,
  ): Promise<boolean> {
    return db.transaction(
      "rw",
      [
        db.messages,
        db.conversations,
        db.schedule_runs,
        db.settings,
        db.media,
        db.stickers,
      ],
      async () => {
        await assertNotReplacing();
        // A streaming writer must finish before its snapshot can be deleted.
        if (
          (await hasActiveChat(conversationId)) ||
          (await db.schedule_runs
            .where("conversationId")
            .equals(conversationId)
            .filter(
              (run) =>
                (run.status === "pending" || run.status === "running") &&
                run.leaseExpiresAt > Date.now(),
            )
            .count())
        )
          throw new AppError("BUSY");
        const message = await db.messages.get(messageId);
        if (!message || message.conversationId !== conversationId) return false;
        await db.messages.delete(message.id);
        await deleteUnusedMedia(
          (message.attachments ?? []).map((item) => item.id),
        );
        const latest = await db.messages
          .where("[conversationId+createdAt+id]")
          .between(
            [conversationId, 0, ""],
            [conversationId, 8.64e15, "\uffff"],
            true,
            true,
          )
          .reverse()
          .first();
        const conversation = await db.conversations.get(conversationId);
        if (conversation)
          await db.conversations.update(conversationId, {
            lastMessageAt: latest?.createdAt ?? conversation.createdAt,
          });
        // Keep reply snapshots and prompt IDs: retry must not choose a different
        // question after its original user message has been removed.
        return true;
      },
    );
  },
  async saveMessages(messages: Message[]): Promise<void> {
    // A transaction may wait while the account database is being switched.
    // Keep every read/write on its original database and reject a stale save.
    const database = db.messages.db as StellaDatabase;
    const assertCurrentDatabase = () => {
      if (db.messages.db !== database) throw new AppError("CANCELLED");
    };
    const safe = messages.map((message) =>
      validateRecord<Message>("messages", message, false),
    );
    await database.transaction(
      "rw",
      [
        database.messages,
        database.conversations,
        database.personas,
        database.settings,
        database.media,
        database.stickers,
      ],
      async () => {
        const removedMedia = new Set<string>();
        for (const message of safe) {
          assertCurrentDatabase();
          await assertRuntimeCurrent("chat", message.conversationId);
          assertCurrentDatabase();
          const previous = await database.messages.get(message.id);
          if (previous && previous.conversationId !== message.conversationId)
            fail("不能更改消息所属的会话。");
          await requireEntity(
            database.conversations,
            message.conversationId,
            "消息会话",
          );
          if (message.senderPersonaId)
            await requireEntity(
              database.personas,
              message.senderPersonaId,
              "消息角色",
            );
          for (const attachment of message.attachments ?? []) {
            const media = await database.media.get(attachment.id);
            if (
              !media ||
              media.size !== attachment.size ||
              media.mimeType !== attachment.mimeType
            )
              invalid("消息附件不存在或元数据不一致。");
          }
          if (message.promptMessageId) {
            const prompt =
              (await database.messages.get(message.promptMessageId)) ??
              safe.find((item) => item.id === message.promptMessageId);
            if (
              prompt &&
              (prompt.senderType !== "user" ||
                prompt.conversationId !== message.conversationId)
            )
              invalid("回复关联的原问题无效。");
          }
          assertCurrentDatabase();
          await database.messages.put(message);
          for (const attachment of previous?.attachments ?? [])
            if (!message.attachments?.some((item) => item.id === attachment.id))
              removedMedia.add(attachment.id);
          assertCurrentDatabase();
          await database.conversations
            .where("id")
            .equals(message.conversationId)
            .modify((conversation) => {
              conversation.lastMessageAt = Math.max(
                conversation.lastMessageAt,
                message.createdAt,
              );
            });
        }
        assertCurrentDatabase();
        await deleteUnusedMedia(removedMedia, database);
        assertCurrentDatabase();
      },
    );
  },
  async saveRun(run: ScheduleRun): Promise<void> {
    const safe = validateRecord<ScheduleRun>("runs", run, false);
    await db.transaction(
      "rw",
      db.schedule_runs,
      db.schedules,
      db.conversations,
      db.settings,
      async () => {
        await assertRuntimeCurrent("schedule", safe.scheduleId);
        // A stale lease renewal or worker completion must not restore deleted history.
        if (
          (await isScheduleRunDeleted(safe.id)) ||
          (await isScheduleSlotClaimed(safe.scheduleId, safe.scheduledFor))
        )
          return;
        await requireEntity(db.schedules, safe.scheduleId, "运行任务");
        if (safe.conversationId)
          await requireEntity(
            db.conversations,
            safe.conversationId,
            "运行会话",
          );
        if (safe.retryOf) {
          if (safe.retryOf === safe.id) invalid("运行重试不能引用自身。");
          if (await isScheduleRunDeleted(safe.retryOf)) delete safe.retryOf;
          else await requireEntity(db.schedule_runs, safe.retryOf, "重试来源");
        }
        const previous = await db.schedule_runs.get(safe.id);
        if (
          previous &&
          (previous.scheduleId !== safe.scheduleId ||
            previous.scheduledFor !== safe.scheduledFor)
        )
          invalid("不能更改任务运行时点。");
        await db.schedule_runs.put(safe);
      },
    );
  },
  async deleteRun(id: string): Promise<boolean> {
    return db.transaction("rw", db.schedule_runs, db.settings, async () => {
      await assertNotReplacing();
      const run = await db.schedule_runs.get(id);
      if (!run) return false;
      if (!isFinishedScheduleRun(run))
        fail("正在执行或等待中的运行记录不能删除，请等待任务结束。");
      await rememberDeletedScheduleRuns([run]);
      await db.schedule_runs
        .filter((record) => record.retryOf === id)
        .modify((record) => {
          delete record.retryOf;
        });
      await db.schedule_runs.delete(id);
      return true;
    });
  },
  async clearFinishedRuns(): Promise<number> {
    return db.transaction("rw", db.schedule_runs, db.settings, async () => {
      await assertNotReplacing();
      const runs = await db.schedule_runs
        .where("status")
        .anyOf("success", "failed", "skipped")
        .toArray();
      if (!runs.length) return 0;
      await rememberDeletedScheduleRuns(runs);
      const deletedIds = new Set(runs.map((run) => run.id));
      await db.schedule_runs
        .filter((run) => Boolean(run.retryOf && deletedIds.has(run.retryOf)))
        .modify((run) => {
          delete run.retryOf;
        });
      await db.schedule_runs.bulkDelete([...deletedIds]);
      return runs.length;
    });
  },
  async claimRun(
    scheduleId: string,
    scheduledFor: number,
    retryOf?: string,
  ): Promise<ScheduleRun | null> {
    if (!Number.isSafeInteger(scheduledFor) || scheduledFor < 0)
      invalid("任务计划时间无效。");
    return db.transaction(
      "rw",
      db.schedules,
      db.schedule_runs,
      db.settings,
      async () => {
        await assertNotReplacing();
        await requireEntity(db.schedules, scheduleId, "任务");
        if (retryOf) await requireEntity(db.schedule_runs, retryOf, "重试来源");
        if (
          (await isScheduleSlotClaimed(scheduleId, scheduledFor)) ||
          (await db.schedule_runs
            .where("[scheduleId+scheduledFor]")
            .equals([scheduleId, scheduledFor])
            .first())
        )
          return null;
        const now = Date.now();
        const run: ScheduleRun = {
          id: uid(),
          scheduleId,
          scheduledFor,
          startedAt: now,
          status: "running",
          leaseExpiresAt: now + 120_000,
          ...(retryOf ? { retryOf } : {}),
        };
        await db.schedule_runs.add(run);
        return run;
      },
    );
  },
  expireRunningRuns,
  getSettings,
  async setSettings(partial: Partial<AppSettings>): Promise<void> {
    await db.transaction("rw", db.settings, async () => {
      const safe = validateRecord<AppSettings>("settings", {
        ...(await getSettings()),
        ...partial,
      });
      await db.settings.put({ key: "preferences", value: safe });
    });
  },
  async exportData(): Promise<string> {
    const safe = await db.transaction("r", tables(), async () => {
      const data = await businessData();
      // 所有导出对象均按字段白名单重新构建，永远不读取凭据表。
      const safe: BackupData = {
        connections: data.connections.map((value) =>
          validateRecord("connections", value, false),
        ),
        personas: data.personas.map((value) =>
          validateRecord("personas", value, false),
        ),
        conversations: data.conversations.map((value) =>
          validateRecord("conversations", value, false),
        ),
        spaces: data.spaces.map((value) =>
          validateRecord("spaces", value, false),
        ),
        members: data.members.map((value) =>
          validateRecord("members", value, false),
        ),
        messages: data.messages.map((value) =>
          validateRecord("messages", value, false),
        ),
        schedules: data.schedules.map((value) =>
          validateRecord("schedules", value, false),
        ),
        runs: data.runs.map((value) => validateRecord("runs", value, false)),
        media: data.media.map((value) => validateRecord("media", value, false)),
        stickers: data.stickers.map((value) =>
          validateRecord("stickers", value, false),
        ),
        settings: data.settings,
      };
      validateReferences(safe);
      return safe;
    });
    const media = await Promise.all(
      safe.media.map(async (record) => {
        const { blob, ...metadata } = record;
        return { ...metadata, data: bytesBase64(await readBlobBytes(blob)) };
      }),
    );
    const output = JSON.stringify(
      {
        version: BACKUP_VERSION,
        exportedAt: Date.now(),
        data: { ...safe, media },
      },
      null,
      2,
    );
    if (
      output.length > MAX_BACKUP_BYTES ||
      new TextEncoder().encode(output).byteLength > MAX_BACKUP_BYTES
    )
      invalid(
        "备份文件超过 128 MB，请先减少不需要的媒体。所有本地媒体均已保留。",
      );
    return output;
  },
  async importData(text: string): Promise<void> {
    // 采用校验后整体替换，所有业务表与密文清理在同一个事务内完成。
    const legacyConversationIds = new Set<string>();
    const data = parseBackup(text, legacyConversationIds);
    // Backups never contain API keys. Fresh references prevent a restored
    // connection from pointing at an existing native credential of this device.
    for (const connection of data.connections) connection.apiKeyRef = uid();
    for (const media of data.media) {
      if (crypto.subtle) {
        const hash = Array.from(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new Uint8Array(await readBlobBytes(media.blob)).buffer,
            ),
          ),
          (byte) => byte.toString(16).padStart(2, "0"),
        ).join("");
        if (media.sha256 && media.sha256 !== hash)
          invalid("媒体校验失败，备份中的文件内容已损坏。");
        media.sha256 = hash;
      } else delete media.sha256;
    }
    const previousRefs = (await db.ai_connections.toArray()).map(
      (connection) => connection.apiKeyRef,
    );
    await withDataReplacement(async () => {
      if (
        Capacitor.isNativePlatform() &&
        Capacitor.getPlatform() === "android"
      ) {
        const { clearNativeTasks } =
          await import("../../core/platform/native-tasks");
        await clearNativeTasks();
      }
      await replaceDataTransaction(async () => {
        await clearTables();
        await putData(data);
        await db.settings.put({ key: signatureMigrationKey, value: true });
        await db.settings.put({ key: "initialized", value: true });
        await db.settings.put({ key: MIGRATION_MARKER, value: true });
        const now = Date.now();
        await db.messages.where("status").anyOf("sending", "streaming").modify({
          status: "failed",
          completedAt: now,
          errorCode: "INTERRUPTED",
          errorMessage: "导入的未完成回复已标记为中断，请检查后手动重试。",
        });
        await db.schedule_runs
          .where("status")
          .anyOf("pending", "running")
          .modify({
            status: "failed",
            finishedAt: now,
            leaseExpiresAt: 0,
            errorCode: "INTERRUPTED",
            errorMessage: "导入的未完成任务已中断，未自动重新调用。",
          });
        await mergeDuplicateConversations(legacyConversationIds);
      });
      await credentials.clear(previousRefs);
    });
  },
  async clearAll(): Promise<void> {
    const previousRefs = (await db.ai_connections.toArray()).map(
      (connection) => connection.apiKeyRef,
    );
    await withDataReplacement(async () => {
      if (
        Capacitor.isNativePlatform() &&
        Capacitor.getPlatform() === "android"
      ) {
        const { clearNativeTasks } =
          await import("../../core/platform/native-tasks");
        await clearNativeTasks();
      }
      await replaceDataTransaction(async () => {
        await clearTables();
        // 用户主动清空后，不因刷新重新加入预设角色或重新迁移旧数据。
        await db.settings.bulkPut([
          { key: "initialized", value: true },
          { key: MIGRATION_MARKER, value: true },
        ]);
      });
      await credentials.clear(previousRefs);
      if (typeof localStorage !== "undefined")
        localStorage.removeItem(LEGACY_KEY);
    });
  },
};
