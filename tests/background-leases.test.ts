import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { webcrypto } from "node:crypto";
import { db } from "../src/data/db";
import type {
  Conversation,
  Persona,
  Schedule,
  ScheduleRun,
  Setting,
} from "../src/data/models";
import { repository } from "../src/data/repositories";
import {
  assertRuntimeCurrent,
  DATA_REPLACEMENT_KEY,
  renewRuntimeJobs,
  withRuntimeJob,
} from "../src/core/security/runtime";
import {
  renewScheduleRuns,
  runScheduleNow,
  schedulerRuntime,
} from "../src/core/scheduler";
import { requestStream } from "../src/core/network/transport";

const chat = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  getEphemeralMessages: vi.fn(() => []),
}));
vi.mock("../src/core/network/chat", () => chat);

const BASE = Date.UTC(2026, 9, 24, 8);
let now = BASE;
const cleanup: Array<() => Promise<void>> = [];
const persona: Persona = {
  id: "lease-persona",
  name: "续租角色",
  avatar: "✦",
  description: "",
  systemPrompt: "测试",
  connectionId: "lease-connection",
  model: "test-model",
  temperature: 0,
  maxOutputTokens: 128,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
const schedule: Schedule = {
  id: "lease-schedule",
  name: "后台任务",
  enabled: true,
  scheduleType: "once",
  localTime: "08:00",
  weekdays: [],
  nextRunAt: BASE,
  timezone: "Asia/Shanghai",
  targetType: "persona",
  targetId: persona.id,
  prompt: "生成测试回复",
  notificationEnabled: false,
  missedPolicy: "latest",
  createdAt: 1,
  updatedAt: 1,
};

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function runtimeJob() {
  const entered = deferred<void>();
  const gate = deferred<void>();
  let settled = false;
  const pending = withRuntimeJob("chat", "active-chat", async () => {
    entered.resolve();
    await gate.promise;
  }).finally(() => {
    settled = true;
  });
  void pending.catch(() => undefined);
  const finish = async () => {
    gate.resolve();
    await pending.catch(() => undefined);
  };
  cleanup.push(finish);
  await entered.promise;
  const record = (await db.settings
    .where("key")
    .startsWith("runtime:job:")
    .first())!;
  return { record, pending, finish, settled: () => settled };
}

async function scheduleRun() {
  const entered = deferred<void>();
  const gate = deferred<void>();
  let settled = false;
  chat.sendMessage.mockImplementationOnce(
    async (conversation: Conversation) => {
      entered.resolve();
      await gate.promise;
      await repository.saveMessage({
        id: crypto.randomUUID(),
        conversationId: conversation.id,
        senderType: "assistant",
        senderPersonaId: persona.id,
        content: "已完成",
        status: "sent",
        createdAt: Date.now(),
      });
    },
  );
  const pending = runScheduleNow(schedule).finally(() => {
    settled = true;
  });
  void pending.catch(() => undefined);
  const finish = async () => {
    gate.resolve();
    await pending.catch(() => undefined);
  };
  cleanup.push(finish);
  await entered.promise;
  const run = (await db.schedule_runs.toArray())[0]!;
  return { run, pending, finish, settled: () => settled };
}

beforeEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.stubGlobal("crypto", webcrypto);
  now = BASE;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  chat.sendMessage.mockReset();
  chat.getEphemeralMessages.mockReturnValue([]);
  await db.delete();
  await db.open();
  await db.personas.put(persona);
  await db.schedules.put(schedule);
  schedulerRuntime.error = "";
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const finish of cleanup.splice(0).reverse()) await finish();
  vi.unstubAllGlobals();
  await db.delete();
});

describe("原生 pulse 的运行任务续租", () => {
  it("只续本页正在执行的任务，不等待生成完成，也不续其他页面或已结束任务", async () => {
    const active = await runtimeJob();
    const foreign: Setting = {
      key: "runtime:job:foreign",
      value: {
        kind: "chat",
        resourceId: "another-chat",
        owner: "another-page",
        expiresAt: BASE + 120000,
      },
    };
    await db.settings.put(foreign);
    now += 45000;
    await renewRuntimeJobs();
    expect(active.settled()).toBe(false);
    expect((await db.settings.get(active.record.key))?.value).toMatchObject({
      expiresAt: now + 120000,
    });
    expect(await db.settings.get(foreign.key)).toEqual(foreign);
    await active.finish();
    now += 1000;
    await renewRuntimeJobs();
    expect(await db.settings.get(active.record.key)).toBeUndefined();
    expect(await db.settings.get(foreign.key)).toEqual(foreign);
  });

  it.each(["expired", "deleted", "owner-changed", "replacement"])(
    "%s 租约不会被当前或迟到 pulse 复活",
    async (mode) => {
      const active = await runtimeJob();
      const original = active.record.value as Record<string, unknown>;
      now += 45000;
      if (mode === "expired")
        await db.settings.update(active.record.key, {
          value: { ...original, expiresAt: now - 1 },
        });
      else if (mode === "deleted") await db.settings.delete(active.record.key);
      else if (mode === "owner-changed")
        await db.settings.update(active.record.key, {
          value: { ...original, owner: "replacement-owner" },
        });
      else
        await db.settings.put({
          key: DATA_REPLACEMENT_KEY,
          value: now + 120000,
        });
      const revoked = await db.settings.get(active.record.key);
      await renewRuntimeJobs();
      expect(await db.settings.get(active.record.key)).toEqual(revoked);
      await db.settings.delete(DATA_REPLACEMENT_KEY);
      const restored = {
        ...active.record,
        value: { ...original, expiresAt: now + 50000 },
      };
      await db.settings.put(restored);
      now += 1000;
      await renewRuntimeJobs();
      expect(await db.settings.get(active.record.key)).toEqual(restored);
      await expect(
        assertRuntimeCurrent("chat", "active-chat"),
      ).rejects.toMatchObject({ code: "DATA_REPLACING" });
    },
  );

  it("保留 JS interval 续租，并且临时存储失败不拒绝 pulse", async () => {
    vi.restoreAllMocks();
    vi.useFakeTimers({
      now: BASE,
      toFake: ["Date", "setInterval", "clearInterval"],
    });
    const active = await runtimeJob();
    await vi.advanceTimersByTimeAsync(30001);
    const renewed = (await db.settings.get(active.record.key))?.value as {
      expiresAt: number;
    };
    expect(renewed.expiresAt).toBeGreaterThan(BASE + 120000);
    expect(renewed.expiresAt).toBeLessThanOrEqual(Date.now() + 120000);
    vi.spyOn(db.settings, "get").mockRejectedValueOnce(new Error("storage"));
    await expect(renewRuntimeJobs()).resolves.toBeUndefined();
    await renewRuntimeJobs();
    expect((await db.settings.get(active.record.key))?.value).toMatchObject({
      expiresAt: Date.now() + 120000,
    });
  });
});

