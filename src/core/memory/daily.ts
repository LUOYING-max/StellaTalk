import { reactive } from "vue";
import { liveQuery } from "dexie";
import { activeAccountId, db } from "../../data/db";
import type { Message, Persona } from "../../data/models";
import { authState } from "../auth/session";
import { AppError, safeError } from "../error";
import {
  assertRuntimeCurrent,
  DATA_REPLACEMENT_KEY,
  withRuntimeJob,
} from "../security/runtime";
import { localMemoryDate, memoryDayBounds, memoryTimezone } from "./calendar";
import { appendDailyMemory, hasDailyMemory } from "./daily-text";
import { summarizeDailyMemory } from "./summarize";

export interface DailyMemorySettings {
  enabled: boolean;
  startedAt: number;
  lastWrittenDate?: string;
  lastWrittenAt?: number;
  error?: string;
}
interface MemoryState extends DailyMemorySettings {
  nextDate: string;
  generation: string;
  retryAt?: number;
}
const keyFor = (personaId: string) => `memory:daily:${personaId}`;
const RETRY_MS = 15 * 60_000;
const MAX_DAYS_PER_SCAN = 7;
export const dailyMemoryRuntime = reactive({
  running: false,
  revision: 0,
  error: "",
});
let activeScans = 0;
let serviceEpoch = 0;
const controllers = new Set<AbortController>();
const scanning = new Map<string, Promise<void>>();

function changed() {
  dailyMemoryRuntime.revision++;
  window.dispatchEvent(new Event("stellatalk:changed"));
}
function captureScope() {
  return {
    accountId: activeAccountId(),
    status: authState.status,
    userId: authState.user?.id,
    token: authState.accessToken,
    name: db.name,
    epoch: serviceEpoch,
    // Capture actual tables: the exported db proxy changes when accounts switch.
    settings: db.settings,
    personas: db.personas,
    connections: db.ai_connections,
    conversations: db.conversations,
    members: db.space_members,
    messages: db.messages,
    transaction: db.transaction.bind(db),
  };
}
type Scope = ReturnType<typeof captureScope>;
function isCurrent(scope: Scope) {
  return (
    scope.epoch === serviceEpoch &&
    scope.name === db.name &&
    scope.accountId === activeAccountId() &&
    scope.status === authState.status &&
    scope.userId === authState.user?.id &&
    scope.token === authState.accessToken
  );
}
function assertCurrent(scope: Scope, signal?: AbortSignal) {
  if (!isCurrent(scope) || signal?.aborted) throw new AppError("CANCELLED");
}
function stateValue(value: unknown): value is MemoryState {
  if (!value || typeof value !== "object") return false;
  const state = value as MemoryState;
  return (
    typeof state.enabled === "boolean" &&
    Number.isFinite(state.startedAt) &&
    typeof state.nextDate === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(state.nextDate) &&
    typeof state.generation === "string"
  );
}
function newState(enabled = true): MemoryState {
  return {
    enabled,
    startedAt: Date.now(),
    nextDate: localMemoryDate(),
    generation: crypto.randomUUID(),
  };
}
async function initializeState(
  scope: Scope,
  personaId: string,
): Promise<MemoryState> {
  return scope.transaction("rw", scope.settings, scope.personas, async () => {
    assertCurrent(scope);
    if (!(await scope.personas.get(personaId)))
      throw new AppError("CONFIGURATION");
    assertCurrent(scope);
    const record = await scope.settings.get(keyFor(personaId));
    if (stateValue(record?.value)) return record.value;
    const state = newState();
    assertCurrent(scope);
    await scope.settings.put({ key: keyFor(personaId), value: state });
    return state;
  });
}

export async function getDailyMemorySettings(
  personaId: string,
): Promise<DailyMemorySettings> {
  const scope = captureScope();
  const state = await initializeState(scope, personaId);
  assertCurrent(scope);
  return state;
}

export async function setDailyMemoryEnabled(
  personaId: string,
  enabled: boolean,
): Promise<void> {
  const scope = captureScope();
  await scope.transaction("rw", scope.settings, scope.personas, async () => {
    assertCurrent(scope);
    if (!(await scope.personas.get(personaId)))
      throw new AppError("CONFIGURATION");
    const record = await scope.settings.get(keyFor(personaId));
    const old = stateValue(record?.value) ? record.value : newState();
    assertCurrent(scope);
    if (old.enabled === enabled && stateValue(record?.value)) return;
    const state = {
      ...old,
      ...newState(enabled),
      error: "",
      retryAt: 0,
    };
    await scope.settings.put({ key: keyFor(personaId), value: state });
  });
  assertCurrent(scope);
  changed();
}

