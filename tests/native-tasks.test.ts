import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { webcrypto } from "node:crypto";
import {
  activateAccountDatabase,
  activeAccountId,
  db,
  deactivateAccountDatabase,
  type StellaDatabase,
} from "../src/data/db";
import { repository } from "../src/data/repositories";
import type {
  AiConnection,
  Conversation,
  Message,
  Persona,
  Schedule,
  ScheduleRun,
} from "../src/data/models";
import { DATA_REPLACEMENT_KEY } from "../src/core/security/runtime";
import {
  clearNativeTasks,
  drainNativeTaskResults,
  ensureNativeTaskPermission,
  getNativeTaskStatus,
  syncNativeTasks,
} from "../src/core/platform/native-tasks";

const native = vi.hoisted(() => ({
  android: true,
  status: {
    supported: true,
    exactAlarmAllowed: true,
    notificationAllowed: true,
  },
  getStatus: vi.fn(),
  setAccount: vi.fn(),
  clearAccount: vi.fn(),
  sync: vi.fn(),
  drainResults: vi.fn(),
  ackResults: vi.fn(),
  openAlarmSettings: vi.fn(),
  confirm: vi.fn(),
  permission: "granted",
  requestedPermission: "granted",
  getPermission: vi.fn(),
  requestPermission: vi.fn(),
  openNotificationSettings: vi.fn(),
}));
const session = vi.hoisted(() => ({
  status: "checking" as "checking" | "authenticated",
  user: null as { id: string } | null,
  accessToken: null as string | null,
}));
vi.mock("../src/core/auth/session", async (original) => ({
  ...(await original<typeof import("../src/core/auth/session")>()),
  authState: session,
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => native.android,
    getPlatform: () => (native.android ? "android" : "web"),
  },
  registerPlugin: (name: string) => (name === "NativeTasks" ? native : {}),
}));
vi.mock("element-plus", () => ({ ElMessageBox: { confirm: native.confirm } }));
vi.mock("../src/core/platform/notifications", () => ({
  getSystemNotificationPermission: native.getPermission,
  openTaskNotificationSettings: native.openNotificationSettings,
  requestSystemNotificationPermission: native.requestPermission,
}));

const connection: AiConnection = {
  id: "connection",
  providerType: "openai",
  displayName: "测试连接",
  baseUrl: "https://example.test/v1",
  apiKeyRef: "native-key-reference",
  defaultModel: "test",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: 1,
  updatedAt: 1,
};
const persona: Persona = {
  id: "persona",
  name: "伙伴",
  avatar: "星",
  description: "",
  systemPrompt: "陪我聊天",
  memory: "长期记忆",
  connectionId: "connection",
  model: "test",
  temperature: 0.7,
  maxOutputTokens: 1024,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
const conversation: Conversation = {
  id: "conversation",
  kind: "private",
  title: "我的会话",
  personaId: "persona",
  createdAt: 1,
  lastMessageAt: 1,
  pinnedAt: 10,
};
const task = (changes: Partial<Schedule> = {}): Schedule => ({
  id: "task",
  name: "定时来信",
  enabled: true,
  scheduleType: "daily",
  localTime: "08:00",
  weekdays: [],
  nextRunAt: 100,
  timezone: "Asia/Shanghai",
  targetType: "persona",
  targetId: "persona",
  prompt: "主动找我说话",
  notificationEnabled: true,
  missedPolicy: "latest",
  createdAt: 1,
  updatedAt: 10,
  ...changes,
});
const message = (changes: Partial<Message> = {}): Message => ({
  id: "prompt",
  conversationId: "conversation",
  senderType: "user",
  content: "主动找我说话",
  status: "sent",
  createdAt: 100,
  ...changes,
});
function result(changes: Record<string, unknown> = {}) {
  return {
    id: "outbox",
    scheduleId: "task",
    scheduleUpdatedAt: 10,
    scheduledFor: 100,
    nextRunAt: 200,
    enabled: true,
    conversation,
    messages: [
      message(),
      message({
        id: "reply",
        senderType: "assistant",
        senderPersonaId: "persona",
        promptMessageId: "prompt",
        content: "你好，今天过得怎么样？",
        createdAt: 101,
      }),
    ],
    run: {
      id: "run",
      scheduleId: "task",
      scheduledFor: 100,
      startedAt: 100,
      finishedAt: 110,
      status: "success",
      conversationId: "conversation",
      leaseExpiresAt: 0,
    },
    ...changes,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}
async function seed() {
  await db.ai_connections.put(connection);
  await db.personas.put(persona);
  await db.conversations.put(conversation);
  await db.schedules.put(task());
}
const accountDatabases = new Set<StellaDatabase>();
async function account(id: string, token = `${id}-token`) {
  Object.assign(session, {
    status: "authenticated",
    user: { id },
    accessToken: token,
  });
  await activateAccountDatabase(id);
  accountDatabases.add(db.settings.db as StellaDatabase);
}
beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  native.android = true;
  native.status = {
    supported: true,
    exactAlarmAllowed: true,
    notificationAllowed: true,
  };
  native.permission = "granted";
  native.requestedPermission = "granted";
  native.getStatus.mockImplementation(async () => ({ ...native.status }));
  native.setAccount.mockImplementation(
    async ({ accountId }: { accountId: string }) => ({
      accountId,
      changed: false,
    }),
  );
  native.clearAccount.mockResolvedValue({ cleared: true });
  native.sync.mockResolvedValue({});
  native.drainResults.mockResolvedValue({ results: [] });
  native.ackResults.mockResolvedValue({});
  native.openAlarmSettings.mockResolvedValue({ opened: true });
  native.openNotificationSettings.mockResolvedValue(true);
  native.confirm.mockResolvedValue("confirm");
  native.getPermission.mockImplementation(async () => native.permission);
  native.requestPermission.mockImplementation(async () => {
    native.permission = native.requestedPermission;
    return native.permission;
  });
  deactivateAccountDatabase();
  Object.assign(session, { status: "checking", user: null, accessToken: null });
  localStorage.clear();
  await db.delete();
  await db.open();
  await account("native-default-account");
  await seed();
  await clearNativeTasks();
  native.sync.mockClear();
  native.drainResults.mockClear();
  native.clearAccount.mockClear();
  native.setAccount.mockClear();
});
afterEach(async () => {
  for (const database of accountDatabases) await database.delete();
  accountDatabases.clear();
  deactivateAccountDatabase();
  Object.assign(session, { status: "checking", user: null, accessToken: null });
});
afterAll(async () => {
  await db.delete();
  vi.unstubAllGlobals();
});

