import { reactive, watch } from "vue";
import type { Router } from "vue-router";
import { activeAccountId, db } from "../../data/db";
import type { Message } from "../../data/models";
import { assistantContent } from "../../data/message-content";
import {
  authenticatedAccountRequest,
  AuthApiError,
  authState,
} from "../auth/session";
import { synchronizePrivateVault } from "../account/private-vault";
import { chatRuntime, getEphemeralMessages } from "../network/chat";
import { isConversationBeingRead } from "../network/conversation-reading";
import {
  backgroundNotificationGuard,
  isApplicationVisible,
} from "../platform/app-visibility";
import {
  showTaskCompletionNotification,
  systemNotificationId,
} from "../platform/notifications";
import { DATA_REPLACEMENT_KEY } from "../security/runtime";
import {
  syncProactiveNative,
  clearProactiveNative,
  markProactiveNativeSeen,
  readProactiveNativeSeen,
} from "./native";
import {
  inQuietHours,
  type ProactiveConfig,
  type ProactiveContextMessage,
  type ProactiveInboxMessage,
  type ProactivePolicy,
} from "./types";

export const proactiveState = reactive({
  policies: [] as ProactivePolicy[],
  loading: false,
  error: "",
  nativeError: "",
});
const endpoint = "/me/proactive";
const nativeApiRoot = (
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8080/api/v1"
).replace(/\/+$/, "");
type Scope = { userId: string; token: string };
let stateOwner = "";
let policyRevision = 0;
let pollNow: (() => void) | undefined;

function scope(): Scope {
  const userId = authState.user?.id;
  const token = authState.accessToken;
  if (
    authState.status !== "authenticated" ||
    !userId ||
    !token ||
    activeAccountId() !== userId
  )
    throw new AuthApiError("请先登录并等待账号数据加载。", "SESSION_CHANGED");
  if (stateOwner !== userId) {
    stateOwner = userId;
    proactiveState.policies = [];
  }
  return { userId, token };
}
function assertScope(current: Scope) {
  if (
    authState.user?.id !== current.userId ||
    authState.accessToken !== current.token ||
    authState.status !== "authenticated" ||
    activeAccountId() !== current.userId
  )
    throw new AuthApiError("账号已切换，请重新操作。", "SESSION_CHANGED");
}
function invalidResponse(): never {
  throw new AuthApiError(
    "主动来信服务返回的数据无效，请更新后端后重试。",
    "INVALID_RESPONSE",
  );
}
function identifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 200 &&
    !/[\s/\\%?#\p{Cc}\p{Cf}]/u.test(value) &&
    value !== "." &&
    value !== ".."
  );
}
function validPolicy(value: unknown): ProactivePolicy {
  if (!value || typeof value !== "object") return invalidResponse();
  const policy = value as ProactivePolicy;
  if (
    !identifier(policy.conversationId) ||
    !identifier(policy.personaId) ||
    typeof policy.enabled !== "boolean" ||
    typeof policy.notificationsEnabled !== "boolean" ||
    typeof policy.conversationTitle !== "string" ||
    typeof policy.timezone !== "string" ||
    !/^\d{2}:\d{2}$/.test(policy.quietStart) ||
    !/^\d{2}:\d{2}$/.test(policy.quietEnd) ||
    !Number.isSafeInteger(policy.version) ||
    policy.version < 1 ||
    !Number.isFinite(policy.intervalMinutes) ||
    !Number.isFinite(policy.probabilityPercent)
  )
    return invalidResponse();
  return policy;
}
function validInbox(value: unknown): ProactiveInboxMessage {
  if (!value || typeof value !== "object") return invalidResponse();
  const item = value as ProactiveInboxMessage;
  if (
    !identifier(item.id) ||
    !identifier(item.conversationId) ||
    !identifier(item.personaId) ||
    typeof item.content !== "string" ||
    !item.content.trim() ||
    item.content.length > 32000 ||
    typeof item.senderName !== "string" ||
    typeof item.avatar !== "string" ||
    typeof item.notificationsEnabled !== "boolean" ||
    !Number.isSafeInteger(item.createdAt) ||
    item.createdAt < 1 ||
    (item.readAt !== null && !Number.isSafeInteger(item.readAt))
  )
    return invalidResponse();
  return { ...item, content: assistantContent(item.content) };
}

