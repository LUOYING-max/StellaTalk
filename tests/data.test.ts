import { beforeEach, afterAll, describe, expect, it, vi } from "vitest";
import Dexie from "dexie";
import { webcrypto } from "node:crypto";
import { db, StellaDatabase } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";
import { credentials } from "../src/core/security/credentials";
import type {
  AiConnection,
  Conversation,
  Message,
  Schedule,
  Space,
} from "../src/data/models";
import {
  withRuntimeJob,
  withDataReplacement,
} from "../src/core/security/runtime";

const stamp = 1_700_000_000_000;
const connection = (id = "c"): AiConnection => ({
  id,
  providerType: "openai",
  displayName: "测试连接",
  baseUrl: "https://example.com/v1",
  apiKeyRef: `key-${id}`,
  defaultModel: "test-model",
  enabled: true,
  requestTimeoutMs: 120000,
  maxRetries: 0,
  createdAt: stamp,
  updatedAt: stamp,
});
const conversation = (id = "chat"): Conversation => ({
  id,
  kind: "private",
  title: "一段真实对话",
  personaId: "persona-stella",
  lastMessageAt: stamp,
  createdAt: stamp,
});
const message = (id = "m", createdAt = stamp): Message => ({
  id,
  conversationId: "chat",
  senderType: "user",
  content: "你好",
  status: "sent",
  createdAt,
});
const schedule = (id = "task"): Schedule => ({
  id,
  name: "晨间计划",
  enabled: true,
  scheduleType: "daily",
  localTime: "08:00",
  weekdays: [],
  nextRunAt: stamp,
  timezone: "Asia/Shanghai",
  targetType: "persona",
  targetId: "persona-stella",
  prompt: "请帮助我安排今天的计划",
  notificationEnabled: false,
  missedPolicy: "skip",
  createdAt: stamp,
  updatedAt: stamp,
});
const space = (): Space => ({
  id: "space",
  name: "讨论空间",
  description: "",
  icon: "◈",
  color: "#8b7dbe",
  groupPrompt: "",
  turnPolicy: "round_robin",
  maxRounds: 1,
  maxCalls: 6,
  maxOutputTokens: 8000,
  createdAt: stamp,
  updatedAt: stamp,
});

beforeEach(async () => {
  credentials.lock();
  localStorage.clear();
  await db.delete();
  await db.open();
});
afterAll(async () => {
  await db.delete();
});