describe("原生任务快照", () => {
  it("浏览器不触发桥接或申请系统权限", async () => {
    native.android = false;
    expect(await syncNativeTasks()).toBe(false);
    expect(await drainNativeTaskResults()).toBe(0);
    expect(await ensureNativeTaskPermission(() => true)).toBe(true);
    expect(await getNativeTaskStatus()).toEqual({
      supported: false,
      exactAlarmAllowed: false,
      notificationAllowed: false,
    });
    expect(native.sync).not.toHaveBeenCalled();
    expect(native.getPermission).not.toHaveBeenCalled();
  });
  it("同步启用任务、只传凭据引用、上下文最多 200 条", async () => {
    await db.ai_connections.put({
      ...connection,
      apiKey: "must-not-cross-bridge",
    } as AiConnection);
    await db.schedules.put(task({ id: "disabled", enabled: false }));
    await db.messages.bulkPut(
      Array.from({ length: 205 }, (_, index) =>
        message({ id: `old-${index}`, createdAt: index + 1 }),
      ),
    );
    expect(await syncNativeTasks()).toBe(true);
    const options = native.sync.mock.calls[0]![0];
    expect(options.revision).toBeTypeOf("number");
    expect(options.tasks).toHaveLength(1);
    const snapshot = options.tasks[0];
    expect(snapshot.schedule.id).toBe("task");
    expect(snapshot.conversation.id).toBe("conversation");
    expect(snapshot.messages).toHaveLength(200);
    expect(snapshot.messages[0].createdAt).toBe(6);
    expect(snapshot.messages.at(-1).createdAt).toBe(205);
    expect(snapshot.personas[0].memory).toBe("长期记忆");
    expect(snapshot.connections[0].apiKeyRef).toBe(
      "native-default-account:native-key-reference",
    );
    expect(JSON.stringify(options)).not.toContain("must-not-cross-bridge");
    expect(snapshot.connections[0]).not.toHaveProperty("apiKey");
  });
  it("没有聊天时先创建持久目标会话，多次同步仍复用同一 id", async () => {
    await db.conversations.clear();
    await syncNativeTasks();
    const first = native.sync.mock.calls[0]![0].tasks[0].conversation.id;
    expect(await db.conversations.get(first)).toBeTruthy();
    await syncNativeTasks();
    expect(native.sync).toHaveBeenCalledOnce();
    expect(await db.conversations.count()).toBe(1);
  });
  it("清库前先停原生任务并清理outbox，随后可同步新数据库", async () => {
    await syncNativeTasks();
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    await clearNativeTasks();
    expect(native.clearAccount).toHaveBeenCalledWith({
      accountId: "native-default-account",
    });
    expect(native.ackResults).not.toHaveBeenCalled();
    expect(await db.messages.count()).toBe(0);
    native.drainResults.mockResolvedValue({ results: [] });
    await syncNativeTasks();
    expect(native.sync.mock.calls.at(-1)![0].tasks).toHaveLength(1);
  });
  it("关闭历史不导出已有消息上下文", async () => {
    await repository.setSettings({ historyEnabled: false });
    await db.messages.put(message());
    await syncNativeTasks();
    expect(native.sync.mock.calls[0]![0].tasks[0].messages).toEqual([]);
    expect(native.sync.mock.calls[0]![0].tasks[0].settings).toEqual({
      historyEnabled: false,
    });
  });
  it("群任务包含排序成员及其独立角色连接", async () => {
    await db.personas.put({
      ...persona,
      id: "second",
      connectionId: "second-connection",
    });
    await db.ai_connections.put({
      ...connection,
      id: "second-connection",
      apiKeyRef: "second-reference",
    });
    await db.spaces.put({
      id: "space",
      name: "群",
      description: "",
      icon: "群",
      color: "#888888",
      groupPrompt: "讨论",
      turnPolicy: "round_robin",
      maxRounds: 1,
      maxCalls: 2,
      maxOutputTokens: 2048,
      createdAt: 1,
      updatedAt: 1,
    });
    await db.space_members.bulkPut([
      {
        spaceId: "space",
        personaId: "persona",
        sortOrder: 1,
        isModerator: false,
      },
      {
        spaceId: "space",
        personaId: "second",
        sortOrder: 0,
        isModerator: true,
      },
    ]);
    await db.schedules.put(task({ targetType: "space", targetId: "space" }));
    await syncNativeTasks();
    const snapshot = native.sync.mock.calls[0]![0].tasks[0];
    expect(
      snapshot.members.map((member: { personaId: string }) => member.personaId),
    ).toEqual(["second", "persona"]);
    expect(snapshot.personas.map((item: Persona) => item.id)).toEqual([
      "second",
      "persona",
    ]);
    expect(snapshot.connections).toHaveLength(2);
    expect(snapshot.conversation.spaceId).toBe("space");
  });
  it("桥接失败向调用者传播，不虚报同步成功", async () => {
    native.sync.mockRejectedValue(new Error("alarm failed"));
    await expect(syncNativeTasks()).rejects.toThrow("alarm failed");
  });
  it("配置失效时先清除原生旧快照，修复后相同配置也会重新注册", async () => {
    await syncNativeTasks();
    await db.ai_connections.update("connection", { enabled: false });
    await expect(syncNativeTasks()).rejects.toThrow("AI 连接未配置或已停用");
    expect(native.sync.mock.calls.at(-1)![0].tasks).toEqual([]);
    await db.ai_connections.update("connection", { enabled: true });
    await syncNativeTasks();
    expect(native.sync.mock.calls.at(-1)![0].tasks).toHaveLength(1);
  });
  it("通知权限撤销先停止旧任务，重新授权后相同快照仍重新注册", async () => {
    await syncNativeTasks();
    native.status.notificationAllowed = false;
    await expect(syncNativeTasks()).rejects.toThrow("系统定时任务权限已关闭");
    expect(native.sync.mock.calls.at(-1)![0].tasks).toEqual([]);
    native.status.notificationAllowed = true;
    await syncNativeTasks();
    expect(native.sync.mock.calls.at(-1)![0].tasks).toHaveLength(1);
  });
  it("无内容变化仍读取原生状态以幂等恢复系统注册", async () => {
    await syncNativeTasks();
    await syncNativeTasks();
    expect(native.sync).toHaveBeenCalledOnce();
    expect(native.getStatus).toHaveBeenCalledTimes(2);
  });
  it("全量替换租约有效时不读取或重启原生任务", async () => {
    await db.settings.put({
      key: DATA_REPLACEMENT_KEY,
      value: Date.now() + 60000,
    });
    expect(await syncNativeTasks()).toBe(false);
    expect(native.sync).not.toHaveBeenCalled();
    expect(native.getStatus).not.toHaveBeenCalled();
  });
  it("数量超限明确报错并清除旧原生任务，不截断遗漏", async () => {
    await db.schedules.bulkPut(
      Array.from({ length: 501 }, (_, index) => task({ id: `task-${index}` })),
    );
    await expect(syncNativeTasks()).rejects.toThrow("500 个启用任务");
    expect(native.sync.mock.calls.at(-1)![0].tasks).toEqual([]);
  });
  it("同步途中新增变化会再传最新快照", async () => {
    const waiting = deferred<object>();
    native.sync.mockReturnValueOnce(waiting.promise).mockResolvedValue({});
    const first = syncNativeTasks();
    await vi.waitFor(() => expect(native.sync).toHaveBeenCalledOnce());
    await db.schedules.put(task({ prompt: "更新后的提示词", updatedAt: 11 }));
    const second = syncNativeTasks();
    waiting.resolve({});
    await Promise.all([first, second]);
    expect(native.sync).toHaveBeenCalledTimes(2);
    expect(native.sync.mock.calls[1]![0].tasks[0].schedule.prompt).toBe(
      "更新后的提示词",
    );
  });
});