async function syncNative(current: Scope) {
  assertScope(current);
  try {
    await syncProactiveNative({
      apiBaseUrl: nativeApiRoot,
      userId: current.userId,
      accessToken: current.token,
      enabled: proactiveState.policies.some(
        (policy) => policy.enabled && policy.notificationsEnabled,
      ),
    });
    assertScope(current);
    proactiveState.nativeError = "";
  } catch (cause) {
    assertScope(current);
    proactiveState.nativeError =
      cause instanceof Error ? cause.message : "后台通知登记失败，请重试。";
  }
}
export async function loadProactivePolicies(): Promise<ProactivePolicy[]> {
  const current = scope();
  const revision = policyRevision;
  proactiveState.loading = true;
  try {
    const response = await authenticatedAccountRequest<unknown[]>(endpoint);
    assertScope(current);
    if (!Array.isArray(response.data) || response.data.length > 20)
      return invalidResponse();
    const policies = response.data.map(validPolicy);
    if (revision === policyRevision) proactiveState.policies = policies;
    proactiveState.error = "";
    await syncNative(current).catch(() => undefined);
    return proactiveState.policies;
  } catch (cause) {
    assertScope(current);
    proactiveState.error =
      cause instanceof Error ? cause.message : "无法读取主动来信设置。";
    throw cause;
  } finally {
    if (
      authState.user?.id === current.userId &&
      authState.accessToken === current.token
    )
      proactiveState.loading = false;
  }
}

async function conversationContext(conversationId: string, current: Scope) {
  const messagesTable = db.messages;
  const saved = await messagesTable
    .where("[conversationId+createdAt+id]")
    .between(
      [conversationId, 0, ""],
      [conversationId, 8.64e15, "\uffff"],
      true,
      true,
    )
    .reverse()
    .limit(12)
    .toArray();
  const lastUser = await messagesTable
    .where("[conversationId+createdAt+id]")
    .between(
      [conversationId, 0, ""],
      [conversationId, 8.64e15, "\uffff"],
      true,
      true,
    )
    .reverse()
    .filter((message) => message.senderType === "user")
    .first();
  assertScope(current);
  const messages = [
    ...new Map(
      [...saved, ...getEphemeralMessages(conversationId)].map((item) => [
        item.id,
        item,
      ]),
    ).values(),
  ]
    .filter(
      (message) => message.senderType !== "system" && message.status === "sent",
    )
    .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  let remaining = 16000;
  const context: ProactiveContextMessage[] = [];
  for (const message of messages.slice(-12).reverse()) {
    const content = (
      message.senderType === "assistant"
        ? assistantContent(message.content)
        : message.content
    ).slice(-Math.min(4000, remaining));
    if (!content || remaining <= 0) continue;
    remaining -= content.length;
    context.unshift({
      role: message.senderType as "user" | "assistant",
      content,
      createdAt: Math.min(message.createdAt, Date.now()),
    });
  }
  return {
    context,
    lastUserMessageAt: Math.min(
      Math.max(
        lastUser?.createdAt ?? 0,
        messages.filter((message) => message.senderType === "user").at(-1)
          ?.createdAt ?? 0,
      ),
      Date.now(),
    ),
  };
}

export async function saveProactivePolicy(
  conversationId: string,
  config: ProactiveConfig,
  version: number,
) {
  const current = scope();
  if (!identifier(conversationId)) return invalidResponse();
  const conversation =
    (await db.conversations.get(conversationId)) ??
    (await db.conversations
      .where("personaId")
      .equals(config.personaId)
      .first());
  assertScope(current);
  if (
    config.enabled &&
    (!conversation ||
      conversation.kind !== "private" ||
      conversation.personaId !== config.personaId)
  )
    throw new Error("仅支持为当前账号的私聊开启主动来信。请先打开对应私聊。");
  // Explicit enable is also consent to sync the model's private configuration.
  if (config.enabled) await synchronizePrivateVault();
  assertScope(current);
  const context = conversation
    ? await conversationContext(conversation.id, current)
    : { context: [], lastUserMessageAt: 0 };
  const response = await authenticatedAccountRequest<ProactivePolicy>(
    `${endpoint}/${encodeURIComponent(conversationId)}`,
    {
      method: "PUT",
      body: JSON.stringify({
        personaId: config.personaId,
        conversationTitle: config.conversationTitle,
        enabled: config.enabled,
        intervalMinutes: config.intervalMinutes,
        probabilityPercent: config.probabilityPercent,
        idleMinutes: config.idleMinutes,
        cooldownMinutes: config.cooldownMinutes,
        dailyLimit: config.dailyLimit,
        timezone: config.timezone,
        quietStart: config.quietStart,
        quietEnd: config.quietEnd,
        notificationsEnabled: config.notificationsEnabled,
        version,
        ...context,
      }),
    },
  );
  assertScope(current);
  const policy = validPolicy(response.data);
  policyRevision++;
  proactiveState.policies = [
    ...proactiveState.policies.filter(
      (item) => item.conversationId !== conversationId,
    ),
    policy,
  ];
  await syncNative(current).catch(() => undefined);
  pollNow?.();
  return policy;
}
export async function deleteProactivePolicy(conversationId: string) {
  const current = scope();
  await authenticatedAccountRequest(
    `${endpoint}/${encodeURIComponent(conversationId)}`,
    { method: "DELETE" },
  );
  assertScope(current);
  policyRevision++;
  proactiveState.policies = proactiveState.policies.filter(
    (item) => item.conversationId !== conversationId,
  );
  await syncNative(current).catch(() => undefined);
}
export async function rollProactivePolicy(conversationId: string) {
  const current = scope();
  await sendActivity(
    conversationId,
    current,
    true,
    Boolean(chatRuntime.active[conversationId]),
  );
  const response = await authenticatedAccountRequest<ProactivePolicy>(
    `${endpoint}/${encodeURIComponent(conversationId)}/roll`,
    { method: "POST", signal: AbortSignal.timeout(75000) },
  );
  assertScope(current);
  const policy = validPolicy(response.data);
  policyRevision++;
  proactiveState.policies = proactiveState.policies.map((item) =>
    item.conversationId === conversationId ? policy : item,
  );
  pollNow?.();
  return policy;
}