describe("IndexedDB 事务与引用关系", () => {
  it("首次进入保持空联系人，不创建示例好友、对话或消息", async () => {
    await repository.initialize();
    const data = await repository.all();
    expect(data.personas).toHaveLength(0);
    expect(data.connections).toHaveLength(0);
    expect(data.conversations).toHaveLength(0);
    expect(await db.messages.count()).toBe(0);
    await repository.initialize();
    expect(await db.personas.count()).toBe(0);
  });

  it("阻止删除被角色使用的连接，删除角色时级联清理私聊、群聊与任务", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.saveConnection(connection());
    const persona = (await db.personas.get("persona-stella"))!;
    await repository.savePersona({ ...persona, connectionId: "c" });
    await expect(repository.deleteConnection("c")).rejects.toThrow("角色");
    await repository.createConversation(conversation());
    await repository.saveMessages([message("m")]);
    await repository.saveSpace(space(), [
      {
        spaceId: "space",
        personaId: "persona-stella",
        sortOrder: 1,
        isModerator: true,
      },
      {
        spaceId: "space",
        personaId: "persona-researcher",
        sortOrder: 2,
        isModerator: false,
      },
    ]);
    await repository.createConversation({
      id: "group",
      kind: "group",
      title: "群聊",
      spaceId: "space",
      lastMessageAt: stamp,
      createdAt: stamp,
    });
    await repository.saveMessages([
      {
        ...message("group-message"),
        conversationId: "group",
        senderType: "assistant",
        senderPersonaId: "persona-stella",
        mentionPersonaIds: ["persona-stella", "persona-researcher"],
      },
    ]);
    await repository.saveSchedule(schedule());

    await repository.deletePersona(persona.id);

    expect(await db.personas.get(persona.id)).toBeUndefined();
    expect(await db.conversations.get("chat")).toBeUndefined();
    expect(
      await db.messages.where("conversationId").equals("chat").count(),
    ).toBe(0);
    expect(
      await db.space_members.where("personaId").equals(persona.id).count(),
    ).toBe(0);
    expect(
      (await db.space_members.get(["space", "persona-researcher"]))
        ?.isModerator,
    ).toBe(true);
    expect(await db.schedules.count()).toBe(0);
    expect(await db.conversations.get("group")).toBeDefined();
    const kept = await db.messages.get("group-message");
    expect(kept?.conversationId).toBe("group");
    expect(kept?.senderPersonaId).toBeUndefined();
    expect(kept?.mentionPersonaIds).toEqual(["persona-researcher"]);
    await repository.deleteConnection("c");
    expect(await db.ai_connections.count()).toBe(0);
  });

  it("保存批量消息时，后续引用失败回滚先前消息与最近活动时间", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await expect(
      repository.saveMessages([
        message("valid", stamp + 1),
        { ...message("invalid"), conversationId: "missing" },
      ]),
    ).rejects.toThrow("会话");
    expect(await db.messages.count()).toBe(0);
    expect((await db.conversations.get("chat"))?.lastMessageAt).toBe(stamp);
  });

  it("仅按复合索引取最近五十条，并支持向前翻页", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessages(
      Array.from({ length: 75 }, (_, i) => message(`m-${i}`, stamp + i)),
    );
    const recent = await repository.messages("chat");
    expect(recent).toHaveLength(50);
    expect(recent[0].id).toBe("m-25");
    expect(recent[49].id).toBe("m-74");
    const older = await repository.messages("chat", recent[0].createdAt);
    expect(older).toHaveLength(25);
    expect(older[24].id).toBe("m-24");
    expect((await db.conversations.get("chat"))?.lastMessageAt).toBe(
      stamp + 74,
    );
  });

  it("同毫秒的消息通过时间和消息 ID 游标逐页完整返回", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessages(
      Array.from({ length: 75 }, (_, index) =>
        message(`m-${String(index).padStart(3, "0")}`, stamp),
      ),
    );
    const first = await repository.messages("chat", undefined, 30);
    const second = await repository.messages("chat", first[0], 30);
    const third = await repository.messages("chat", second[0], 30);
    const all = [...third, ...second, ...first];
    expect(all).toHaveLength(75);
    expect(new Set(all.map((item) => item.id)).size).toBe(75);
    expect(all[0].id).toBe("m-000");
    expect(all[74].id).toBe("m-074");
  });

  it("空间成员保存失败不破坏原成员，删除空间同时清理群聊和消息", async () => {
    await repository.initialize();
    await seedTestPersonas();
    const member = {
      spaceId: "space",
      personaId: "persona-stella",
      sortOrder: 0,
      isModerator: true,
    };
    await repository.saveSpace(space(), [member]);
    await expect(
      repository.saveSpace({ ...space(), name: "错误修改" }, [
        { ...member, personaId: "missing" },
      ]),
    ).rejects.toThrow("成员");
    expect((await db.spaces.get("space"))?.name).toBe("讨论空间");
    expect(await db.space_members.toArray()).toEqual([member]);
    await repository.createConversation({
      ...conversation(),
      kind: "group",
      personaId: undefined,
      spaceId: "space",
    });
    await repository.saveMessage(message());
    await repository.saveSchedule({
      ...schedule(),
      targetType: "space",
      targetId: "space",
    });
    await expect(repository.deleteSpace("space")).rejects.toThrow("任务");
    await repository.deleteSchedule("task");
    await repository.deleteSpace("space");
    expect(await db.conversations.count()).toBe(0);
    expect(await db.messages.count()).toBe(0);
    expect(await db.space_members.count()).toBe(0);
  });

  it("会话删除清理运行记录引用，保留任务运行结果", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessage(message());
    await repository.saveSchedule(schedule());
    const run = (await repository.claimRun("task", stamp))!;
    await repository.saveRun({
      ...run,
      status: "success",
      conversationId: "chat",
    });
    await repository.deleteConversation("chat");
    expect(await db.messages.count()).toBe(0);
    expect(
      (await db.schedule_runs.get(run.id))?.conversationId,
    ).toBeUndefined();
    expect((await db.schedule_runs.get(run.id))?.status).toBe("success");
  });

  it("并发认领同一计划时点只能成功一次，重试使用新时点并关联原记录", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.saveSchedule(schedule());
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () => repository.claimRun("task", stamp)),
    );
    expect(attempts.filter(Boolean)).toHaveLength(1);
    const original = attempts.find(Boolean)!;
    expect(
      (await repository.claimRun("task", stamp + 1, original.id))?.retryOf,
    ).toBe(original.id);
    expect(await db.schedule_runs.count()).toBe(2);
  });

  it("启动将未完成消息和过期运行恢复为失败，保留活跃租约", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveSchedule(schedule());
    await repository.saveMessage({
      ...message(),
      status: "streaming",
      content: "已收到的半段回复",
    });
    const expired = (await repository.claimRun("task", stamp))!;
    await repository.saveRun({ ...expired, leaseExpiresAt: Date.now() - 1 });
    const live = (await repository.claimRun("task", stamp + 1))!;
    await repository.initialize();
    expect((await db.messages.get("m"))?.content).toBe("已收到的半段回复");
    expect((await db.messages.get("m"))?.status).toBe("failed");
    expect((await db.schedule_runs.get(expired.id))?.status).toBe("failed");
    expect((await db.schedule_runs.get(live.id))?.status).toBe("running");
  });

  it("新页面初始化不把其他页面仍在生成的消息标记失败", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessage({ ...message(), status: "streaming" });
    await withRuntimeJob("chat", "chat", async () => {
      await repository.initialize();
      expect((await db.messages.get("m"))?.status).toBe("streaming");
    });
    await repository.initialize();
    expect((await db.messages.get("m"))?.status).toBe("failed");
  });

  it("聊天或定时任务运行时拒绝导入和清空，结束后可安全清空", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessage(message());
    const backup = await repository.exportData();
    for (const kind of ["chat", "schedule"] as const) {
      await withRuntimeJob(kind, "active-work", async () => {
        await expect(repository.clearAll()).rejects.toThrow("正在运行");
        await expect(repository.importData(backup)).rejects.toThrow("正在运行");
        expect(await db.messages.count()).toBe(1);
      });
    }
    await repository.clearAll();
    expect(await db.messages.count()).toBe(0);
  });

  it("同一运行资源的并发认领被拒绝，允许任务嵌套聊天且替换期间不启动新工作", async () => {
    await withRuntimeJob("schedule", "task", async () => {
      await expect(
        withRuntimeJob("schedule", "task", async () => undefined),
      ).rejects.toThrow("另一个页面");
      await withRuntimeJob("chat", "chat", async () => {
        expect(
          await db.settings.where("key").startsWith("runtime:job:").count(),
        ).toBe(2);
      });
    });
    await withDataReplacement(async () => {
      await expect(
        withRuntimeJob("chat", "chat", async () => undefined),
      ).rejects.toThrow("正在恢复");
    });
    expect(
      await db.settings.where("key").startsWith("runtime:job:").count(),
    ).toBe(0);
  });

  it("替换业务数据的事务提交后，独占标识仍保留到整个替换完成", async () => {
    await repository.initialize();
    await seedTestPersonas();
    const original = db.personas.bulkPut.bind(db.personas);
    let reachedCommit = false;
    vi.spyOn(db.personas, "bulkPut").mockImplementationOnce((async (
      ...args: Parameters<typeof original>
    ) => {
      const result = await original(...args);
      expect(
        (await db.settings.get("runtime:replacement"))?.value,
      ).toBeGreaterThan(Date.now());
      reachedCommit = true;
      return result;
    }) as typeof original);
    await repository.importData(await repository.exportData());
    expect(reachedCommit).toBe(true);
    expect(await db.settings.get("runtime:replacement")).toBeUndefined();
  });

  it("无 Web Locks 时，租约过期后恢复的旧请求不能覆盖导入的同 ID 消息", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessage(message());
    const backup = await repository.exportData();
    await withRuntimeJob("chat", "chat", async () => {
      await db.settings
        .where("key")
        .startsWith("runtime:job:")
        .modify({
          value: {
            kind: "chat",
            resourceId: "chat",
            owner: "expired",
            expiresAt: 1,
          },
        });
      await repository.importData(backup);
      await expect(
        repository.saveMessage({
          ...message(),
          content: "旧请求不能覆盖这个内容",
        }),
      ).rejects.toThrow("正在恢复");
      expect((await db.messages.get("m"))?.content).toBe("你好");
    });
  });

  it("升级旧版 IndexedDB 时为会话补充活动时间并保留原文", async () => {
    const name = "stellatalk-migration-test";
    const old = new Dexie(name);
    old.version(1).stores({
      ai_connections: "id",
      credentials: "id",
      personas: "id, connectionId",
      conversations: "id, lastMessageAt",
      spaces: "id",
      space_members: "[spaceId+personaId], spaceId",
      messages: "id, [conversationId+createdAt]",
      schedules: "id, nextRunAt",
      schedule_runs: "id, &[scheduleId+scheduledFor]",
      settings: "key",
    });
    await old
      .table("conversations")
      .add({ id: "old-chat", title: "原始标题", createdAt: stamp });
    old.close();
    const upgraded = new StellaDatabase(name);
    await upgraded.open();
    expect((await upgraded.conversations.get("old-chat"))?.lastMessageAt).toBe(
      stamp,
    );
    expect((await upgraded.conversations.get("old-chat"))?.title).toBe(
      "原始标题",
    );
    await upgraded.delete();
  });
});