async function readDay(scope: Scope, personaId: string, date: string) {
  const bounds = memoryDayBounds(date);
  const privateChats = await scope.conversations
    .where("personaId")
    .equals(personaId)
    .filter((conversation) => conversation.kind === "private")
    .toArray();
  // Membership describes the group now, not who actually spoke in its history.
  const groups = await scope.conversations
    .filter((conversation) => conversation.kind === "group")
    .toArray();
  const ownReplies = await scope.messages
    .where("senderPersonaId")
    .equals(personaId)
    .filter(
      (message) =>
        message.senderType === "assistant" &&
        !message.hidden &&
        message.createdAt >= bounds.start &&
        ["sent", "sending", "streaming"].includes(message.status),
    )
    .toArray();
  const promptIds = [
    ...new Set(ownReplies.flatMap((message) => message.promptMessageId ?? [])),
  ];
  const prompts = new Map(
    (await scope.messages.bulkGet(promptIds))
      .filter(
        (message): message is Message =>
          !!message &&
          message.senderType === "user" &&
          !message.hidden &&
          message.status === "sent" &&
          !!(message.content.trim() || message.attachments?.length),
      )
      .map((message) => [message.id, message]),
  );
  const activeChats = new Set(
    (await scope.settings.where("key").startsWith("runtime:job:").toArray())
      .map((record) => record.value)
      .filter(
        (value): value is { resourceId: string } =>
          !!value &&
          typeof value === "object" &&
          "kind" in value &&
          value.kind === "chat" &&
          "resourceId" in value &&
          typeof value.resourceId === "string" &&
          "expiresAt" in value &&
          typeof value.expiresAt === "number" &&
          value.expiresAt > Date.now(),
      )
      .map((value) => value.resourceId),
  );
  assertCurrent(scope);
  const messages: Message[] = [];
  const context = new Map<string, Message>();
  const evidence = new Map<string, Message>();
  let pending = false;
  for (const conversation of [...privateChats, ...groups]) {
    const rows = await scope.messages
      .where("[conversationId+createdAt]")
      .between(
        [conversation.id, bounds.start],
        [conversation.id, bounds.end],
        true,
        false,
      )
      .toArray();
    assertCurrent(scope);
    const linkedUserIds = new Set<string>();
    const linkedReplyIds = new Set<string>();
    for (const reply of ownReplies) {
      if (reply.conversationId !== conversation.id || !reply.promptMessageId)
        continue;
      const prompt = prompts.get(reply.promptMessageId);
      if (
        !prompt ||
        prompt.conversationId !== conversation.id ||
        prompt.createdAt > reply.createdAt
      )
        continue;
      const promptInDay =
        prompt.createdAt >= bounds.start && prompt.createdAt < bounds.end;
      const replyInDay = reply.createdAt < bounds.end;
      if (!promptInDay && !replyInDay) continue;
      // Include the relationship in the snapshot even when one side belongs to
      // a different date. Editing/deleting this proof must invalidate the result.
      evidence.set(reply.id, reply);
      evidence.set(prompt.id, prompt);
      if (reply.status === "sending" || reply.status === "streaming") {
        pending = true;
        continue;
      }
      if (!(reply.content.trim() || reply.attachments?.length)) continue;
      if (promptInDay) linkedUserIds.add(prompt.id);
      if (replyInDay) linkedReplyIds.add(reply.id);
      if (replyInDay && prompt.createdAt < bounds.start)
        context.set(prompt.id, prompt);
    }
    if (
      conversation.kind === "group" &&
      activeChats.has(conversation.id) &&
      rows.some(
        (message) =>
          message.senderType === "user" &&
          !message.hidden &&
          ["sent", "sending"].includes(message.status),
      )
    )
      // The target partner may still be queued, without its own reply row yet.
      pending = true;
    const relevant = rows.filter((message) => {
      if (message.hidden || message.senderType === "system") return false;
      if (message.senderType === "assistant")
        return (
          (message.senderPersonaId === personaId &&
            (conversation.kind === "private" ||
              linkedReplyIds.has(message.id))) ||
          (conversation.kind === "private" && !message.senderPersonaId)
        );
      return (
        conversation.kind === "private" ||
        message.mentionPersonaIds?.includes(personaId) ||
        linkedUserIds.has(message.id)
      );
    });
    pending ||= relevant.some(
      (m) => m.status === "sending" || m.status === "streaming",
    );
    messages.push(
      ...relevant
        .filter((m) => m.status === "sent")
        .map((message) =>
          message.senderType === "assistant" && !message.senderPersonaId
            ? { ...message, senderPersonaId: personaId }
            : message,
        ),
    );
  }
  messages.sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  const byTime = (a: Message, b: Message) =>
    a.createdAt - b.createdAt || a.id.localeCompare(b.id);
  const contextMessages = [...context.values()].sort(byTime);
  return {
    messages,
    contextMessages,
    pending,
    bounds,
    signature: JSON.stringify({
      messages,
      contextMessages,
      evidence: [...evidence.values()].sort(byTime),
    }),
  };
}