const activitySignatures = new Map<string, string>();
async function sendActivity(
  conversationId: string,
  current: Scope,
  force = false,
  busy = false,
) {
  const policy = proactiveState.policies.find(
    (item) => item.conversationId === conversationId,
  );
  const local = policy
    ? await db.conversations.where("personaId").equals(policy.personaId).first()
    : undefined;
  assertScope(current);
  busy ||= Boolean(chatRuntime.active[local?.id ?? conversationId]);
  const context = await conversationContext(
    local?.id ?? conversationId,
    current,
  );
  const payload = { ...context, busyUntil: busy ? Date.now() + 120000 : 0 };
  const signature = JSON.stringify({ ...context, busy });
  if (!force && activitySignatures.get(conversationId) === signature) return;
  await authenticatedAccountRequest(
    `${endpoint}/${encodeURIComponent(conversationId)}/activity`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  assertScope(current);
  activitySignatures.set(conversationId, signature);
}

/** Bind the actual tables before awaiting, so account switches cannot redirect a write. */
export async function importProactiveInbox(
  inbox: ProactiveInboxMessage[],
  current: Scope,
  visibleConversationId: string,
): Promise<{ message: ProactiveInboxMessage; fresh: boolean }[]> {
  const tables = {
    messages: db.messages,
    conversations: db.conversations,
    personas: db.personas,
    settings: db.settings,
  };
  return tables.messages.db.transaction(
    "rw",
    Object.values(tables),
    async () => {
      assertScope(current);
      const replacement = (await tables.settings.get(DATA_REPLACEMENT_KEY))
        ?.value;
      if (typeof replacement === "number" && replacement > Date.now())
        return [];
      const imported: { message: ProactiveInboxMessage; fresh: boolean }[] = [];
      for (const source of inbox) {
        assertScope(current);
        const marker = `proactive:import:${source.id}`;
        const alreadyImported = Boolean(await tables.settings.get(marker));
        const persona = await tables.personas.get(source.personaId);
        if (!persona) continue;
        const existing = await tables.conversations
          .where("personaId")
          .equals(source.personaId)
          .first();
        let conversation =
          existing ?? (await tables.conversations.get(source.conversationId));
        if (
          conversation &&
          (conversation.kind !== "private" ||
            conversation.personaId !== source.personaId)
        )
          continue;
        // A retained server inbox must not recreate a locally deleted chat.
        if (!conversation && alreadyImported) continue;
        if (!conversation) {
          conversation = {
            id: source.conversationId,
            kind: "private",
            personaId: source.personaId,
            title: `与${persona.name}的对话`,
            createdAt: source.createdAt,
            lastMessageAt: source.createdAt,
          };
          await tables.conversations.add(conversation);
        }
        const message = { ...source, conversationId: conversation.id };
        const notice = `proactive:notice:${source.id}`;
        const seen = Boolean(await tables.settings.get(notice));
        if (!alreadyImported) {
          const record: Message = {
            id: `proactive-${source.id}`,
            conversationId: conversation.id,
            senderType: "assistant",
            senderPersonaId: source.personaId,
            content: source.content,
            status: "sent",
            createdAt: source.createdAt,
            completedAt: source.createdAt,
          };
          await tables.messages.put(record);
          await tables.conversations.update(conversation.id, {
            lastMessageAt: Math.max(
              conversation.lastMessageAt,
              source.createdAt,
            ),
            unread:
              conversation.unread ||
              (!source.readAt && conversation.id !== visibleConversationId),
            unreadRevision: (conversation.unreadRevision ?? 0) + 1,
          });
          await tables.settings.put({ key: marker, value: true });
        }
        imported.push({ message, fresh: !seen });
      }
      assertScope(current);
      return imported;
    },
  );
}

export function startProactiveService(
  router: Router,
): (clearNative?: boolean) => void {
  const current = scope();
  const noticeSettings = db.settings;
  let stopped = false;
  let polling = false;
  let again = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activityTimer: ReturnType<typeof setTimeout> | undefined;
  let lastActivitySync = 0;
  let lastPolicySync: number | undefined;
  const valid = () =>
    !stopped &&
    authState.user?.id === current.userId &&
    authState.accessToken === current.token &&
    activeAccountId() === current.userId;
  async function acknowledge(
    messages: ProactiveInboxMessage[],
    notificationIds?: number[],
  ) {
    if (!messages.length || !valid()) return;
    await noticeSettings.bulkPut(
      messages.map((message) => ({
        key: `proactive:notice:${message.id}`,
        value: true,
      })),
    );
    if (!valid()) return;
    await markProactiveNativeSeen(
      current.userId,
      messages.map((message) => message.id),
      ...(notificationIds ? [notificationIds] : []),
    ).catch(() => undefined);
  }
  const activeChat = () =>
    !document.hidden &&
    /^\/chats\/[^/]+(?:\/stickers\/\w+)?$/.test(router.currentRoute.value.path)
      ? String(router.currentRoute.value.params.id ?? "")
      : "";
  const readChat = () => {
    const conversationId = activeChat();
    return conversationId && isConversationBeingRead(conversationId)
      ? conversationId
      : "";
  };
  async function syncActivities(force = false) {
    if (!valid()) return;
    for (const policy of proactiveState.policies.filter(
      (item) => item.enabled,
    )) {
      if (!valid()) return;
      const local = await db.conversations
        .where("personaId")
        .equals(policy.personaId)
        .first();
      if (!valid()) return;
      // Opening a chat or an in-flight generation is a short, renewable busy lease.
      const busy =
        activeChat() === (local?.id ?? policy.conversationId) ||
        Boolean(chatRuntime.active[local?.id ?? policy.conversationId]);
      await sendActivity(
        policy.conversationId,
        current,
        force && busy,
        busy,
      ).catch(() => undefined);
    }
  }
  async function tick() {
    if (!valid()) return;
    if (polling) {
      again = true;
      return;
    }
    clearTimeout(timer);
    polling = true;
    let delay = document.hidden ? 15000 : 5000;
    try {
      // Receive and save messages before settings or activity requests can delay them.
      const response = await authenticatedAccountRequest<unknown[]>(
        `${endpoint}/inbox`,
      );
      if (!valid()) return;
      if (!Array.isArray(response.data) || response.data.length > 100)
        return invalidResponse();
      const inbox = response.data.map(validInbox);
      const nativeSeen = new Set(
        await readProactiveNativeSeen(current.userId).catch(() => []),
      );
      if (!valid()) return;
      const imported = await importProactiveInbox(inbox, current, readChat());
      if (!valid()) return;
      if (imported.some((item) => item.fresh))
        window.dispatchEvent(new Event("stellatalk:changed"));
      const currentPathId = String(router.currentRoute.value.params.id ?? "");
      for (const { message } of imported) {
        const original = inbox.find((item) => item.id === message.id)!;
        if (
          currentPathId === original.conversationId &&
          original.conversationId !== message.conversationId
        )
          await router.replace(
            `/chats/${encodeURIComponent(message.conversationId)}`,
          );
        if (!message.readAt && readChat() === message.conversationId)
          await authenticatedAccountRequest(
            `${endpoint}/inbox/${encodeURIComponent(message.id)}/read`,
            { method: "POST" },
          );
      }
      // Local policy changes update reactive state immediately. Refresh remote
      // settings separately from the faster inbox cadence, and keep notices
      // pending if a required refresh fails rather than using stale rules.
      if (
        lastPolicySync === undefined ||
        Date.now() - lastPolicySync >= 60000
      ) {
        await loadProactivePolicies();
        if (!valid()) return;
        lastPolicySync = Date.now();
      }
      const canNotify = (message: ProactiveInboxMessage) => {
        const policy = proactiveState.policies.find(
          (item) => item.personaId === message.personaId,
        );
        return (
          valid() &&
          !isApplicationVisible() &&
          !nativeSeen.has(message.id) &&
          !message.readAt &&
          message.notificationsEnabled &&
          policy?.enabled === true &&
          policy.notificationsEnabled &&
          !inQuietHours(policy) &&
          readChat() !== message.conversationId &&
          Date.now() - message.createdAt < 86400000
        );
      };
      const alertable = imported.filter(
        ({ message, fresh }) => fresh && canNotify(message),
      );
      if (!valid()) return;
      const alertIds = new Set(alertable.map(({ message }) => message.id));
      await acknowledge(
        imported
          .filter(({ message }) => !alertIds.has(message.id))
          .map(({ message }) => message),
      );
      const byConversation = new Map<string, ProactiveInboxMessage[]>();
      for (const { message } of alertable) {
        const messages = byConversation.get(message.conversationId) ?? [];
        messages.push(message);
        byConversation.set(message.conversationId, messages);
      }
      const deliveries = [...byConversation.values()]
        .map((messages) => ({
          messages,
          newest: messages.reduce((latest, message) =>
            message.createdAt >= latest.createdAt ? message : latest,
          ),
        }))
        .sort((left, right) => right.newest.createdAt - left.newest.createdAt)
        .slice(0, 3);
      let notificationFailed = false;
      for (const { messages, newest: message } of deliveries) {
        if (!valid()) return;
        const background = backgroundNotificationGuard();
        if (!canNotify(message)) {
          await acknowledge(messages);
          continue;
        }
        const source = inbox.find((item) => item.id === message.id)!;
        const notificationKey = `proactive:${current.userId}:${source.conversationId}`;
        const shown = await showTaskCompletionNotification(
          "主动来信",
          notificationKey,
          message.conversationId,
          {
            senderName: message.senderName,
            avatar: message.avatar,
            content: message.content,
          },
          () => canNotify(message) && background(),
        );
        if (!valid()) return;
        if (shown)
          await acknowledge(messages, [systemNotificationId(notificationKey)]);
        else if (!canNotify(message) || !background())
          await acknowledge(messages);
        else notificationFailed = true;
      }
      const notificationError =
        "系统通知未发送，请检查通知权限；来信已保存在聊天中。";
      if (notificationFailed) proactiveState.nativeError = notificationError;
      else if (proactiveState.nativeError === notificationError)
        proactiveState.nativeError = "";
      proactiveState.error = "";
      if (Date.now() - lastActivitySync >= 60000) {
        lastActivitySync = Date.now();
        void syncActivities(true).catch(() => undefined);
      }
    } catch (cause) {
      if (valid())
        proactiveState.error =
          cause instanceof Error ? cause.message : "主动来信暂未同步。";
      delay = document.hidden ? 30000 : 15000;
    } finally {
      polling = false;
      if (valid()) {
        timer = setTimeout(() => void tick(), again ? 0 : delay);
        again = false;
      }
    }
  }
  function updateActivity() {
    clearTimeout(activityTimer);
    activityTimer = setTimeout(() => {
      if (valid()) void syncActivities().catch(() => undefined);
    }, 200);
  }
  const stopWatch = watch(() => chatRuntime.revision, updateActivity);
  const stopRouteWatch = watch(
    () => router.currentRoute.value.fullPath,
    () => {
      updateActivity();
      void tick();
    },
  );
  const resume = () => {
    updateActivity();
    void tick();
  };
  window.addEventListener("online", resume);
  window.addEventListener("stellatalk:changed", updateActivity);
  document.addEventListener("visibilitychange", resume);
  pollNow = resume;
  void tick();
  return (clearNative = false) => {
    stopped = true;
    clearTimeout(timer);
    clearTimeout(activityTimer);
    stopWatch();
    stopRouteWatch();
    activitySignatures.clear();
    if (pollNow === resume) pollNow = undefined;
    proactiveState.policies = [];
    proactiveState.error = "";
    proactiveState.nativeError = "";
    proactiveState.loading = false;
    window.removeEventListener("online", resume);
    window.removeEventListener("stellatalk:changed", updateActivity);
    document.removeEventListener("visibilitychange", resume);
    if (clearNative) void clearProactiveNative().catch(() => undefined);
  };
}