describe("备份及旧版本地数据迁移", () => {
  it("导出使用字段白名单，不包含凭据、未来意外字段或旧版密钥提示", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await db.spaces.put(space());
    await db.ai_connections.put(
      Object.assign(connection(), {
        apiKey: "PRIVATE_TEST_SECRET",
        keyHint: "KEY_SUFFIX",
        password: "PASSWORD_SECRET",
      }),
    );
    await db.credentials.put({
      id: "key-c",
      ciphertext: "CIPHERTEXT_SECRET",
      salt: "salt",
      iv: "iv",
      algorithmVersion: 1,
      kdfParams: { hash: "SHA-256", iterations: 310000 },
    });
    const backup = await repository.exportData();
    expect(backup).not.toMatch(
      /PRIVATE_TEST_SECRET|KEY_SUFFIX|PASSWORD_SECRET|CIPHERTEXT_SECRET|credentials/,
    );
    expect(JSON.parse(backup).version).toBe(3);
    expect(JSON.parse(backup).data.spaces[0]).not.toHaveProperty(
      "maxOutputTokens",
    );
  });

  it("错误版本、隐藏密钥字段、无效字段与悬空引用均拒绝，原数据保留", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessage(message());
    const original = JSON.parse(await repository.exportData());
    const changes = [
      (value: typeof original) => {
        value.version = 999;
      },
      (value: typeof original) => {
        value.data.credentials = [];
      },
      (value: typeof original) => {
        value.data.personas[0].apiKey = "BAD";
      },
      (value: typeof original) => {
        value.data.messages[0].status = "complete";
      },
      (value: typeof original) => {
        value.data.messages[0].conversationId = "missing";
      },
      (value: typeof original) => {
        value.data.messages[0].createdAt = "yesterday";
      },
    ];
    for (const change of changes) {
      const modified = structuredClone(original);
      change(modified);
      await expect(
        repository.importData(JSON.stringify(modified)),
      ).rejects.toThrow("校验");
      expect(await db.messages.count()).toBe(1);
      expect(await db.personas.count()).toBe(3);
    }
  });

  it("导入数据库写入失败时，事务回滚所有表以及已保存的密文", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessage(message());
    await db.credentials.put({
      id: "key-c",
      ciphertext: "encrypted",
      salt: "salt",
      iv: "iv",
      algorithmVersion: 1,
      kdfParams: { hash: "SHA-256", iterations: 310000 },
    });
    const exported = JSON.parse(await repository.exportData());
    exported.data.messages[0].content = "替换内容";
    vi.spyOn(db.messages, "bulkPut").mockRejectedValueOnce(
      new Error("模拟配额不足"),
    );
    await expect(
      repository.importData(JSON.stringify(exported)),
    ).rejects.toThrow("配额");
    expect((await db.messages.get("m"))?.content).toBe("你好");
    expect(await db.credentials.count()).toBe(1);
  });

  it("导入或清空的数据库事务失败后自动恢复原 Key，无需重新刷新", async () => {
    vi.stubGlobal("crypto", webcrypto);
    try {
      await repository.initialize();
      await repository.saveConnection(connection());
      await credentials.set("key-c", "rollback-device-key");
      const backup = await repository.exportData();
      vi.spyOn(db.messages, "bulkPut").mockRejectedValueOnce(
        new Error("导入配额不足"),
      );
      await expect(repository.importData(backup)).rejects.toThrow("导入配额");
      expect(credentials.has("key-c")).toBe(true);
      expect(credentials.get("key-c")).toBe("rollback-device-key");
      expect(await db.ai_connections.get("c")).toBeDefined();
      vi.spyOn(db.settings, "bulkPut").mockRejectedValueOnce(
        new Error("清空写入失败"),
      );
      await expect(repository.clearAll()).rejects.toThrow("清空写入");
      expect(credentials.has("key-c")).toBe(true);
      expect(credentials.get("key-c")).toBe("rollback-device-key");
      expect(await db.credentials.count()).toBe(1);
      expect(await db.ai_connections.get("c")).toBeDefined();
    } finally {
      credentials.lock();
      vi.unstubAllGlobals();
    }
  });

  it("成功导入替换业务数据、清除旧密文，并将未完成生成标记失败", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await repository.createConversation(conversation());
    await repository.saveMessage({ ...message(), status: "streaming" });
    await repository.saveSpace({ ...space(), maxOutputTokens: undefined }, []);
    const backup = JSON.parse(await repository.exportData());
    expect(backup.data.spaces[0]).not.toHaveProperty("maxOutputTokens");
    backup.data.spaces[0].maxOutputTokens = 1;
    await credentials.set("ref", "test-only-secret");
    await credentials.isEncrypted("ref");
    await db.credentials.put({
      id: "ref",
      ciphertext: "encrypted",
      salt: "salt",
      iv: "iv",
      algorithmVersion: 1,
      kdfParams: { hash: "SHA-256", iterations: 310000 },
    });
    await repository.importData(JSON.stringify(backup));
    expect(credentials.has("ref")).toBe(false);
    expect(await db.credentials.count()).toBe(0);
    expect((await db.messages.get("m"))?.status).toBe("failed");
    expect(await db.spaces.get("space")).not.toHaveProperty("maxOutputTokens");
  });

  it("迁移真实旧版字段，保留聊天正文、关联连接和群聊，并提交后删除来源", async () => {
    const legacy = {
      connections: [
        {
          id: "old-c",
          name: "DeepSeek",
          provider: "deepseek",
          endpoint: "https://api.deepseek.com",
          model: "deepseek-chat",
          apiKeyRef: "old-key",
          apiKey: "SHOULD_NOT_MIGRATE",
          createdAt: "2025-01-01T00:00:00Z",
        },
      ],
      personas: [
        {
          id: "old-p",
          name: "研究员",
          instructions: "认真回答",
          description: "旧版角色",
        },
      ],
      conversations: [
        {
          id: "old-chat",
          title: "旧私聊",
          type: "private",
          connectionId: "old-c",
          memberPersonaIds: ["old-p"],
          createdAt: "2025-01-01T00:00:00Z",
        },
        {
          id: "old-group",
          title: "旧群聊",
          type: "group",
          memberPersonaIds: ["old-p"],
        },
      ],
      spaces: [
        {
          id: "old-space",
          name: "旧空间",
          conversationIds: ["old-chat", "old-group"],
        },
      ],
      messages: [
        {
          id: "old-m",
          conversationId: "old-chat",
          role: "assistant",
          content: "这是一段需要保留的真实历史",
          status: "complete",
          createdAt: "2025-01-01T00:00:01Z",
        },
      ],
      schedules: [
        {
          id: "old-task",
          name: "旧任务",
          spaceId: "old-space",
          scheduleType: "daily",
          prompt: "制定计划",
          nextRunAt: "2025-01-02T00:00:00Z",
        },
      ],
      runs: [
        {
          id: "old-run",
          scheduleId: "old-task",
          status: "running",
          startedAt: "2025-01-01T00:00:00Z",
        },
      ],
      settings: { theme: "dark", enterToSend: false },
    };
    localStorage.setItem("stellatalk:mvp:v1", JSON.stringify(legacy));
    await repository.initialize();
    await seedTestPersonas();
    expect(localStorage.getItem("stellatalk:mvp:v1")).toBeNull();
    expect((await db.messages.get("old-m"))?.content).toBe(
      "这是一段需要保留的真实历史",
    );
    const chat = (await db.conversations.get("old-chat"))!;
    expect((await db.personas.get(chat.personaId!))?.connectionId).toBe(
      "old-c",
    );
    expect((await db.conversations.get("old-group"))?.spaceId).toBe(
      "old-space",
    );
    expect((await db.schedule_runs.get("old-run"))?.status).toBe("failed");
    expect((await repository.getSettings()).theme).toBe("dark");
    expect(await repository.exportData()).not.toContain("SHOULD_NOT_MIGRATE");
  });

  it("旧数据损坏或迁移事务失败时保留来源，不写入部分数据", async () => {
    const source = JSON.stringify({
      personas: [{ id: "old-persona", name: "旧角色" }],
      conversations: [{ id: "bad", type: "private", connectionId: "missing" }],
    });
    localStorage.setItem("stellatalk:mvp:v1", source);
    await expect(repository.initialize()).rejects.toThrow("连接");
    expect(localStorage.getItem("stellatalk:mvp:v1")).toBe(source);
    expect(await db.personas.count()).toBe(0);
    localStorage.setItem(
      "stellatalk:mvp:v1",
      JSON.stringify({ personas: [{ id: "old-persona", name: "旧角色" }] }),
    );
    vi.spyOn(db.personas, "bulkPut").mockRejectedValueOnce(
      new Error("模拟写入失败"),
    );
    await expect(repository.initialize()).rejects.toThrow("写入失败");
    expect(localStorage.getItem("stellatalk:mvp:v1")).not.toBeNull();
    expect(await db.personas.count()).toBe(0);
  });

  it("删除全部数据同时锁定内存，清除业务表和密文，刷新后不重新迁移或播种", async () => {
    await repository.initialize();
    await seedTestPersonas();
    await credentials.set("key-c", "only-session");
    await credentials.isEncrypted("key-c");
    await repository.saveConnection(connection());
    await repository.createConversation(conversation());
    await repository.saveMessage(message());
    localStorage.setItem("stellatalk:mvp:v1", JSON.stringify({ personas: [] }));
    await repository.clearAll();
    await repository.initialize();
    expect(credentials.has("key-c")).toBe(false);
    expect(await db.personas.count()).toBe(0);
    expect(await db.ai_connections.count()).toBe(0);
    expect(await db.messages.count()).toBe(0);
    expect(await db.credentials.count()).toBe(0);
    expect(localStorage.getItem("stellatalk:mvp:v1")).toBeNull();
  });
});