async function archiveDay(
  scope: Scope,
  persona: Persona,
  state: MemoryState,
  signal: AbortSignal,
): Promise<boolean> {
  assertCurrent(scope, signal);
  const date = state.nextDate;
  const day = await readDay(scope, persona.id, date);
  assertCurrent(scope, signal);
  if (day.pending) return false;
  let summary = "";
  const alreadyWritten = hasDailyMemory(persona.memory ?? "", date);
  if (
    !alreadyWritten &&
    [...day.messages, ...day.contextMessages].some(
      (m) =>
        m.senderType === "user" && (m.content.trim() || m.attachments?.length),
    )
  ) {
    if (navigator.onLine === false) throw new AppError("OFFLINE");
    const connection = await scope.connections.get(persona.connectionId);
    assertCurrent(scope, signal);
    if (!connection?.enabled || !(persona.model || connection.defaultModel))
      throw new AppError("CONFIGURATION");
    summary = await summarizeDailyMemory({
      persona,
      connection,
      date,
      timezone: memoryTimezone(),
      messages: day.messages,
      contextMessages: day.contextMessages,
      signal,
    });
    assertCurrent(scope, signal);
    // Deleting/editing source messages during generation invalidates this snapshot.
    const currentDay = await readDay(scope, persona.id, date);
    if (currentDay.pending || currentDay.signature !== day.signature)
      return false;
  }
  return scope.transaction(
    "rw",
    [
      scope.personas,
      scope.settings,
      scope.messages,
      scope.conversations,
      scope.members,
    ],
    async () => {
      assertCurrent(scope, signal);
      await assertRuntimeCurrent("memory", persona.id);
      const record = await scope.settings.get(keyFor(persona.id));
      const current = await scope.personas.get(persona.id);
      assertCurrent(scope, signal);
      if (
        !current ||
        !current.memoryEnabled ||
        !stateValue(record?.value) ||
        !record.value.enabled ||
        record.value.generation !== state.generation ||
        record.value.nextDate !== date
      )
        return false;
      if (
        current.name !== persona.name ||
        current.connectionId !== persona.connectionId ||
        current.model !== persona.model
      )
        return false;
      const verifiedDay = await readDay(scope, persona.id, date);
      assertCurrent(scope, signal);
      if (verifiedDay.pending || verifiedDay.signature !== day.signature)
        return false;
      const next = {
        ...record.value,
        nextDate: day.bounds.next,
        error: "",
        retryAt: 0,
      };
      if (summary && !hasDailyMemory(current.memory ?? "", date)) {
        const memory = appendDailyMemory(current.memory ?? "", date, summary);
        await scope.personas.update(persona.id, {
          memory,
          updatedAt: Date.now(),
        });
        next.lastWrittenDate = date;
        next.lastWrittenAt = Date.now();
      } else if (alreadyWritten || hasDailyMemory(current.memory ?? "", date)) {
        next.lastWrittenDate = date;
      }
      assertCurrent(scope, signal);
      await scope.settings.put({ key: keyFor(persona.id), value: next });
      return true;
    },
  );
}

async function archivePersona(
  scope: Scope,
  personaId: string,
  force: boolean,
  signal: AbortSignal,
) {
  let state = await initializeState(scope, personaId);
  assertCurrent(scope, signal);
  if (
    !state.enabled ||
    (!force && (state.retryAt ?? 0) > Date.now()) ||
    state.nextDate >= localMemoryDate()
  )
    return;
  await withRuntimeJob("memory", personaId, async () => {
    try {
      for (let day = 0; day < MAX_DAYS_PER_SCAN; day++) {
        const current = await scope.settings.get(keyFor(personaId));
        const persona = await scope.personas.get(personaId);
        assertCurrent(scope, signal);
        if (!persona || !persona.memoryEnabled || !stateValue(current?.value))
          return;
        state = current.value;
        if (!state.enabled || state.nextDate >= localMemoryDate()) return;
        if (!(await archiveDay(scope, persona, state, signal))) return;
        changed();
      }
    } catch (cause) {
      if (
        !isCurrent(scope) ||
        signal.aborted ||
        (cause instanceof AppError &&
          ["CANCELLED", "DATA_REPLACING", "JOB_BUSY"].includes(cause.code))
      )
        return;
      const error =
        cause instanceof AppError
          ? cause.safeMessage
          : cause instanceof Error && /100000|100,000/.test(cause.message)
            ? "长期记忆已达到 100000 字上限，请整理后重试。"
            : safeError(cause).safeMessage;
      await scope.transaction(
        "rw",
        scope.settings,
        scope.personas,
        async () => {
          assertCurrent(scope, signal);
          const record = await scope.settings.get(keyFor(personaId));
          if (
            !(await scope.personas.get(personaId)) ||
            !stateValue(record?.value) ||
            !record.value.enabled ||
            record.value.generation !== state.generation
          )
            return;
          assertCurrent(scope, signal);
          await scope.settings.put({
            key: keyFor(personaId),
            value: { ...record.value, error, retryAt: Date.now() + RETRY_MS },
          });
        },
      );
      changed();
    }
  });
}

