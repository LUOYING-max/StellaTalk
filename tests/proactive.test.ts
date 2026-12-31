import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import {
  activateAccountDatabase,
  activeAccountId,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import type {
  ProactiveInboxMessage,
  ProactivePolicy,
} from "../src/core/proactive/types";
import { inQuietHours } from "../src/core/proactive/types";
import { repository } from "../src/data/repositories";

// 实时推送相关用例暂缓，草稿见 docs/deferred-realtime-push。

const session = vi.hoisted(() => ({
  state: {
    status: "authenticated",
    user: { id: "proactive-test" } as { id: string } | null,
    accessToken: "test-token",
  },
  request: vi.fn(),
  sync: vi.fn(async () => {}),
}));
vi.mock("../src/core/auth/session", () => ({
  authState: session.state,
  authenticatedAccountRequest: session.request,
  AuthApiError: class extends Error {
    constructor(
      message: string,
      readonly code = "",
    ) {
      super(message);
    }
  },
}));
vi.mock("../src/core/account/private-vault", () => ({
  synchronizePrivateVault: session.sync,
}));
vi.mock("../src/core/proactive/native", () => ({
  syncProactiveNative: vi.fn(async () => {}),
  clearProactiveNative: vi.fn(async () => {}),
  markProactiveNativeSeen: vi.fn(async () => {}),
  readProactiveNativeSeen: vi.fn(async () => []),
}));
vi.mock("../src/core/network/chat", () => ({
  chatRuntime: { active: {}, revision: 0 },
  getEphemeralMessages: vi.fn(() => []),
}));
vi.mock("../src/core/network/conversation-reading", () => ({
  isConversationBeingRead: vi.fn(() => true),
}));
vi.mock("../src/core/platform/notifications", () => ({
  showTaskCompletionNotification: vi.fn(),
  systemNotificationId: vi.fn(() => 12345),
}));
import {
  importProactiveInbox,
  proactiveState,
  saveProactivePolicy,
  loadProactivePolicies,
  startProactiveService,
} from "../src/core/proactive";
import {
  markProactiveNativeSeen,
  readProactiveNativeSeen,
  syncProactiveNative,
} from "../src/core/proactive/native";
import { showTaskCompletionNotification } from "../src/core/platform/notifications";
import { isConversationBeingRead } from "../src/core/network/conversation-reading";

let stopService: (() => void) | undefined;

const now = Date.parse("2026-11-09T10:00:00Z");
const inbox: ProactiveInboxMessage = {
  id: "cloud-message",
  conversationId: "cloud-chat",
  personaId: "partner",
  senderName: "伙伴",
  avatar: "伴",
  content: "天晚了，要不要聊聊今天的趣事？",
  createdAt: now,
  readAt: null,
  notificationsEnabled: true,
};
const policy: ProactivePolicy = {
  conversationId: "local-chat",
  personaId: "partner",
  conversationTitle: "与伙伴的对话",
  enabled: true,
  intervalMinutes: 30,
  probabilityPercent: 20,
  currentProbabilityPercent: 30,
  consecutiveMisses: 1,
  lastProbabilityPercent: 20,
  idleMinutes: 30,
  cooldownMinutes: 120,
  dailyLimit: 3,
  timezone: "Asia/Shanghai",
  quietStart: "23:00",
  quietEnd: "08:00",
  notificationsEnabled: true,
  version: 1,
  nextCheckAt: now + 1800000,
  lastSentAt: 0,
  lastUserMessageAt: 0,
  lastRoll: 80,
  lastOutcome: "miss",
  lastCheckedAt: now,
  errorMessage: "",
  sentToday: 0,
};

beforeEach(async () => {
  vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  vi.clearAllMocks();
  session.state.user = { id: "proactive-test" };
  session.state.accessToken = "test-token";
  session.state.status = "authenticated";
  localStorage.clear();
  await activateAccountDatabase("proactive-test");
  await db.delete();
  await db.open();
  await db.personas.put({
    id: "partner",
    name: "伙伴",
    avatar: "伴",
    description: "",
    systemPrompt: "温柔聊天",
    connectionId: "connection",
    model: "test",
    temperature: 0.7,
    maxOutputTokens: 1000,
    memoryEnabled: true,
    createdAt: 1,
    updatedAt: 1,
  });
  await db.conversations.put({
    id: "local-chat",
    kind: "private",
    personaId: "partner",
    title: "与伙伴的对话",
    createdAt: 1,
    lastMessageAt: 1,
  });
  proactiveState.policies = [];
  vi.mocked(isConversationBeingRead).mockReturnValue(true);
  vi.mocked(readProactiveNativeSeen).mockResolvedValue([]);
  vi.mocked(showTaskCompletionNotification).mockResolvedValue(true);
});
afterEach(async () => {
  stopService?.();
  stopService = undefined;
  await flushPromises();
  await db.delete();
  deactivateAccountDatabase();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
const current = () => ({
  userId: activeAccountId()!,
  token: session.state.accessToken,
});

describe("主动来信同步", () => {
  it("同一伙伴复用本机私聊，多次拉取不重复、不伪造用户消息", async () => {
    const first = await importProactiveInbox([inbox], current(), "");
    expect(first[0]).toMatchObject({
      fresh: true,
      message: { conversationId: "local-chat" },
    });
    expect((await importProactiveInbox([inbox], current(), ""))[0]?.fresh).toBe(
      true,
    );
    await db.settings.put({ key: `proactive:notice:${inbox.id}`, value: true });
    expect((await importProactiveInbox([inbox], current(), ""))[0]?.fresh).toBe(
      false,
    );
    expect(await db.messages.count()).toBe(1);
    expect(await db.messages.toArray()).toMatchObject([
      { senderType: "assistant", content: inbox.content },
    ]);
    expect(await db.conversations.count()).toBe(1);
    expect(await db.conversations.get("local-chat")).toMatchObject({
      unread: true,
      unreadRevision: 1,
    });
  });
  it.each([now, now - 1])(
    "晚导入的同毫秒或旧时间通知（%s）保留未读，显示后可确认",
    async (createdAt) => {
      await importProactiveInbox([inbox], current(), "");
      expect(await repository.markConversationRead("local-chat", now, 1)).toBe(
        true,
      );
      const delayed = { ...inbox, id: "late-inbox", createdAt };
      await importProactiveInbox([delayed], current(), "");
      expect(await db.conversations.get("local-chat")).toMatchObject({
        unread: true,
        unreadRevision: 2,
        lastMessageAt: now,
      });
      expect(await repository.markConversationRead("local-chat", now, 1)).toBe(
        false,
      );
      expect((await db.conversations.get("local-chat"))?.unread).toBe(true);
      expect(await repository.markConversationRead("local-chat", now, 2)).toBe(
        true,
      );
    },
  );
  it("当前会话不标未读，删除后的消息不会被旧收件箱复活", async () => {
    await importProactiveInbox([inbox], current(), "local-chat");
    expect((await db.conversations.get("local-chat"))?.unread).toBeFalsy();
    await db.messages.clear();
    await importProactiveInbox([inbox], current(), "");
    expect(await db.messages.count()).toBe(0);
  });
  it("删除整个私聊后，已导入的旧来信不会重建空会话", async () => {
    await importProactiveInbox([inbox], current(), "");
    await db.messages.clear();
    await db.conversations.clear();
    expect(await importProactiveInbox([inbox], current(), "")).toEqual([]);
    expect(await db.messages.count()).toBe(0);
    expect(await db.conversations.count()).toBe(0);
    const next = { ...inbox, id: "new-cloud-message", createdAt: now + 1 };
    expect(await importProactiveInbox([next], current(), "")).toHaveLength(1);
    expect(await db.messages.count()).toBe(1);
    expect(await db.conversations.count()).toBe(1);
  });
  it("旧账号响应与正在替换的数据不能写入当前账号", async () => {
    await expect(
      importProactiveInbox(
        [inbox],
        { userId: "someone-else", token: "wrong" },
        "",
      ),
    ).rejects.toThrow("账号已切换");
    expect(await db.messages.count()).toBe(0);
    await db.settings.put({
      key: "runtime:replacement",
      value: Date.now() + 60000,
    });
    expect(await importProactiveInbox([inbox], current(), "")).toEqual([]);
    expect(await db.messages.count()).toBe(0);
  });
  it("保存先同步加密配置，只上传最近12条且总字数有上限", async () => {
    await db.messages.bulkPut(
      Array.from({ length: 20 }, (_, index) => ({
        id: `message-${index}`,
        conversationId: "local-chat",
        senderType: "user" as const,
        content: "字".repeat(5000),
        status: "sent" as const,
        createdAt: index + 1,
      })),
    );
    session.request.mockImplementation(
      async (path: string, options: RequestInit) => {
        expect(path).toBe("/me/proactive/local-chat");
        const body = JSON.parse(String(options.body));
        expect(body.context.length).toBeLessThanOrEqual(12);
        expect(
          body.context.reduce(
            (total: number, message: { content: string }) =>
              total + message.content.length,
            0,
          ),
        ).toBeLessThanOrEqual(16000);
        expect(body.context.at(-1).createdAt).toBe(20);
        expect(body.currentProbabilityPercent).toBeUndefined();
        expect(body.lastUserMessageAt).toBe(20);
        expect(body.apiKey).toBeUndefined();
        return { data: policy };
      },
    );
    await saveProactivePolicy("local-chat", policy, 0);
    expect(session.sync).toHaveBeenCalledOnce();
    expect(proactiveState.policies[0]?.currentProbabilityPercent).toBe(30);
  });
  it("拒绝不完整的服务响应，保留原规则", async () => {
    proactiveState.policies = [policy];
    session.request.mockResolvedValue({ data: [{ enabled: true }] });
    await expect(loadProactivePolicies()).rejects.toThrow("数据无效");
    expect(proactiveState.policies).toEqual([policy]);
  });
  it("规则保存成功而原生登记失败时保留规则和失败状态，重试成功后清除状态", async () => {
    session.request.mockResolvedValue({ data: policy });
    vi.mocked(syncProactiveNative).mockRejectedValueOnce(
      new Error("后台通知登记失败，请重试。"),
    );
    await expect(saveProactivePolicy("local-chat", policy, 0)).resolves.toEqual(
      policy,
    );
    expect(proactiveState.policies).toEqual([policy]);
    expect(proactiveState.nativeError).toBe("后台通知登记失败，请重试。");
    await saveProactivePolicy("local-chat", policy, 1);
    expect(proactiveState.nativeError).toBe("");
    expect(proactiveState.policies).toEqual([policy]);
  });
});

describe("主动通知免打扰", () => {
  it("按规则时区计算跨午夜时段，结束时间可恢复提醒", () => {
    expect(inQuietHours(policy, Date.parse("2026-11-09T15:00:00Z"))).toBe(true);
    expect(inQuietHours(policy, Date.parse("2026-11-10T00:00:00Z"))).toBe(
      false,
    );
    expect(
      inQuietHours({ ...policy, quietStart: "08:00", quietEnd: "08:00" }, now),
    ).toBe(false);
    expect(inQuietHours({ ...policy, timezone: "Invalid/Zone" }, now)).toBe(
      true,
    );
  });
});

async function receiveWithSystemNotifications(
  options: {
    hidden?: boolean;
    path?: string;
    message?: Partial<ProactiveInboxMessage>;
    messages?: ProactiveInboxMessage[];
    rule?: Partial<ProactivePolicy>;
    nativeSeen?: string[];
    notificationShown?: boolean;
    reading?: boolean;
  } = {},
) {
  vi.spyOn(Date, "now").mockReturnValue(now);
  vi.spyOn(document, "hidden", "get").mockReturnValue(options.hidden ?? true);
  vi.mocked(isConversationBeingRead).mockReturnValue(options.reading ?? true);
  vi.mocked(readProactiveNativeSeen).mockResolvedValue(
    options.nativeSeen ?? [],
  );
  vi.mocked(showTaskCompletionNotification).mockResolvedValue(
    options.notificationShown ?? true,
  );
  session.request.mockImplementation(async (path: string) => {
    if (path === "/me/proactive")
      return { data: [{ ...policy, ...options.rule }] };
    if (path === "/me/proactive/inbox")
      return { data: options.messages ?? [{ ...inbox, ...options.message }] };
    return { data: {} };
  });
  const router = await startServiceAt(options.path);
  if (options.notificationShown === false) {
    await vi.waitFor(() =>
      expect(proactiveState.nativeError).toContain("系统通知未发送"),
    );
  } else {
    await vi.waitFor(() => expect(markProactiveNativeSeen).toHaveBeenCalled());
  }
  await flushPromises();
  return router;
}

async function startServiceAt(path = "/proactive") {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ["/proactive", "/chats/:id"].map((path) => ({
      path,
      component: { template: "<div />" },
    })),
  });
  await router.push(path);
  await router.isReady();
  stopService = startProactiveService(router);
  return router;
}

describe("主动来信系统通知投递", () => {
  it("前台其他页面接收来信仅保留未读，切后台不重放旧通知", async () => {
    await receiveWithSystemNotifications({ hidden: false, reading: false });
    expect(showTaskCompletionNotification).not.toHaveBeenCalled();
    expect((await db.conversations.get("local-chat"))?.unread).toBe(true);
    expect(await db.settings.get(`proactive:notice:${inbox.id}`)).toBeDefined();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(showTaskCompletionNotification).not.toHaveBeenCalled();
  });
  it("先保存收件箱，规则刷新和活动上报不会延迟消息入库", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    let resolvePolicies!: (value: { data: ProactivePolicy[] }) => void;
    let resolveActivity!: (value: { data: object }) => void;
    const policies = new Promise<{ data: ProactivePolicy[] }>((resolve) => {
      resolvePolicies = resolve;
    });
    const activity = new Promise<{ data: object }>((resolve) => {
      resolveActivity = resolve;
    });
    session.request.mockImplementation((path: string) => {
      if (path === "/me/proactive/inbox")
        return Promise.resolve({ data: [inbox] });
      if (path === "/me/proactive") return policies;
      return activity;
    });
    await startServiceAt();
    await vi.waitFor(async () => expect(await db.messages.count()).toBe(1));
    expect(showTaskCompletionNotification).not.toHaveBeenCalled();
    expect((await db.conversations.get("local-chat"))?.unread).toBe(true);
    resolvePolicies({ data: [policy] });
    await vi.waitFor(() =>
      expect(showTaskCompletionNotification).toHaveBeenCalledOnce(),
    );
    resolveActivity({ data: {} });
    await flushPromises();
  });

  it.each([false, true])(
    "按更短间隔拉取收件箱，60秒内复用规则（后台=%s）",
    async (hidden) => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await receiveWithSystemNotifications({ hidden });
      const requests = (path: string) =>
        session.request.mock.calls.filter(([requested]) => requested === path)
          .length;
      expect(requests("/me/proactive/inbox")).toBe(1);
      expect(requests("/me/proactive")).toBe(1);
      await vi.advanceTimersByTimeAsync(hidden ? 15000 : 5000);
      await vi.waitFor(() => expect(requests("/me/proactive/inbox")).toBe(2));
      await flushPromises();
      expect(requests("/me/proactive")).toBe(1);
      expect(showTaskCompletionNotification).toHaveBeenCalledTimes(
        hidden ? 1 : 0,
      );
    },
  );

  it("规则刷新失败仍保存来信，恢复后重试未确认的系统通知", async () => {
    vi.spyOn(Date, "now").mockReturnValue(now);
    let policiesAvailable = false;
    session.request.mockImplementation(async (path: string) => {
      if (path === "/me/proactive/inbox") return { data: [inbox] };
      if (path === "/me/proactive") {
        if (!policiesAvailable) throw new Error("规则服务暂时不可用");
        return { data: [policy] };
      }
      return { data: {} };
    });
    await startServiceAt();
    await vi.waitFor(() =>
      expect(proactiveState.error).toBe("规则服务暂时不可用"),
    );
    expect(await db.messages.count()).toBe(1);
    expect(showTaskCompletionNotification).not.toHaveBeenCalled();
    expect(
      await db.settings.get(`proactive:notice:${inbox.id}`),
    ).toBeUndefined();
    policiesAvailable = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() =>
      expect(markProactiveNativeSeen).toHaveBeenCalledOnce(),
    );
    expect(showTaskCompletionNotification).toHaveBeenCalledOnce();
    expect(await db.messages.count()).toBe(1);
    expect(proactiveState.error).toBe("");
  });

  it("规则缓存期间本机关闭提醒立即生效", async () => {
    await receiveWithSystemNotifications();
    proactiveState.policies = [{ ...policy, notificationsEnabled: false }];
    session.request.mockImplementation(async (path: string) => {
      if (path === "/me/proactive/inbox")
        return { data: [{ ...inbox, id: "new-message" }] };
      return { data: {} };
    });
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() =>
      expect(markProactiveNativeSeen).toHaveBeenCalledTimes(2),
    );
    expect(await db.messages.count()).toBe(2);
    expect(showTaskCompletionNotification).toHaveBeenCalledOnce();
    expect(
      session.request.mock.calls.filter(([path]) => path === "/me/proactive"),
    ).toHaveLength(1);
  });

  it("等待系统权限检查时关闭提醒，投递前重新核对且不报通知失败", async () => {
    let release!: () => void;
    const permissionCheck = new Promise<void>((resolve) => {
      release = resolve;
    });
    let allowedAfterPermission = true;
    vi.mocked(showTaskCompletionNotification).mockImplementationOnce(
      async (_taskName, _runId, _conversationId, _preview, canShow) => {
        await permissionCheck;
        allowedAfterPermission = canShow?.() ?? true;
        return allowedAfterPermission;
      },
    );
    const receiving = receiveWithSystemNotifications();
    await vi.waitFor(() =>
      expect(showTaskCompletionNotification).toHaveBeenCalledOnce(),
    );
    proactiveState.policies = [{ ...policy, notificationsEnabled: false }];
    release();
    await receiving;
    expect(allowedAfterPermission).toBe(false);
    expect(proactiveState.nativeError).toBe("");
    expect((await db.settings.get(`proactive:notice:${inbox.id}`))?.value).toBe(
      true,
    );
  });

  it.each([false, true])(
    "仅后台使用系统通知（后台=%s），前台继续保存来信和未读",
    async (hidden) => {
      await receiveWithSystemNotifications({ hidden });
      if (hidden)
        expect(showTaskCompletionNotification).toHaveBeenCalledExactlyOnceWith(
          "主动来信",
          "proactive:proactive-test:cloud-chat",
          "local-chat",
          {
            senderName: "伙伴",
            avatar: "伴",
            content: inbox.content,
          },
          expect.any(Function),
        );
      else expect(showTaskCompletionNotification).not.toHaveBeenCalled();
      expect(await db.messages.count()).toBe(1);
      expect((await db.conversations.get("local-chat"))?.unread).toBe(true);
    },
  );

  it("正在查看同一聊天时静默更新并同步已读", async () => {
    await receiveWithSystemNotifications({
      path: "/chats/local-chat",
      hidden: false,
    });
    expect(showTaskCompletionNotification).not.toHaveBeenCalled();
    expect(session.request).toHaveBeenCalledWith(
      "/me/proactive/inbox/cloud-message/read",
      { method: "POST" },
    );
    expect((await db.conversations.get("local-chat"))?.unread).toBeFalsy();
    expect(await db.messages.count()).toBe(1);
  });

  it("同一路由阅读旧消息或打开搜索和预览时保留未读，前台仍静默", async () => {
    await receiveWithSystemNotifications({
      path: "/chats/local-chat",
      reading: false,
      hidden: false,
    });
    expect(showTaskCompletionNotification).not.toHaveBeenCalled();
    expect((await db.conversations.get("local-chat"))?.unread).toBe(true);
    expect(session.request).not.toHaveBeenCalledWith(
      "/me/proactive/inbox/cloud-message/read",
      expect.anything(),
    );
    await vi.waitFor(() =>
      expect(session.request).toHaveBeenCalledWith(
        "/me/proactive/local-chat/activity",
        expect.objectContaining({
          body: expect.stringContaining(`"busyUntil":${now + 120000}`),
        }),
      ),
    );
  });

  it("云端聊天入口仍跳转到本机会话，未实际阅读时保持未读并提醒", async () => {
    const router = await receiveWithSystemNotifications({
      path: "/chats/cloud-chat",
      reading: false,
    });
    expect(router.currentRoute.value.path).toBe("/chats/local-chat");
    expect((await db.conversations.get("local-chat"))?.unread).toBe(true);
    expect(showTaskCompletionNotification).toHaveBeenCalledExactlyOnceWith(
      "主动来信",
      "proactive:proactive-test:cloud-chat",
      "local-chat",
      expect.objectContaining({ content: inbox.content }),
      expect.any(Function),
    );
    expect(session.request).not.toHaveBeenCalledWith(
      "/me/proactive/inbox/cloud-message/read",
      expect.anything(),
    );
  });

  it("同一聊天在后台收到消息时仍投递系统通知", async () => {
    await receiveWithSystemNotifications({
      hidden: true,
      path: "/chats/local-chat",
    });
    expect(showTaskCompletionNotification).toHaveBeenCalledOnce();
    expect(session.request).not.toHaveBeenCalledWith(
      "/me/proactive/inbox/cloud-message/read",
      expect.anything(),
    );
  });

  it("重复拉取同一收件箱不会再次投递通知或重复入库", async () => {
    await receiveWithSystemNotifications();
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() =>
      expect(readProactiveNativeSeen).toHaveBeenCalledTimes(2),
    );
    await flushPromises();
    expect((await db.settings.get(`proactive:notice:${inbox.id}`))?.value).toBe(
      true,
    );
    expect(proactiveState.nativeError).toBe("");
    expect(showTaskCompletionNotification).toHaveBeenCalledOnce();
    expect(await db.messages.count()).toBe(1);
  });

  it.each([
    { name: "已读消息", message: { readAt: now } },
    { name: "消息关闭提醒", message: { notificationsEnabled: false } },
    { name: "规则关闭提醒", rule: { notificationsEnabled: false } },
    { name: "规则已暂停", rule: { enabled: false } },
    { name: "免打扰", rule: { quietStart: "00:00", quietEnd: "23:59" } },
    { name: "过期补收", message: { createdAt: now - 86400001 } },
    { name: "原生已提醒", nativeSeen: ["cloud-message"] },
  ])("$name 不触发系统通知，消息仍正常保存", async (options) => {
    await receiveWithSystemNotifications(options);
    expect(showTaskCompletionNotification).not.toHaveBeenCalled();
    expect(await db.messages.count()).toBe(1);
  });

  it("同一聊天合并为最新一条系统通知，成功后确认全部消息", async () => {
    const older = { ...inbox, id: "older-message", createdAt: now - 1 };
    await receiveWithSystemNotifications({ messages: [older, inbox] });
    expect(showTaskCompletionNotification).toHaveBeenCalledOnce();
    expect(showTaskCompletionNotification).toHaveBeenCalledWith(
      "主动来信",
      "proactive:proactive-test:cloud-chat",
      "local-chat",
      expect.objectContaining({ content: inbox.content }),
      expect.any(Function),
    );
    expect(markProactiveNativeSeen).toHaveBeenCalledWith(
      "proactive-test",
      [older.id, inbox.id],
      [12345],
    );
    expect(await db.messages.count()).toBe(2);
  });

  it("系统拒绝投递保留待提醒状态，下轮成功后确认且不重复发送", async () => {
    await receiveWithSystemNotifications({ notificationShown: false });
    expect(showTaskCompletionNotification).toHaveBeenCalledOnce();
    expect(await db.messages.count()).toBe(1);
    expect(
      await db.settings.get(`proactive:notice:${inbox.id}`),
    ).toBeUndefined();
    expect(markProactiveNativeSeen).not.toHaveBeenCalled();
    expect(proactiveState.error).toBe("");
    vi.mocked(showTaskCompletionNotification).mockResolvedValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() =>
      expect(markProactiveNativeSeen).toHaveBeenCalledOnce(),
    );
    expect(showTaskCompletionNotification).toHaveBeenCalledTimes(2);
    expect((await db.settings.get(`proactive:notice:${inbox.id}`))?.value).toBe(
      true,
    );
    expect(proactiveState.nativeError).toBe("");
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.waitFor(() =>
      expect(readProactiveNativeSeen).toHaveBeenCalledTimes(3),
    );
    await flushPromises();
    expect(await db.messages.count()).toBe(1);
    expect(showTaskCompletionNotification).toHaveBeenCalledTimes(2);
  });
});
