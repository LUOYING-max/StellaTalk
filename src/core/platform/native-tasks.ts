import { Capacitor, registerPlugin } from "@capacitor/core";
import { ElMessageBox } from "element-plus";
import { activeAccountId, db, type StellaDatabase } from "../../data/db";
import {
  uid,
  type AiConnection,
  type Conversation,
  type Message,
  type Persona,
  type Schedule,
  type ScheduleRun,
  type Space,
  type SpaceMember,
} from "../../data/models";
import { repository as repo } from "../../data/repositories";
import {
  isScheduleRunDeleted,
  isScheduleSlotClaimed,
} from "../../data/repositories/schedule-run-history";
import { plain, validateRecord } from "../../data/repositories/validation";
import { authState } from "../auth/session";
import { credentials } from "../security/credentials";
import { DATA_REPLACEMENT_KEY } from "../security/runtime";
import {
  getSystemNotificationPermission,
  openTaskNotificationSettings,
  requestSystemNotificationPermission,
} from "./notifications";

export interface NativeTaskStatus {
  supported: boolean;
  exactAlarmAllowed: boolean;
  notificationAllowed: boolean;
  headsUpEnabled?: boolean;
  /** Default for tasks with reminders; existing silent tasks keep their strategy. */
  scheduleMode?: "alarmClock" | "exactAllowWhileIdle";
  batteryOptimizationExempt?: boolean;
  running?: boolean;
  pendingTasks?: number;
  lastError?: string;
  lastErrorAt?: number;
  lastAlarmAt?: number;
  lastStartedAt?: number;
  lastCompletedAt?: number;
  lastNotificationAt?: number;
}

/** Only credential references cross this bridge; Android reads its own vault. */
export interface NativeTaskSnapshot {
  accountId: string;
  schedule: Schedule;
  settings: { historyEnabled: boolean };
  conversation: Conversation;
  messages: Message[];
  personas: Persona[];
  connections: AiConnection[];
  space?: Space;
  members: SpaceMember[];
}

interface NativeTaskResult {
  id: string;
  scheduleId: string;
  scheduleUpdatedAt: number;
  scheduledFor: number;
  nextRunAt?: number;
  enabled?: boolean;
  messages: Message[];
  conversation?: Conversation;
  run: ScheduleRun;
}

interface NativeTasksPlugin {
  setAccount(options: {
    accountId: string;
  }): Promise<{ accountId: string; changed: boolean }>;
  clearAccount(options: { accountId?: string }): Promise<unknown>;
  getStatus(options: { accountId?: string }): Promise<NativeTaskStatus>;
  sync(options: {
    accountId: string;
    revision: number;
    tasks: NativeTaskSnapshot[];
  }): Promise<unknown>;
  drainResults(options: { accountId: string }): Promise<{ results: unknown[] }>;
  ackResults(options: { accountId: string; ids: string[] }): Promise<unknown>;
  openAlarmSettings(): Promise<{ opened: boolean }>;
}

const NativeTasks = registerPlugin<NativeTasksPlugin>("NativeTasks");
const MAX_JSON_BYTES = 16 * 1024 * 1024;
const RESULT_MARKER = "native-tasks:result:";
let revision = Date.now();
let synchronizing: Promise<boolean> | undefined;
let syncAgain = false;
let draining: Promise<number> | undefined;
let lastSnapshot: string | undefined;
let lastPermissionState: string | undefined;
let clearing: Promise<void> | undefined;
let snapshotAccountId: string | undefined;