export function scanDailyMemories(
  options: { force?: boolean } = {},
): Promise<void> {
  const scope = captureScope();
  const scanKey = `${scope.name}:${scope.epoch}`;
  const existing = scanning.get(scanKey);
  if (existing) return existing;
  const controller = new AbortController();
  controllers.add(controller);
  const operation = (async () => {
    activeScans++;
    dailyMemoryRuntime.running = true;
    dailyMemoryRuntime.error = "";
    try {
      const replacement = (await scope.settings.get(DATA_REPLACEMENT_KEY))
        ?.value;
      assertCurrent(scope, controller.signal);
      if (typeof replacement === "number" && replacement > Date.now()) return;
      const personas = await scope.personas.toArray();
      assertCurrent(scope, controller.signal);
      for (const persona of personas) {
        if (!persona.memoryEnabled) continue;
        try {
          await archivePersona(
            scope,
            persona.id,
            !!options.force,
            controller.signal,
          );
        } catch (cause) {
          if (cause instanceof AppError && cause.code === "JOB_BUSY") continue;
          throw cause;
        }
        assertCurrent(scope, controller.signal);
      }
    } catch (cause) {
      if (isCurrent(scope) && !controller.signal.aborted)
        dailyMemoryRuntime.error = safeError(cause).safeMessage;
    } finally {
      controllers.delete(controller);
      activeScans--;
      dailyMemoryRuntime.running = activeScans > 0;
      if (isCurrent(scope)) changed();
    }
  })();
  scanning.set(scanKey, operation);
  const finished = () => {
    if (scanning.get(scanKey) === operation) scanning.delete(scanKey);
  };
  void operation.then(finished, finished);
  return operation;
}

/** Runs at local midnight; resumes missed days after suspension or offline use. */
export function startDailyMemoryService(): () => void {
  let disposed = false;
  let midnight: ReturnType<typeof setTimeout> | undefined;
  const scan = () => {
    if (!disposed) void scanDailyMemories();
  };
  const armMidnight = () => {
    clearTimeout(midnight);
    const end = memoryDayBounds(localMemoryDate()).end;
    midnight = setTimeout(
      () => {
        scan();
        if (!disposed) armMidnight();
      },
      Math.max(1, end - Date.now()),
    );
  };
  const resume = () => {
    if (!document.hidden) {
      armMidnight();
      scan();
    }
  };
  const online = () => {
    if (!disposed) void scanDailyMemories({ force: true });
  };
  const interval = setInterval(scan, 60_000);
  let configuration = "";
  const changes = liveQuery(async () =>
    JSON.stringify([
      (await db.personas.toArray()).map((persona) => [
        persona.id,
        persona.memoryEnabled,
        persona.connectionId,
        persona.model,
      ]),
      (await db.ai_connections.toArray()).map((connection) => [
        connection.id,
        connection.updatedAt,
      ]),
    ]),
  ).subscribe({
    next: (next) => {
      if (disposed || configuration === next) return;
      configuration = next;
      online();
    },
    error: () => {
      if (!disposed)
        dailyMemoryRuntime.error = new AppError("STORAGE").safeMessage;
    },
  });
  document.addEventListener("visibilitychange", resume);
  window.addEventListener("focus", resume);
  window.addEventListener("online", online);
  window.addEventListener("stellatalk:credentials", online);
  armMidnight();
  scan();
  return () => {
    disposed = true;
    serviceEpoch++;
    clearTimeout(midnight);
    clearInterval(interval);
    changes.unsubscribe();
    for (const controller of controllers) controller.abort();
    document.removeEventListener("visibilitychange", resume);
    window.removeEventListener("focus", resume);
    window.removeEventListener("online", online);
    window.removeEventListener("stellatalk:credentials", online);
    dailyMemoryRuntime.error = "";
  };
}
