import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { seedTestPersonas } from "./fixtures/personas";
import type { Schedule, ScheduleRun } from "../src/data/models";
import {
  isScheduleRunDeleted,
  isScheduleSlotClaimed,
} from "../src/data/repositories/schedule-run-history";
import { DATA_REPLACEMENT_KEY } from "../src/core/security/runtime";

const schedule: Schedule = {
  id: "task",
  name: "定时来信",
  enabled: true,
  scheduleType: "daily",
  localTime: "08:00",
  weekdays: [],
  nextRunAt: 100,
  timezone: "Asia/Shanghai",
  targetType: "persona",
  targetId: "persona-stella",
  prompt: "你好",
  notificationEnabled: true,
  missedPolicy: "latest",
  createdAt: 1,
  updatedAt: 1,
};

const finished = (changes: Partial<ScheduleRun> = {}): ScheduleRun => ({
  id: "finished",
  scheduleId: "task",
  scheduledFor: 100,
  startedAt: 100,
  finishedAt: 200,
  status: "success",
  leaseExpiresAt: 0,
  ...changes,
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  await seedTestPersonas();
  await repository.saveSchedule(schedule);
});

afterAll(async () => {
  await db.delete();
});

describe("运行记录删除与执行防重", () => {
  it.each(["success", "failed", "skipped"] as const)(
    "可删除 %s 记录，保留调度、聊天和最小防重账本",
    async (status) => {
      await repository.createConversation({
        id: "chat",
        kind: "private",
        title: "来信",
        personaId: "persona-stella",
        createdAt: 1,
        lastMessageAt: 1,
      });
      await repository.saveMessage({
        id: "message",
        conversationId: "chat",
        senderType: "assistant",
        content: "已生成的结果",
        status: "sent",
        createdAt: 100,
      });
      await repository.saveRun(finished({ status, conversationId: "chat" }));
      expect(await repository.deleteRun("finished")).toBe(true);
      expect(await db.schedule_runs.count()).toBe(0);
      expect(await db.schedules.get("task")).toEqual(schedule);
      expect(await db.messages.get("message")).toBeDefined();
      expect(await db.conversations.get("chat")).toBeDefined();
      expect(await isScheduleRunDeleted("finished")).toBe(true);
      expect(await isScheduleSlotClaimed("task", 100)).toBe(true);
      expect(await repository.claimRun("task", 100)).toBeNull();
      expect(await repository.claimRun("task", 101)).toBeTruthy();
    },
  );

  it.each(["pending", "running"] as const)(
    "拒绝删除 %s 记录且不污染执行账本",
    async (status) => {
      await repository.saveRun(finished({ status }));
      await expect(repository.deleteRun("finished")).rejects.toThrow(
        "不能删除",
      );
      expect(await db.schedule_runs.get("finished")).toBeDefined();
      expect(await isScheduleRunDeleted("finished")).toBe(false);
      expect(await isScheduleSlotClaimed("task", 100)).toBe(false);
    },
  );

  it("不存在记录重复删除为幂等操作", async () => {
    expect(await repository.deleteRun("missing")).toBe(false);
    await repository.saveRun(finished());
    expect(await repository.deleteRun("finished")).toBe(true);
    expect(await repository.deleteRun("finished")).toBe(false);
    expect(await isScheduleSlotClaimed("task", 100)).toBe(true);
  });

  it("删除父运行清理 retryOf，正在重试任务的迟到保存不会重建关联", async () => {
    const parent = finished({ status: "failed" });
    await repository.saveRun(parent);
    const retry = (await repository.claimRun("task", 101, parent.id))!;
    await repository.deleteRun(parent.id);
    expect((await db.schedule_runs.get(retry.id))?.retryOf).toBeUndefined();
    await repository.saveRun({ ...retry, status: "success", finishedAt: 300 });
    expect(await db.schedule_runs.get(retry.id)).toMatchObject({
      status: "success",
    });
    expect((await db.schedule_runs.get(retry.id))?.retryOf).toBeUndefined();
    await expect(repository.exportData()).resolves.toContain(retry.id);
  });

  it("过期续租和其他 runId 的迟到完成均不能复活已删除记录", async () => {
    const run = finished();
    await repository.saveRun(run);
    await repository.deleteRun(run.id);
    await repository.saveRun({
      ...run,
      status: "running",
      leaseExpiresAt: Date.now() + 1000,
    });
    await repository.saveRun({ ...run, id: "late-native-run" });
    expect(await db.schedule_runs.count()).toBe(0);
  });

  it("清空全部已结束历史、保留运行与等待记录并清理跨任务重试关联", async () => {
    await repository.saveSchedule({ ...schedule, id: "other-task" });
    const runs: ScheduleRun[] = [
      finished(),
      finished({ id: "failed", scheduledFor: 101, status: "failed" }),
      finished({ id: "skipped", scheduledFor: 102, status: "skipped" }),
      finished({
        id: "running",
        scheduledFor: 103,
        status: "running",
        retryOf: "failed",
      }),
      finished({
        id: "pending",
        scheduleId: "other-task",
        scheduledFor: 100,
        status: "pending",
        retryOf: "finished",
      }),
    ];
    for (const run of runs) await repository.saveRun(run);
    expect(await repository.clearFinishedRuns()).toBe(3);
    const retained = await db.schedule_runs.toArray();
    expect(retained.map((run) => run.id).sort()).toEqual([
      "pending",
      "running",
    ]);
    expect(retained.every((run) => !run.retryOf)).toBe(true);
    expect(await repository.clearFinishedRuns()).toBe(0);
    for (const run of runs.slice(0, 3)) {
      expect(
        await repository.claimRun(run.scheduleId, run.scheduledFor),
      ).toBeNull();
      expect(await isScheduleRunDeleted(run.id)).toBe(true);
    }
    expect(await isScheduleRunDeleted("pending")).toBe(false);
    expect(await isScheduleRunDeleted("running")).toBe(false);
    await expect(repository.exportData()).resolves.toContain("pending");
  });

  it("删除时与并发认领串行化，不会重新认领原时点", async () => {
    await repository.saveRun(finished());
    const result = await Promise.all([
      repository.deleteRun("finished"),
      repository.claimRun("task", 100),
      repository.claimRun("task", 100),
    ]);
    expect(result).toEqual([true, null, null]);
    expect(await db.schedule_runs.count()).toBe(0);
  });

  it.each(["single", "clear"])("替换数据期间拒绝 %s 删除", async (mode) => {
    await repository.saveRun(finished());
    await db.settings.put({
      key: DATA_REPLACEMENT_KEY,
      value: Date.now() + 60000,
    });
    await expect(
      mode === "single"
        ? repository.deleteRun("finished")
        : repository.clearFinishedRuns(),
    ).rejects.toThrow();
    expect(await db.schedule_runs.count()).toBe(1);
    expect(await isScheduleRunDeleted("finished")).toBe(false);
  });
});