export function isNativeTaskPlatform(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

export async function getNativeTaskStatus(): Promise<NativeTaskStatus> {
  if (!isNativeTaskPlatform())
    return {
      supported: false,
      exactAlarmAllowed: false,
      notificationAllowed: false,
    };
  const scope = authenticatedResultScope();
  if (scope) await prepareNativeTaskAccount(scope);
  const status = await NativeTasks.getStatus(
    scope ? { accountId: scope.accountId } : {},
  );
  if (scope) assertResultScope(scope);
  if (
    !plain(status) ||
    typeof status.supported !== "boolean" ||
    typeof status.exactAlarmAllowed !== "boolean" ||
    typeof status.notificationAllowed !== "boolean" ||
    (status.headsUpEnabled !== undefined &&
      typeof status.headsUpEnabled !== "boolean") ||
    (status.scheduleMode !== undefined &&
      status.scheduleMode !== "alarmClock" &&
      status.scheduleMode !== "exactAllowWhileIdle") ||
    (status.batteryOptimizationExempt !== undefined &&
      typeof status.batteryOptimizationExempt !== "boolean")
  )
    throw new Error("无法确认系统定时任务权限，请更新安装包后重试。");
  return status;
}

/** No listener waits indefinitely for a settings activity: returning requires a new activation. */
export async function ensureNativeTaskPermission(
  isCurrent: () => boolean,
): Promise<boolean> {
  if (!isCurrent()) return false;
  if (!isNativeTaskPlatform()) return true;
  let status = await getNativeTaskStatus();
  if (!isCurrent()) return false;
  if (!status.supported)
    throw new Error("当前安装包不支持系统定时任务，请更新后重试。");
  let notification = await getSystemNotificationPermission();
  if (!isCurrent()) return false;
  if (notification !== "granted") {
    notification = await requestSystemNotificationPermission();
    if (!isCurrent()) return false;
  }
  if (notification !== "granted")
    throw new Error("未获通知权限，任务未创建或启用。请允许通知后重试。");
  status = await getNativeTaskStatus();
  if (!isCurrent()) return false;
  if (!status.exactAlarmAllowed) {
    try {
      await ElMessageBox.confirm(
        "定时自动发消息需要系统的“闹钟和提醒”权限。请在随后打开的系统页面允许该权限，返回应用后重新保存或启用任务。",
        "允许定时发送？",
        {
          confirmButtonText: "去设置",
          cancelButtonText: "暂不开启",
          closeOnClickModal: false,
          type: "info",
        },
      );
    } catch {
      if (!isCurrent()) return false;
      throw new Error("未允许系统定时任务，任务未创建或启用。");
    }
    if (!isCurrent()) return false;
    const result = await NativeTasks.openAlarmSettings();
    if (!isCurrent()) return false;
    throw new Error(
      result.opened
        ? "请在系统页面允许“闹钟和提醒”，返回应用后重新保存或启用任务。"
        : "无法打开系统定时任务设置，请手动允许“闹钟和提醒”后重试。",
    );
  }
  // A channel/app permission can be revoked between the OS prompt and saving.
  if (
    !status.notificationAllowed ||
    (await getSystemNotificationPermission()) !== "granted"
  ) {
    if (!isCurrent()) return false;
    throw new Error("通知权限已关闭，任务未创建或启用。请允许通知后重试。");
  }
  if (status.headsUpEnabled === false) {
    try {
      await ElMessageBox.confirm(
        "聊天消息通知已允许，但系统频道没有开启横幅。请将重要程度设为高，并允许悬浮或横幅通知，返回后重新保存或启用任务。",
        "开启任务回复横幅？",
        {
          confirmButtonText: "去设置",
          cancelButtonText: "暂不开启",
          closeOnClickModal: false,
          type: "info",
        },
      );
    } catch {
      if (!isCurrent()) return false;
      throw new Error("未开启聊天消息横幅，任务未创建或启用。");
    }
    if (!isCurrent()) return false;
    const opened = await openTaskNotificationSettings();
    if (!isCurrent()) return false;
    throw new Error(
      opened
        ? "请在系统页面开启聊天消息横幅，返回后重新保存或启用任务。"
        : "无法打开通知设置，请手动开启聊天消息横幅后重试。",
    );
  }
  return isCurrent();
}

function limitedJson(value: unknown, limit = MAX_JSON_BYTES): void {
  const text = JSON.stringify(value);
  if (
    typeof text !== "string" ||
    text.length > limit ||
    new TextEncoder().encode(text).byteLength > limit
  )
    throw new Error(
      "系统定时任务数据超过安全大小限制，请减少任务数量或上下文后重试。",
    );
}

async function snapshotTasks(): Promise<NativeTaskSnapshot[]> {
  const accountId = authState.user?.id;
  if (!accountId) throw new Error("请登录后同步系统定时任务。");
  const data = await repo.all();
  const settings = await repo.getSettings();
  const tasks: NativeTaskSnapshot[] = [];
  const enabled = data.schedules.filter((item) => item.enabled);
  if (enabled.length > 500)
    throw new Error(
      "系统定时任务最多支持 500 个启用任务，请减少任务数量后重试。",
    );
  for (const source of enabled) {
    const schedule = validateRecord<Schedule>("schedules", source, false);
    const rawSpace =
      schedule.targetType === "space"
        ? data.spaces.find((item) => item.id === schedule.targetId)
        : undefined;
    const members = rawSpace
      ? data.members
          .filter((item) => item.spaceId === rawSpace.id)
          .map((item) => validateRecord<SpaceMember>("members", item, false))
          .sort(
            (a, b) =>
              a.sortOrder - b.sortOrder ||
              a.personaId.localeCompare(b.personaId),
          )
      : [];
    const personas = (
      schedule.targetType === "persona"
        ? data.personas.filter((item) => item.id === schedule.targetId)
        : members
            .map((member) =>
              data.personas.find((item) => item.id === member.personaId),
            )
            .filter((item): item is Persona => Boolean(item))
    ).map((item) => {
      const persona = validateRecord<Persona>("personas", item, false);
      // The native text-only runner does not use image libraries. Leaving up to
      // 400 local bitmaps here would overflow the native task snapshot budget.
      delete persona.mediaLibrary;
      delete persona.mediaPackId;
      delete persona.mediaPackIds;
      return persona;
    });
    if (
      !personas.length ||
      (schedule.targetType === "space" &&
        (!rawSpace || personas.length !== members.length))
    )
      throw new Error(
        `任务“${schedule.name}”的角色或群成员不存在，请重新配置。`,
      );
    const connections = data.connections
      .filter((item) =>
        personas.some((persona) => persona.connectionId === item.id),
      )
      .map((item) => {
        const connection = validateRecord<AiConnection>(
          "connections",
          item,
          false,
        );
        // Android reads this reference from its device vault.
        return {
          ...connection,
          apiKeyRef: credentials.nativeRef(connection.apiKeyRef),
        };
      });
    if (personas.length > 100 || connections.length > 100)
      throw new Error(
        `任务“${schedule.name}”的角色或连接超过 100 个，请减少群成员后重试。`,
      );
    if (
      personas.some(
        (persona) =>
          !connections.some(
            (item) => item.id === persona.connectionId && item.enabled,
          ),
      )
    )
      throw new Error(`任务“${schedule.name}”的 AI 连接未配置或已停用。`);
    const now = Date.now();
    // Persist a canonical destination before arming alarms, so notification taps
    // can resolve it even if they reach the router before results are drained.
    const targetName = rawSpace?.name ?? personas[0]!.name;
    const conversation = await repo.createConversation({
      id: uid(),
      kind: schedule.targetType === "persona" ? "private" : "group",
      title:
        schedule.targetType === "persona"
          ? `与${targetName}的对话`
          : targetName,
      ...(schedule.targetType === "persona"
        ? { personaId: schedule.targetId }
        : { spaceId: schedule.targetId }),
      createdAt: now,
      lastMessageAt: now,
    });
    const snapshot: NativeTaskSnapshot = {
      accountId,
      schedule,
      settings: { historyEnabled: settings.historyEnabled },
      conversation: validateRecord<Conversation>(
        "conversations",
        conversation,
        false,
      ),
      messages: settings.historyEnabled
        ? (await repo.messages(conversation.id, undefined, 200)).map((item) =>
            validateRecord<Message>("messages", item, false),
          )
        : [],
      personas,
      connections,
      ...(rawSpace
        ? { space: validateRecord<Space>("spaces", rawSpace, false) }
        : {}),
      members,
    };
    limitedJson(snapshot, 10 * 1024 * 1024);
    tasks.push(snapshot);
  }
  limitedJson(tasks);
  return tasks;
}

async function isReplacingData(): Promise<boolean> {
  const replacement = (await db.settings.get(DATA_REPLACEMENT_KEY))?.value;
  return typeof replacement === "number" && replacement > Date.now();
}

async function revokeUnsafeSnapshot(
  cause: unknown,
  scope: NativeResultScope,
): Promise<never> {
  assertResultScope(scope);
  lastSnapshot = undefined;
  lastPermissionState = undefined;
  try {
    await NativeTasks.sync({
      accountId: scope.accountId!,
      revision: ++revision,
      tasks: [],
    });
    assertResultScope(scope);
  } catch {
    throw new Error(
      "无法停止旧的系统任务，请关闭应用任务权限后检查配置并重试。",
    );
  }
  throw cause;
}

/** Serialize snapshots; a change during a bridge call triggers one fresh pass. */
export async function syncNativeTasks(): Promise<boolean> {
  if (!isNativeTaskPlatform()) return false;
  const scope = authenticatedResultScope();
  if (!scope) return false;
  if (await isReplacingData()) return false;
  assertResultScope(scope);
  if (clearing) {
    await clearing;
    return false;
  }
  if (synchronizing) {
    syncAgain = true;
    return synchronizing;
  }
  synchronizing = (async () => {
    do {
      syncAgain = false;
      assertResultScope(scope);
      if (await isReplacingData()) return false;
      assertResultScope(scope);
      await prepareNativeTaskAccount(scope);
      await drainNativeTaskResults();
      assertResultScope(scope);
      let tasks: NativeTaskSnapshot[];
      try {
        tasks = await snapshotTasks();
        assertResultScope(scope);
      } catch (cause) {
        return revokeUnsafeSnapshot(cause, scope);
      }
      if (await isReplacingData()) return false;
      assertResultScope(scope);
      // Native getStatus also idempotently rearms permitted stored alarms. This
      // covers a permission/settings round-trip even when content is unchanged.
      const status = await getNativeTaskStatus();
      assertResultScope(scope);
      if (
        tasks.length &&
        (!status.supported ||
          !status.exactAlarmAllowed ||
          !status.notificationAllowed)
      )
        return revokeUnsafeSnapshot(
          new Error(
            "系统定时任务权限已关闭，请允许通知和“闹钟和提醒”后重新启用。",
          ),
          scope,
        );
      if (await isReplacingData()) return false;
      assertResultScope(scope);
      const fingerprint = JSON.stringify(tasks);
      const permissionState = JSON.stringify(status);
      if (
        fingerprint !== lastSnapshot ||
        permissionState !== lastPermissionState
      ) {
        await NativeTasks.sync({
          accountId: scope.accountId!,
          revision: ++revision,
          tasks,
        });
        assertResultScope(scope);
        lastSnapshot = fingerprint;
        lastPermissionState = permissionState;
      }
    } while (syncAgain);
    return true;
  })().finally(() => {
    synchronizing = undefined;
  });
  return synchronizing;
}

/** Stop native claims before replacing a database; old workers cannot revive them. */
export async function clearNativeTasks(): Promise<void> {
  if (!isNativeTaskPlatform()) return;
  if (clearing) return clearing;
  const accountId = snapshotAccountId ?? activeAccountId();
  clearing = (async () => {
    await synchronizing?.catch(() => undefined);
    await draining?.catch(() => undefined);
    await NativeTasks.clearAccount(accountId ? { accountId } : {});
    if (snapshotAccountId === accountId) {
      lastSnapshot = undefined;
      lastPermissionState = undefined;
      snapshotAccountId = undefined;
    }
  })().finally(() => {
    clearing = undefined;
  });
  return clearing;
}

async function readNativeResultPage(
  scope: NativeResultScope,
): Promise<unknown[]> {
  assertResultScope(scope);
  const response = await NativeTasks.drainResults({
    accountId: scope.accountId!,
  });
  assertResultScope(scope);
  if (
    !plain(response) ||
    !Array.isArray(response.results) ||
    response.results.length > 1000
  )
    throw new Error("系统任务结果队列无效。");
  limitedJson(response);
  return response.results;
}

function resultRecord(input: unknown): NativeTaskResult {
  if (!plain(input)) throw new Error("系统任务结果结构无效。");
  limitedJson(input);
  const allowed = [
    "id",
    "scheduleId",
    "scheduleUpdatedAt",
    "scheduledFor",
    "nextRunAt",
    "enabled",
    "messages",
    "conversation",
    "run",
  ];
  const stamp = (value: unknown) =>
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 8.64e15;
  if (
    Object.keys(input).some((key) => !allowed.includes(key)) ||
    typeof input.id !== "string" ||
    !input.id ||
    input.id.length > 200 ||
    typeof input.scheduleId !== "string" ||
    !input.scheduleId ||
    input.scheduleId.length > 200 ||
    !stamp(input.scheduleUpdatedAt) ||
    !stamp(input.scheduledFor) ||
    (input.nextRunAt !== undefined && !stamp(input.nextRunAt)) ||
    (input.enabled !== undefined && typeof input.enabled !== "boolean") ||
    !Array.isArray(input.messages) ||
    input.messages.length > 102
  )
    throw new Error("系统任务结果字段无效。");
  const run = validateRecord<ScheduleRun>("runs", input.run);
  const messages = input.messages.map((item) =>
    validateRecord<Message>("messages", item),
  );
  const conversation =
    input.conversation === undefined
      ? undefined
      : validateRecord<Conversation>("conversations", input.conversation);
  if (
    run.scheduleId !== input.scheduleId ||
    run.scheduledFor !== input.scheduledFor ||
    !["success", "failed", "skipped"].includes(run.status) ||
    run.leaseExpiresAt !== 0 ||
    run.finishedAt === undefined ||
    run.finishedAt < run.startedAt ||
    new Set(messages.map((item) => item.id)).size !== messages.length ||
    messages.some(
      (item) => !["sent", "failed", "cancelled"].includes(item.status),
    ) ||
    (messages.length > 0 && !conversation) ||
    (conversation &&
      (messages.some((item) => item.conversationId !== conversation.id) ||
        (run.conversationId !== undefined &&
          run.conversationId !== conversation.id)))
  )
    throw new Error("系统任务结果引用或状态无效。");
  return {
    ...input,
    run,
    messages,
    ...(conversation ? { conversation } : {}),
  } as NativeTaskResult;
}

interface NativeResultScope {
  accountId: string | undefined;
  userId: string | undefined;
  status: typeof authState.status;
  token: string | null;
  database: StellaDatabase;
}

function authenticatedResultScope(): NativeResultScope | undefined {
  if (authState.status !== "authenticated") return undefined;
  return captureResultScope();
}

/** Native atomically preserves this owner's outbox or discards unowned/other-owner data. */
async function prepareNativeTaskAccount(
  scope: NativeResultScope,
): Promise<void> {
  assertResultScope(scope);
  const result = await NativeTasks.setAccount({ accountId: scope.accountId! });
  assertResultScope(scope);
  if (
    !plain(result) ||
    result.accountId !== scope.accountId ||
    typeof result.changed !== "boolean"
  )
    throw new Error("无法确认系统任务所属账号，请更新安装包后重试。");
  if (result.changed || snapshotAccountId !== scope.accountId) {
    lastSnapshot = undefined;
    lastPermissionState = undefined;
    snapshotAccountId = scope.accountId;
  }
}

function captureResultScope(): NativeResultScope {
  const scope = {
    accountId: activeAccountId(),
    userId: authState.user?.id,
    status: authState.status,
    token: authState.accessToken,
    database: db.settings.db as StellaDatabase,
  };
  assertResultScope(scope);
  return scope;
}

function currentResultScope(scope: NativeResultScope): boolean {
  return (
    activeAccountId() === scope.accountId &&
    authState.user?.id === scope.userId &&
    authState.status === scope.status &&
    authState.accessToken === scope.token &&
    db.settings.db === scope.database &&
    (!scope.accountId ||
      (scope.status === "authenticated" && scope.userId === scope.accountId)) &&
    (scope.status !== "authenticated" ||
      (!!scope.userId && !!scope.token && scope.userId === scope.accountId))
  );
}

function assertResultScope(scope: NativeResultScope): void {
  if (!currentResultScope(scope))
    throw new Error("账号已切换，系统任务结果已保留，等待原账号重新同步。");
}

async function importResult(
  result: NativeTaskResult,
  scope: NativeResultScope,
): Promise<boolean> {
  assertResultScope(scope);
  // Keep every table pinned to this database even if the exported proxy moves.
  const db = scope.database;
  const step = async <T>(operation: () => PromiseLike<T>): Promise<T> => {
    assertResultScope(scope);
    const value = await operation();
    assertResultScope(scope);
    return value;
  };
  return db.transaction(
    "rw",
    [
      db.schedules,
      db.schedule_runs,
      db.conversations,
      db.messages,
      db.personas,
      db.spaces,
      db.space_members,
      db.settings,
    ],
    async () => {
      assertResultScope(scope);
      const replacement = (
        await step(() => db.settings.get(DATA_REPLACEMENT_KEY))
      )?.value;
      if (typeof replacement === "number" && replacement > Date.now())
        throw new Error("正在替换本地数据，请稍后同步任务结果。");
      const marker = `${RESULT_MARKER}${result.id}`;
      if ((await step(() => db.settings.get(marker)))?.value) return false;
      if (
        (await step(() => isScheduleRunDeleted(result.run.id))) ||
        (await step(() =>
          isScheduleSlotClaimed(result.scheduleId, result.scheduledFor),
        ))
      ) {
        await step(() => db.settings.put({ key: marker, value: true }));
        return false;
      }
      const schedule = await step(() => db.schedules.get(result.scheduleId));
      // Late native results must never revive a removed task or overwrite a user edit.
      if (
        !schedule ||
        !schedule.enabled ||
        schedule.updatedAt !== result.scheduleUpdatedAt
      )
        return false;
      const previous = await step(() =>
        db.schedule_runs
          .where("[scheduleId+scheduledFor]")
          .equals([result.scheduleId, result.scheduledFor])
          .first(),
      );
      if (previous) {
        await step(() => db.settings.put({ key: marker, value: true }));
        return false;
      }
      if (await step(() => db.schedule_runs.get(result.run.id)))
        throw new Error("系统任务运行标识冲突，结果尚未导入。");
      const importedRun = { ...result.run };
      if (importedRun.retryOf) {
        if (importedRun.retryOf === importedRun.id)
          throw new Error("系统任务重试来源无效。");
        if (!(await step(() => db.schedule_runs.get(importedRun.retryOf!)))) {
          if (await step(() => isScheduleRunDeleted(importedRun.retryOf!)))
            delete importedRun.retryOf;
          else throw new Error("系统任务重试来源无效。");
        }
      }
      let conversation: Conversation | undefined;
      if (result.conversation) {
        const source = result.conversation;
        const targetMatches =
          schedule.targetType === "persona"
            ? source.kind === "private" &&
              source.personaId === schedule.targetId &&
              !source.spaceId
            : source.kind === "group" &&
              source.spaceId === schedule.targetId &&
              !source.personaId;
        if (!targetMatches) throw new Error("系统任务会话目标无效。");
        if (
          !(await step<Persona | Space | undefined>(() =>
            (schedule.targetType === "persona" ? db.personas : db.spaces).get(
              schedule.targetId,
            ),
          ))
        )
          return false;
        conversation = await step(() =>
          db.conversations
            .where(schedule.targetType === "persona" ? "personaId" : "spaceId")
            .equals(schedule.targetId)
            .first(),
        );
        if (!conversation) {
          if (await step(() => db.conversations.get(source.id)))
            throw new Error("系统任务会话标识冲突，结果尚未导入。");
          conversation = source;
        }
        const historyEnabled = (await step(() => repo.getSettings()))
          .historyEnabled;
        const messages = historyEnabled
          ? result.messages.map((item) => ({
              ...item,
              conversationId: conversation!.id,
              // Older native outbox entries predate the hidden prompt marker.
              ...(item.senderType === "user" ? { hidden: true } : {}),
            }))
          : [];
        for (const message of messages) {
          if (
            message.senderPersonaId &&
            !(await step(() => db.personas.get(message.senderPersonaId!)))
          )
            return false;
          if (
            message.senderType === "assistant" &&
            message.senderPersonaId &&
            schedule.targetType === "persona" &&
            message.senderPersonaId !== schedule.targetId
          )
            throw new Error("系统任务回复角色无效。");
          if (message.promptMessageId) {
            const prompt =
              messages.find((item) => item.id === message.promptMessageId) ??
              (await step(() => db.messages.get(message.promptMessageId!)));
            if (
              prompt &&
              (prompt.senderType !== "user" ||
                prompt.conversationId !== conversation.id)
            )
              throw new Error("系统任务回复关联无效。");
          }
          if (await step(() => db.messages.get(message.id)))
            throw new Error("系统任务消息标识冲突，结果尚未导入。");
        }
        if (messages.length) await step(() => db.messages.bulkAdd(messages));
        const latest = Math.max(
          conversation.lastMessageAt,
          ...messages.map((item) => item.createdAt),
        );
        const destination = conversation;
        await step(() =>
          db.conversations.put({
            ...destination,
            lastMessageAt: latest,
            ...(messages.some(
              (item) =>
                item.senderType === "assistant" && item.status === "sent",
            )
              ? {
                  unread: true,
                  unreadRevision: (destination.unreadRevision ?? 0) + 1,
                }
              : {}),
          }),
        );
      } else if (result.run.conversationId) {
        throw new Error("系统任务结果缺少所属会话。");
      }
      await step(() =>
        db.schedule_runs.add({
          ...importedRun,
          ...(conversation ? { conversationId: conversation.id } : {}),
        }),
      );
      if (
        result.nextRunAt !== undefined &&
        result.nextRunAt >= schedule.nextRunAt
      )
        await step(() =>
          db.schedules.update(schedule.id, {
            nextRunAt: result.nextRunAt,
            // updatedAt is the configuration revision, not the execution cursor.
            enabled: result.enabled ?? schedule.scheduleType !== "once",
          }),
        );
      else if (schedule.scheduleType === "once")
        await step(() => db.schedules.update(schedule.id, { enabled: false }));
      await step(() => db.settings.put({ key: marker, value: true }));
      return true;
    },
  );
}

/** Native keeps a durable outbox until the complete IndexedDB transaction commits. */
export async function drainNativeTaskResults(): Promise<number> {
  if (!isNativeTaskPlatform()) return 0;
  const scope = authenticatedResultScope();
  if (!scope) return 0;
  if (draining) return draining;
  draining = (async () => {
    let imported = 0;
    const acknowledged = new Set<string>();
    try {
      await prepareNativeTaskAccount(scope);
      for (;;) {
        assertResultScope(scope);
        const page = await readNativeResultPage(scope);
        assertResultScope(scope);
        if (!page.length) break;
        for (const raw of page) {
          const result = resultRecord(raw);
          if (acknowledged.has(result.id))
            throw new Error("系统任务结果确认未生效，请稍后重试。");
          if (await importResult(result, scope)) imported++;
          // Never acknowledge first: a crash/rejection between these two steps is
          // recovered by the durable marker and the unique schedule/run slot.
          assertResultScope(scope);
          await NativeTasks.ackResults({
            accountId: scope.accountId!,
            ids: [result.id],
          });
          assertResultScope(scope);
          acknowledged.add(result.id);
        }
      }
    } finally {
      if (
        imported &&
        currentResultScope(scope) &&
        typeof window !== "undefined"
      )
        window.dispatchEvent(new Event("stellatalk:changed"));
    }
    return imported;
  })().finally(() => {
    draining = undefined;
  });
  return draining;
}