describe("原生任务账号归属", () => {
  it("未认证时不握手、同步或读取outbox，状态查询只读", async () => {
    Object.assign(session, {
      status: "checking",
      user: null,
      accessToken: null,
    });
    expect(await drainNativeTaskResults()).toBe(0);
    expect(await syncNativeTasks()).toBe(false);
    await getNativeTaskStatus();
    expect(native.setAccount).not.toHaveBeenCalled();
    expect(native.drainResults).not.toHaveBeenCalled();
    expect(native.sync).not.toHaveBeenCalled();
    expect(native.getStatus).toHaveBeenCalledWith({});
  });

  it("首次可恢复闹钟的状态查询先绑定当前账号，失败则不查询或读取结果", async () => {
    native.setAccount.mockRejectedValueOnce(new Error("owner unavailable"));
    await expect(getNativeTaskStatus()).rejects.toThrow("owner unavailable");
    expect(native.getStatus).not.toHaveBeenCalled();
    expect(native.drainResults).not.toHaveBeenCalled();
    await getNativeTaskStatus();
    expect(native.setAccount).toHaveBeenCalledWith({
      accountId: "native-default-account",
    });
    expect(native.getStatus).toHaveBeenCalledWith({
      accountId: "native-default-account",
    });
    expect(native.setAccount.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      native.getStatus.mock.invocationCallOrder[0]!,
    );
  });

  it("同账号冷启动保留并导入自己的正常离线结果", async () => {
    let queued = [result()];
    native.setAccount.mockImplementation(
      async ({ accountId }: { accountId: string }) => ({
        accountId,
        changed: false,
      }),
    );
    native.drainResults.mockImplementation(
      async ({ accountId }: { accountId: string }) => {
        expect(accountId).toBe("native-default-account");
        return { results: [...queued] };
      },
    );
    native.ackResults.mockImplementation(async () => {
      queued = [];
    });
    expect(await drainNativeTaskResults()).toBe(1);
    expect(await db.messages.count()).toBe(2);
    expect(native.clearAccount).not.toHaveBeenCalled();
    expect(native.setAccount.mock.invocationCallOrder[0]!).toBeLessThan(
      native.drainResults.mock.invocationCallOrder[0]!,
    );
  });

  it("冷启动B即使任务ID版本完全相同也先清A结果，随后只读取B队列", async () => {
    let owner = "previous-account-a";
    let queued = [result()];
    native.setAccount.mockImplementation(
      async ({ accountId }: { accountId: string }) => {
        const changed = owner !== accountId;
        if (changed) queued = [];
        owner = accountId;
        return { accountId, changed };
      },
    );
    native.drainResults.mockImplementation(
      async ({ accountId }: { accountId: string }) => {
        expect(accountId).toBe(owner);
        return { results: [...queued] };
      },
    );
    expect(await drainNativeTaskResults()).toBe(0);
    expect(owner).toBe("native-default-account");
    expect(await db.messages.count()).toBe(0);
    expect(await db.schedule_runs.count()).toBe(0);
    expect(native.ackResults).not.toHaveBeenCalled();
  });

  it("握手等待期间切号后不以旧账号恢复闹钟或读取结果", async () => {
    const waiting = deferred<{ accountId: string; changed: boolean }>();
    native.setAccount.mockReturnValueOnce(waiting.promise);
    const pending = getNativeTaskStatus();
    const rejected = expect(pending).rejects.toThrow("账号已切换");
    await vi.waitFor(() => expect(native.setAccount).toHaveBeenCalledOnce());
    await account("native-handshake-account-b");
    waiting.resolve({ accountId: "native-default-account", changed: false });
    await rejected;
    expect(native.getStatus).not.toHaveBeenCalled();
    expect(native.drainResults).not.toHaveBeenCalled();
  });

  it("旧账号清理携带原owner，不能擦掉已经绑定的新账号", async () => {
    let owner = "native-default-account";
    native.setAccount.mockImplementation(
      async ({ accountId }: { accountId: string }) => {
        const changed = owner !== accountId;
        owner = accountId;
        return { accountId, changed };
      },
    );
    native.clearAccount.mockImplementation(
      async ({ accountId }: { accountId?: string }) => {
        const cleared = owner === accountId;
        if (cleared) owner = "";
        return { cleared };
      },
    );
    const waiting = deferred<object>();
    native.sync.mockReturnValueOnce(waiting.promise);
    const syncing = syncNativeTasks();
    const rejected = expect(syncing).rejects.toThrow("账号已切换");
    await vi.waitFor(() => expect(native.sync).toHaveBeenCalledOnce());
    const clearing = clearNativeTasks();
    await account("native-clearing-account-b");
    await getNativeTaskStatus();
    waiting.resolve({});
    await rejected;
    await clearing;
    expect(native.clearAccount).toHaveBeenCalledWith({
      accountId: "native-default-account",
    });
    expect(owner).toBe("native-clearing-account-b");
  });
});

