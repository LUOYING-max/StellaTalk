import { beforeEach, describe, expect, it, vi } from "vitest";
import { scanDueTasks, schedulerRuntime } from "../src/core/scheduler";

const mocks = vi.hoisted(() => ({
  native: true,
  sync: vi.fn(),
  claimRun: vi.fn(),
  expireRunningRuns: vi.fn(),
  sendMessage: vi.fn(),
  dueSchedules: vi.fn(),
}));
vi.mock("../src/core/platform/native-tasks", () => ({
  isNativeTaskPlatform: () => mocks.native,
  syncNativeTasks: mocks.sync,
}));
vi.mock("../src/core/network/chat", () => ({
  sendMessage: mocks.sendMessage,
  getEphemeralMessages: () => [],
}));
vi.mock("../src/data/repositories", () => ({
  repository: {
    claimRun: mocks.claimRun,
    expireRunningRuns: mocks.expireRunningRuns,
  },
}));
vi.mock("../src/data/db", () => ({
  db: { schedules: { where: mocks.dueSchedules } },
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.native = true;
  mocks.sync.mockResolvedValue(true);
  schedulerRuntime.error = "";
});

describe("Android 自动任务只由原生端执行", () => {
  it("Android 扫描只同步原生任务，不认领或发送浏览器请求", async () => {
    await scanDueTasks();
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.claimRun).not.toHaveBeenCalled();
    expect(mocks.expireRunningRuns).not.toHaveBeenCalled();
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(mocks.dueSchedules).not.toHaveBeenCalled();
    expect(schedulerRuntime.running).toBe(false);
  });
  it("原生同步失败显示错误，绝不回落 JS 重复请求", async () => {
    mocks.sync.mockRejectedValue(new Error("native scheduler unavailable"));
    await scanDueTasks();
    expect(schedulerRuntime.error).not.toBe("");
    expect(schedulerRuntime.running).toBe(false);
    expect(mocks.claimRun).not.toHaveBeenCalled();
    expect(mocks.expireRunningRuns).not.toHaveBeenCalled();
    expect(mocks.sendMessage).not.toHaveBeenCalled();
    expect(mocks.dueSchedules).not.toHaveBeenCalled();
  });
  it("并发扫描共享一次原生同步，不生成第二个任务所有者", async () => {
    let release!: (value: boolean) => void;
    mocks.sync.mockReturnValue(
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
    );
    const first = scanDueTasks();
    const second = scanDueTasks();
    expect(mocks.sync).toHaveBeenCalledOnce();
    release(true);
    await Promise.all([first, second]);
    expect(mocks.claimRun).not.toHaveBeenCalled();
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });
});