describe("原生 pulse 的定时运行续租", () => {
  it("只续本页活跃 run，生成未结束时 pulse 可完成，结束后不重建运行", async () => {
    const active = await scheduleRun();
    const foreign: ScheduleRun = {
      ...active.run,
      id: "foreign-run",
      scheduledFor: active.run.scheduledFor + 1,
    };
    await db.schedule_runs.put(foreign);
    now += 45000;
    await renewRuntimeJobs();
    await renewScheduleRuns();
    expect(active.settled()).toBe(false);
    expect((await db.schedule_runs.get(active.run.id))?.leaseExpiresAt).toBe(
      now + 120000,
    );
    expect(await db.schedule_runs.get(foreign.id)).toEqual(foreign);
    await active.finish();
    const complete = await db.schedule_runs.get(active.run.id);
    expect(complete).toMatchObject({ status: "success", leaseExpiresAt: 0 });
    now += 1000;
    await renewScheduleRuns();
    expect(await db.schedule_runs.get(active.run.id)).toEqual(complete);
  });

  it.each([
    "failed",
    "success",
    "skipped",
    "deleted",
    "expired",
    "replacement",
  ])("%s run 不会被旧快照或迟到 pulse 改回 running", async (mode) => {
    const active = await scheduleRun();
    now += 45000;
    if (mode === "deleted") await db.schedule_runs.delete(active.run.id);
    else if (mode === "expired")
      await db.schedule_runs.update(active.run.id, { leaseExpiresAt: now - 1 });
    else if (mode === "replacement")
      await db.settings.put({
        key: DATA_REPLACEMENT_KEY,
        value: now + 120000,
      });
    else
      await db.schedule_runs.update(active.run.id, {
        status: mode as ScheduleRun["status"],
        leaseExpiresAt: 0,
        finishedAt: now,
      });
    const revoked = await db.schedule_runs.get(active.run.id);
    await renewRuntimeJobs();
    await renewScheduleRuns();
    expect(await db.schedule_runs.get(active.run.id)).toEqual(revoked);
    await db.settings.delete(DATA_REPLACEMENT_KEY);
    const restored = { ...active.run, leaseExpiresAt: now + 50000 };
    await db.schedule_runs.put(restored);
    now += 1000;
    await renewScheduleRuns();
    expect(await db.schedule_runs.get(active.run.id)).toEqual(restored);
  });

  it("保留 JS 心跳并在续租存储失败时报告 STORAGE，后续 pulse 可重试", async () => {
    vi.restoreAllMocks();
    vi.useFakeTimers({
      now: BASE,
      toFake: ["Date", "setInterval", "clearInterval"],
    });
    const active = await scheduleRun();
    await vi.advanceTimersByTimeAsync(30001);
    const renewed = (await db.schedule_runs.get(active.run.id))!.leaseExpiresAt;
    expect(renewed).toBeGreaterThan(BASE + 120000);
    expect(renewed).toBeLessThanOrEqual(Date.now() + 120000);
    vi.spyOn(db.schedule_runs, "get").mockRejectedValueOnce(
      new Error("storage"),
    );
    await expect(renewScheduleRuns()).resolves.toBeUndefined();
    expect(schedulerRuntime.error).toContain("本地数据保存失败");
    await renewScheduleRuns();
    expect((await db.schedule_runs.get(active.run.id))?.leaseExpiresAt).toBe(
      Date.now() + 120000,
    );
  });
});

it("持续续租不会延长 AI transport 的原始整体截止时间", async () => {
  await runtimeJob();
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("first byte"));
            },
          }),
        ),
    ),
  );
  const session = await requestStream(
    "https://example.test/v1",
    {},
    new AbortController().signal,
    200,
  );
  cleanup.push(async () => session.close());
  await session.read();
  const pending = session.read();
  const assertion = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
  for (let pulse = 0; pulse < 3; pulse++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    now += 30;
    await renewRuntimeJobs();
    await renewScheduleRuns();
  }
  await assertion;
  expect(Date.now()).toBe(BASE + 90);
});