describe("原生持久结果导入", () => {
  it("旧账号桥接读取晚到时不导入新账号、不确认旧结果或触发提醒刷新，返回原账号可重放", async () => {
    await account("native-drain-account-a");
    await seed();
    const first = db.settings.db as StellaDatabase;
    const waiting = deferred<{ results: unknown[] }>();
    native.drainResults.mockReturnValueOnce(waiting.promise);
    const changed = vi.fn();
    window.addEventListener("stellatalk:changed", changed);
    try {
      const pending = drainNativeTaskResults();
      const rejection = expect(pending).rejects.toThrow("账号已切换");
      await vi.waitFor(() =>
        expect(native.drainResults).toHaveBeenCalledOnce(),
      );
      await account("native-drain-account-b");
      await seed();
      waiting.resolve({ results: [result()] });
      await rejection;
      expect(activeAccountId()).toBe("native-drain-account-b");
      expect(await db.messages.count()).toBe(0);
      expect(await db.schedule_runs.count()).toBe(0);
      expect(
        await db.settings.get("native-tasks:result:outbox"),
      ).toBeUndefined();
      expect((await db.schedules.get("task"))?.nextRunAt).toBe(100);
      expect((await db.conversations.get("conversation"))?.unread).not.toBe(
        true,
      );
      expect(await first.messages.count()).toBe(0);
      expect(await first.schedule_runs.count()).toBe(0);
      expect(native.ackResults).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
      await account("native-drain-account-a");
      native.drainResults.mockResolvedValueOnce({ results: [result()] });
      expect(await drainNativeTaskResults()).toBe(1);
      expect(await db.messages.count()).toBe(2);
      expect(native.ackResults).toHaveBeenCalledWith({
        accountId: "native-drain-account-a",
        ids: ["outbox"],
      });
    } finally {
      window.removeEventListener("stellatalk:changed", changed);
    }
  });

  it("同账号令牌变化后旧读取也保留结果且不导入", async () => {
    await account("native-drain-token-account", "old-token");
    await seed();
    const waiting = deferred<{ results: unknown[] }>();
    native.drainResults.mockReturnValueOnce(waiting.promise);
    const pending = drainNativeTaskResults();
    const rejection = expect(pending).rejects.toThrow("账号已切换");
    await vi.waitFor(() => expect(native.drainResults).toHaveBeenCalledOnce());
    session.accessToken = "new-token";
    waiting.resolve({ results: [result()] });
    await rejection;
    expect(native.ackResults).not.toHaveBeenCalled();
    expect(await db.messages.count()).toBe(0);
    expect(await db.schedule_runs.count()).toBe(0);
  });

  it("原账号已提交结果的ACK晚到时不向新账号发送旧刷新事件", async () => {
    await account("native-ack-account-a");
    await seed();
    const first = db.settings.db as StellaDatabase;
    const waiting = deferred<object>();
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    native.ackResults.mockReturnValueOnce(waiting.promise);
    const changed = vi.fn();
    window.addEventListener("stellatalk:changed", changed);
    try {
      const pending = drainNativeTaskResults();
      const rejection = expect(pending).rejects.toThrow("账号已切换");
      await vi.waitFor(() => expect(native.ackResults).toHaveBeenCalledOnce());
      expect(await first.messages.count()).toBe(2);
      await account("native-ack-account-b");
      await seed();
      waiting.resolve({});
      await rejection;
      expect(await db.messages.count()).toBe(0);
      expect(await db.schedule_runs.count()).toBe(0);
      expect((await db.conversations.get("conversation"))?.unread).not.toBe(
        true,
      );
      expect(changed).not.toHaveBeenCalled();
      // The ACK began only after the old account's durable transaction committed.
      expect(await first.schedule_runs.count()).toBe(1);
      expect(
        await first.settings.get("native-tasks:result:outbox"),
      ).toMatchObject({ value: true });
    } finally {
      window.removeEventListener("stellatalk:changed", changed);
    }
  });

  it("导入事务写入途中会话失效会回滚消息、未读标记与运行，并保留原生结果", async () => {
    await account("native-drain-transaction-account");
    await seed();
    const messages = db.messages;
    const bulkAdd = messages.bulkAdd.bind(messages);
    vi.spyOn(messages, "bulkAdd").mockImplementationOnce((...args) =>
      bulkAdd(...args).then((value) => {
        session.accessToken = "changed-during-transaction";
        return value;
      }),
    );
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    const changed = vi.fn();
    window.addEventListener("stellatalk:changed", changed);
    try {
      await expect(drainNativeTaskResults()).rejects.toThrow("账号已切换");
      expect(await db.messages.count()).toBe(0);
      expect(await db.schedule_runs.count()).toBe(0);
      expect((await db.conversations.get("conversation"))?.unread).not.toBe(
        true,
      );
      expect((await db.schedules.get("task"))?.nextRunAt).toBe(100);
      expect(
        await db.settings.get("native-tasks:result:outbox"),
      ).toBeUndefined();
      expect(native.ackResults).not.toHaveBeenCalled();
      expect(changed).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("stellatalk:changed", changed);
    }
  });

  it.each([false, true])(
    "任务提示只用于上下文和回复关联，导入时隐藏且不影响用户消息（带标记：%s）",
    async (marked) => {
      const output = result();
      if (marked) output.messages[0]!.hidden = true;
      await db.messages.put(
        message({ id: "manual", content: "用户主动发送", createdAt: 90 }),
      );
      native.drainResults.mockResolvedValueOnce({ results: [output] });

      expect(await drainNativeTaskResults()).toBe(1);
      expect(await db.messages.get("prompt")).toMatchObject({
        senderType: "user",
        content: "主动找我说话",
        hidden: true,
      });
      expect(await db.messages.get("reply")).toMatchObject({
        senderType: "assistant",
        promptMessageId: "prompt",
        content: "你好，今天过得怎么样？",
      });
      expect((await db.messages.get("reply"))?.hidden).not.toBe(true);
      expect((await db.messages.get("manual"))?.hidden).not.toBe(true);
      await syncNativeTasks();
      expect(
        native.sync.mock.calls.at(-1)![0].tasks[0].messages,
      ).toContainEqual(expect.objectContaining({ id: "prompt", hidden: true }));
    },
  );

  it.each([false, true])(
    "已删除运行的原生结果不因重放或换运行 ID 复活（换 ID：%s）",
    async (replaceId) => {
      const original = result();
      await db.schedule_runs.put(original.run as ScheduleRun);
      expect(await repository.deleteRun(original.run.id)).toBe(true);
      native.drainResults.mockResolvedValueOnce({
        results: [
          result({
            id: "replayed-outbox",
            run: replaceId
              ? { ...original.run, id: "replacement-run" }
              : original.run,
          }),
        ],
      });
      expect(await drainNativeTaskResults()).toBe(0);
      expect(await db.schedule_runs.count()).toBe(0);
      expect(await db.messages.count()).toBe(0);
      expect(native.ackResults).toHaveBeenCalledWith({
        accountId: "native-default-account",
        ids: ["replayed-outbox"],
      });
    },
  );

  it("重试来源被用户删除后仍能导入后续结果，并去掉失效引用", async () => {
    const original = result();
    await db.schedule_runs.put({
      ...original.run,
      status: "failed",
    } as ScheduleRun);
    await repository.deleteRun(original.run.id);
    native.drainResults.mockResolvedValueOnce({
      results: [
        result({
          id: "retry-outbox",
          scheduledFor: 200,
          nextRunAt: 300,
          run: {
            ...original.run,
            id: "retry-run",
            scheduledFor: 200,
            startedAt: 200,
            finishedAt: 210,
            retryOf: original.run.id,
          },
        }),
      ],
    });
    expect(await drainNativeTaskResults()).toBe(1);
    expect(await db.schedule_runs.get("retry-run")).not.toHaveProperty(
      "retryOf",
    );
    expect((await db.schedules.get("task"))?.nextRunAt).toBe(300);
  });

  it("从未存在的重试来源仍拒绝导入且不提前确认队列", async () => {
    const original = result();
    native.drainResults.mockResolvedValueOnce({
      results: [result({ run: { ...original.run, retryOf: "unknown-run" } })],
    });
    await expect(drainNativeTaskResults()).rejects.toThrow(
      "系统任务重试来源无效",
    );
    expect(native.ackResults).not.toHaveBeenCalled();
    expect(await db.schedule_runs.count()).toBe(0);
  });

  it("先事务提交真实回复与运行再 ACK，保留当前会话属性", async () => {
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    native.ackResults.mockImplementation(async () => {
      expect(await db.messages.count()).toBe(2);
      expect(await db.schedule_runs.count()).toBe(1);
    });
    const changed = vi.fn();
    window.addEventListener("stellatalk:changed", changed);
    try {
      expect(await drainNativeTaskResults()).toBe(1);
    } finally {
      window.removeEventListener("stellatalk:changed", changed);
    }
    expect((await db.messages.get("reply"))?.content).toBe(
      "你好，今天过得怎么样？",
    );
    expect(await db.conversations.get("conversation")).toMatchObject({
      pinnedAt: 10,
      title: "我的会话",
      unread: true,
      unreadRevision: 1,
      lastMessageAt: 101,
    });
    expect(await db.schedules.get("task")).toMatchObject({
      nextRunAt: 200,
      enabled: true,
      updatedAt: 10,
    });
    expect(changed).toHaveBeenCalledOnce();
    expect(native.ackResults).toHaveBeenCalledWith({
      accountId: "native-default-account",
      ids: ["outbox"],
    });
  });
  it("晚到的原生通知即使时间戳较旧，也不能被旧读取清除", async () => {
    await db.conversations.update("conversation", { lastMessageAt: 1000 });
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    expect(await drainNativeTaskResults()).toBe(1);
    expect(await repository.markConversationRead("conversation", 1000, 0)).toBe(
      false,
    );
    expect(await db.conversations.get("conversation")).toMatchObject({
      unread: true,
      unreadRevision: 1,
    });
    expect(await repository.markConversationRead("conversation", 1000, 1)).toBe(
      true,
    );
  });
  it("ACK 失败后重放幂等，不重复插入消息和任务运行", async () => {
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    native.ackResults
      .mockRejectedValueOnce(new Error("bridge unavailable"))
      .mockResolvedValue({});
    await expect(drainNativeTaskResults()).rejects.toThrow(
      "bridge unavailable",
    );
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    expect(await drainNativeTaskResults()).toBe(0);
    expect(await db.messages.count()).toBe(2);
    expect(await db.schedule_runs.count()).toBe(1);
  });
  it("分批导入 1001 条积压结果，全部提交后确认且不重复", async () => {
    const original = result();
    let queued = Array.from({ length: 1001 }, (_, index) => {
      const stamp = 100 + index * 100;
      return result({
        id: `page-outbox-${index}`,
        scheduledFor: stamp,
        nextRunAt: stamp + 100,
        messages: [],
        run: {
          ...original.run,
          id: `page-run-${index}`,
          scheduledFor: stamp,
          startedAt: stamp,
          finishedAt: stamp + 10,
        },
      });
    });
    native.drainResults.mockImplementation(async () => ({
      results: queued.slice(0, 1000),
    }));
    native.ackResults.mockImplementation(async ({ ids }: { ids: string[] }) => {
      for (const id of ids) {
        const index = Number(id.slice("page-outbox-".length));
        expect(await db.schedule_runs.get(`page-run-${index}`)).toBeDefined();
      }
      const confirmed = new Set(ids);
      queued = queued.filter((item) => !confirmed.has(item.id));
    });
    expect(await drainNativeTaskResults()).toBe(1001);
    expect(queued).toHaveLength(0);
    expect(await db.schedule_runs.count()).toBe(1001);
    expect(native.drainResults).toHaveBeenCalledTimes(3);
    expect(native.ackResults).toHaveBeenCalledTimes(1001);
    expect((await db.schedules.get("task"))?.nextRunAt).toBe(100200);
  }, 15000);
  it("清理任务在原生原子删除整个outbox，不把旧账号积压结果读取回页面", async () => {
    let queued = Array.from({ length: 1001 }, (_, index) => ({
      id: `clear-page-${index}`,
    }));
    native.drainResults.mockImplementation(async () => ({
      results: queued.slice(0, 1000),
    }));
    native.clearAccount.mockImplementation(async () => {
      queued = [];
      return { cleared: true };
    });
    await clearNativeTasks();
    expect(queued).toHaveLength(0);
    expect(native.clearAccount).toHaveBeenCalledWith({
      accountId: "native-default-account",
    });
    expect(native.ackResults).not.toHaveBeenCalled();
    expect(native.drainResults).not.toHaveBeenCalled();
  });
  it("原生 ACK 未移除结果时拒绝重复页，避免无限循环", async () => {
    native.drainResults.mockResolvedValue({ results: [result()] });
    await expect(drainNativeTaskResults()).rejects.toThrow(
      "系统任务结果确认未生效",
    );
    expect(await db.schedule_runs.count()).toBe(1);
    expect(native.ackResults).toHaveBeenCalledOnce();
    expect(native.drainResults).toHaveBeenCalledTimes(2);
  });
  it.each(["deleted", "edited", "disabled"])(
    "%s 任务的迟到结果只清队列，不覆盖用户操作",
    async (state) => {
      if (state === "deleted") await db.schedules.delete("task");
      else
        await db.schedules.update(
          "task",
          state === "edited"
            ? { prompt: "用户更新", updatedAt: 11 }
            : { enabled: false },
        );
      native.drainResults.mockResolvedValueOnce({ results: [result()] });
      expect(await drainNativeTaskResults()).toBe(0);
      expect(await db.messages.count()).toBe(0);
      expect(await db.schedule_runs.count()).toBe(0);
      expect(native.ackResults).toHaveBeenCalledOnce();
    },
  );
  it("关闭历史时保留运行状态，但不持久化原生消息", async () => {
    await repository.setSettings({ historyEnabled: false });
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    expect(await drainNativeTaskResults()).toBe(1);
    expect(await db.messages.count()).toBe(0);
    expect(await db.schedule_runs.count()).toBe(1);
    expect((await db.conversations.get("conversation"))?.unread).not.toBe(true);
  });
  it("多次每日结果按同一配置版本顺序导入并推进游标", async () => {
    const second = result({
      id: "outbox-2",
      scheduledFor: 200,
      nextRunAt: 300,
      messages: [
        message({ id: "prompt-2", createdAt: 200 }),
        message({
          id: "reply-2",
          senderType: "assistant",
          senderPersonaId: "persona",
          promptMessageId: "prompt-2",
          createdAt: 201,
        }),
      ],
      run: {
        id: "run-2",
        scheduleId: "task",
        scheduledFor: 200,
        startedAt: 200,
        finishedAt: 210,
        status: "success",
        conversationId: "conversation",
        leaseExpiresAt: 0,
      },
    });
    native.drainResults.mockResolvedValueOnce({ results: [result(), second] });
    expect(await drainNativeTaskResults()).toBe(2);
    expect(await db.messages.count()).toBe(4);
    expect((await db.schedules.get("task"))?.nextRunAt).toBe(300);
    expect((await db.schedules.get("task"))?.updatedAt).toBe(10);
  });
  it("一次性任务导入完成后停用", async () => {
    await db.schedules.put(task({ scheduleType: "once" }));
    native.drainResults.mockResolvedValueOnce({
      results: [result({ enabled: false, nextRunAt: 100 })],
    });
    expect(await drainNativeTaskResults()).toBe(1);
    expect((await db.schedules.get("task"))?.enabled).toBe(false);
  });
  it("已有相同时点的运行不导入第二份消息", async () => {
    await db.schedule_runs.put(result().run as never);
    native.drainResults.mockResolvedValueOnce({
      results: [result({ id: "another-outbox" })],
    });
    expect(await drainNativeTaskResults()).toBe(0);
    expect(await db.messages.count()).toBe(0);
    expect(await db.schedule_runs.count()).toBe(1);
  });
  it("会话合并后将结果映射到当前规范会话", async () => {
    await db.conversations.clear();
    await db.conversations.put({ ...conversation, id: "canonical" });
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    expect(await drainNativeTaskResults()).toBe(1);
    expect((await db.messages.get("reply"))?.conversationId).toBe("canonical");
    expect((await db.schedule_runs.get("run"))?.conversationId).toBe(
      "canonical",
    );
    expect(await db.conversations.count()).toBe(1);
  });
  it.each([
    { unexpected: true },
    { scheduleId: "different-task" },
    { messages: [message({ status: "streaming" })] },
    { messages: [message({ conversationId: "different-conversation" })] },
    { conversation: { ...conversation, personaId: "different-persona" } },
    {
      messages: Array.from({ length: 103 }, (_, index) =>
        message({ id: `message-${index}` }),
      ),
    },
  ])("无效结构或引用不 ACK、不产生部分写入 %#", async (changes) => {
    native.drainResults.mockResolvedValueOnce({ results: [result(changes)] });
    await expect(drainNativeTaskResults()).rejects.toThrow();
    expect(native.ackResults).not.toHaveBeenCalled();
    expect(await db.messages.count()).toBe(0);
    expect(await db.schedule_runs.count()).toBe(0);
  });
  it("数据替换期间不导入或提前 ACK", async () => {
    await db.settings.put({
      key: DATA_REPLACEMENT_KEY,
      value: Date.now() + 60000,
    });
    native.drainResults.mockResolvedValueOnce({ results: [result()] });
    await expect(drainNativeTaskResults()).rejects.toThrow("正在替换本地数据");
    expect(native.ackResults).not.toHaveBeenCalled();
  });
});

describe("原生任务授权", () => {
  it("兼容未提供提醒方式和电池优化状态的旧安装包", async () => {
    expect(await getNativeTaskStatus()).toEqual(native.status);
    expect(await ensureNativeTaskPermission(() => true)).toBe(true);
  });

  it.each(["alarmClock", "exactAllowWhileIdle"] as const)(
    "接受 %s 提醒方式，未豁免电池优化不阻断授权或同步",
    async (scheduleMode) => {
      Object.assign(native.status, {
        scheduleMode,
        batteryOptimizationExempt: false,
      });
      expect(await getNativeTaskStatus()).toMatchObject({
        scheduleMode,
        batteryOptimizationExempt: false,
      });
      expect(await ensureNativeTaskPermission(() => true)).toBe(true);
      expect(await syncNativeTasks()).toBe(true);
      expect(native.confirm).not.toHaveBeenCalled();
      expect(native.sync.mock.calls.at(-1)![0].tasks).toHaveLength(1);
    },
  );

  it.each([
    { scheduleMode: "unknown" },
    { scheduleMode: null },
    { batteryOptimizationExempt: "true" },
    { batteryOptimizationExempt: null },
  ])(
    "拒绝无效可选系统状态 $scheduleMode $batteryOptimizationExempt",
    async (fields) => {
      native.getStatus.mockResolvedValue({ ...native.status, ...fields });
      await expect(getNativeTaskStatus()).rejects.toThrow(
        "无法确认系统定时任务权限",
      );
      expect(native.sync).not.toHaveBeenCalled();
    },
  );

  it("允许通知但频道无横幅时引导设置，本次不能创建或启用", async () => {
    Object.assign(native.status, { headsUpEnabled: false });
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "返回后重新保存或启用任务",
    );
    expect(native.confirm).toHaveBeenCalledOnce();
    expect(native.openNotificationSettings).toHaveBeenCalledOnce();
    expect(native.openAlarmSettings).not.toHaveBeenCalled();
    Object.assign(native.status, { headsUpEnabled: true });
    expect(await ensureNativeTaskPermission(() => true)).toBe(true);
  });

  it("拒绝开启横幅时不打开系统设置，也不允许启用", async () => {
    Object.assign(native.status, { headsUpEnabled: false });
    native.confirm.mockRejectedValue("cancel");
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "任务未创建或启用",
    );
    expect(native.openNotificationSettings).not.toHaveBeenCalled();
  });

  it("横幅确认期间离开页面，不打开迟到的系统设置", async () => {
    Object.assign(native.status, { headsUpEnabled: false });
    const confirmation = deferred<string>();
    native.confirm.mockReturnValue(confirmation.promise);
    let current = true;
    const activation = ensureNativeTaskPermission(() => current);
    await vi.waitFor(() => expect(native.confirm).toHaveBeenCalledOnce());
    current = false;
    confirmation.resolve("confirm");
    expect(await activation).toBe(false);
    expect(native.openNotificationSettings).not.toHaveBeenCalled();
  });

  it("每次保存 fresh check，已有权限直接通过而不弹窗", async () => {
    expect(await ensureNativeTaskPermission(() => true)).toBe(true);
    expect(native.getPermission).toHaveBeenCalledTimes(2);
    expect(native.getStatus).toHaveBeenCalledTimes(2);
    expect(native.confirm).not.toHaveBeenCalled();
    expect(native.requestPermission).not.toHaveBeenCalled();
  });
  it("拒绝通知授权不能启用任务", async () => {
    native.permission = "default";
    native.requestedPermission = "denied";
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "未获通知权限",
    );
    expect(native.openAlarmSettings).not.toHaveBeenCalled();
  });
  it("缺少精确闹钟权限引导系统设置，本次启用仍失败，返回后重新检查", async () => {
    native.status.exactAlarmAllowed = false;
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "返回应用后重新保存或启用任务",
    );
    expect(native.confirm).toHaveBeenCalledOnce();
    expect(native.openAlarmSettings).toHaveBeenCalledOnce();
    native.status.exactAlarmAllowed = true;
    expect(await ensureNativeTaskPermission(() => true)).toBe(true);
  });
  it("取消授权不打开系统设置", async () => {
    native.status.exactAlarmAllowed = false;
    native.confirm.mockRejectedValue("cancel");
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "未允许系统定时任务",
    );
    expect(native.openAlarmSettings).not.toHaveBeenCalled();
  });
  it("页面离开后，迟到确认不申请系统设置", async () => {
    native.status.exactAlarmAllowed = false;
    const confirmation = deferred<string>();
    native.confirm.mockReturnValue(confirmation.promise);
    let current = true;
    const activation = ensureNativeTaskPermission(() => current);
    await vi.waitFor(() => expect(native.confirm).toHaveBeenCalledOnce());
    current = false;
    confirmation.resolve("confirm");
    expect(await activation).toBe(false);
    expect(native.openAlarmSettings).not.toHaveBeenCalled();
  });
  it("保存前通知权限被撤销会失败", async () => {
    native.getPermission
      .mockResolvedValueOnce("granted")
      .mockResolvedValueOnce("denied");
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "通知权限已关闭",
    );
  });
  it("插件不支持或状态失败时不假成功", async () => {
    native.status.supported = false;
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "不支持系统定时任务",
    );
    native.getStatus.mockResolvedValue({ exactAlarmAllowed: true });
    await expect(ensureNativeTaskPermission(() => true)).rejects.toThrow(
      "无法确认系统定时任务权限",
    );
  });
});
