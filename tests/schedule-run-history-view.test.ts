import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { reactive } from "vue";
import TasksView from "../src/views/schedules/TasksView.vue";
import type { Persona, Schedule, ScheduleRun, Space } from "../src/data/models";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  deleteRun: vi.fn(),
  clearRuns: vi.fn(),
  refresh: vi.fn(),
  notify: vi.fn(),
  store: null as unknown as {
    ready: boolean;
    init: () => Promise<void>;
    refresh: () => Promise<void>;
    notify: (message: string, type: string) => void;
    personas: Persona[];
    spaces: Space[];
    schedules: Schedule[];
    runs: ScheduleRun[];
  },
}));
vi.mock("element-plus", () => ({ ElMessageBox: { confirm: mocks.confirm } }));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => mocks.store,
}));
vi.mock("../src/data/repositories", () => ({
  repository: {
    deleteRun: mocks.deleteRun,
    clearFinishedRuns: mocks.clearRuns,
  },
}));
vi.mock("../src/core/platform/notifications", () => ({
  getSystemNotificationPermission: async () => "granted",
  openTaskNotificationSettings: vi.fn(),
  requestSystemNotificationPermission: vi.fn(),
  showTaskTestNotification: vi.fn(),
}));
vi.mock("../src/core/platform/native-tasks", () => ({
  syncNativeTasks: vi.fn(),
}));
vi.mock("../src/core/scheduler", () => ({
  nextOccurrence: vi.fn(),
  runScheduleNow: vi.fn(),
  scanDueTasks: vi.fn(),
  schedulerRuntime: { error: "" },
}));
vi.mock("../src/core/platform/task-background-permission", () => ({
  ensureTaskBackgroundPermission: vi.fn(),
}));
vi.mock("../src/core/scheduler/persistence", () => ({
  saveScheduledTask: vi.fn(),
}));

const run = (changes: Partial<ScheduleRun> = {}): ScheduleRun => ({
  id: "run",
  scheduleId: "task",
  scheduledFor: 100,
  startedAt: 100,
  finishedAt: 200,
  status: "success",
  leaseExpiresAt: 0,
  ...changes,
});

let wrapper: VueWrapper | undefined;
beforeEach(() => {
  vi.resetAllMocks();
  mocks.store = reactive({
    ready: true,
    init: async () => undefined,
    refresh: mocks.refresh,
    notify: mocks.notify,
    personas: [],
    spaces: [],
    schedules: [],
    runs: [],
  });
  mocks.confirm.mockResolvedValue("confirm");
  mocks.refresh.mockResolvedValue(undefined);
  mocks.deleteRun.mockImplementation(async (id: string) => {
    mocks.store.runs = mocks.store.runs.filter((item) => item.id !== id);
    return true;
  });
  mocks.clearRuns.mockImplementation(async () => {
    const previous = mocks.store.runs.length;
    mocks.store.runs = mocks.store.runs.filter(
      (item) => item.status === "running" || item.status === "pending",
    );
    return previous - mocks.store.runs.length;
  });
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

async function mounted(preview = false) {
  wrapper = mount(TasksView, {
    global: {
      provide: { "stellatalk:swipe-preview": preview },
      stubs: {
        NativeTaskSettings: true,
        RouterLink: { template: "<a><slot /></a>" },
      },
    },
  });
  await flushPromises();
  return wrapper;
}

describe("运行记录删除界面", () => {
  it("仅已结束记录提供单条删除按钮，点击确认后删除并刷新", async () => {
    mocks.store.runs = [
      run(),
      run({ id: "running", status: "running" }),
      run({ id: "pending", status: "pending" }),
    ];
    const view = await mounted();
    expect(view.findAll(".run-delete")).toHaveLength(1);
    await view.get(".run-delete").trigger("click");
    await flushPromises();
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.stringContaining("聊天结果将保留"),
      "删除运行记录",
      expect.any(Object),
    );
    expect(mocks.deleteRun).toHaveBeenCalledWith("run");
    expect(view.findAll(".run-row")).toHaveLength(2);
    expect(mocks.notify).toHaveBeenCalledWith("运行记录已删除", "success");
  });

  it("清空针对全部历史，超过最近十条也一并删除，保留运行记录", async () => {
    mocks.store.runs = Array.from({ length: 13 }, (_, index) =>
      run({ id: `run-${index}`, scheduledFor: 100 + index }),
    );
    mocks.store.runs.push(
      run({ id: "live", status: "running", startedAt: 500 }),
    );
    const view = await mounted();
    expect(view.findAll(".run-row")).toHaveLength(10);
    await view.get(".run-history .section-heading button").trigger("click");
    await flushPromises();
    expect(mocks.confirm).toHaveBeenCalledWith(
      expect.stringContaining("全部 13 条"),
      "清空运行记录",
      expect.any(Object),
    );
    expect(mocks.clearRuns).toHaveBeenCalledOnce();
    expect(view.findAll(".run-row")).toHaveLength(1);
    expect(view.get(".run-row").text()).toContain("正在执行");
    expect(mocks.notify).toHaveBeenCalledWith(
      "已清空 13 条运行记录",
      "success",
    );
    expect(
      view.find(".run-history .section-heading button").exists(),
    ).toBe(false);
  });

  it.each(["single", "clear"])(
    "取消 %s 删除不调用接口或显示报错",
    async (action) => {
      mocks.store.runs = [run()];
      mocks.confirm.mockRejectedValue("cancel");
      const view = await mounted();
      await view
        .get(
          action === "single"
            ? ".run-delete"
            : ".run-history .section-heading button",
        )
        .trigger("click");
      await flushPromises();
      expect(mocks.deleteRun).not.toHaveBeenCalled();
      expect(mocks.clearRuns).not.toHaveBeenCalled();
      expect(mocks.notify).not.toHaveBeenCalled();
      expect(view.get(".run-delete").attributes("disabled")).toBeUndefined();
    },
  );

  it("删除失败保留记录，错误可见且允许再次操作", async () => {
    mocks.store.runs = [run()];
    mocks.deleteRun.mockRejectedValueOnce(new Error("本地存储暂时不可用"));
    const view = await mounted();
    await view.get(".run-delete").trigger("click");
    await flushPromises();
    expect(view.findAll(".run-row")).toHaveLength(1);
    expect(mocks.notify).toHaveBeenCalledWith("本地存储暂时不可用", "error");
    expect(view.get(".run-delete").attributes("disabled")).toBeUndefined();
  });

  it("确认期间防重复删除，卸载后迟到的确认不再删除记录", async () => {
    mocks.store.runs = [run()];
    let resolve!: (value: string) => void;
    mocks.confirm.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const view = await mounted();
    await view.get(".run-delete").trigger("click");
    await view.get(".run-delete").trigger("click");
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(
      view.get(".run-history .section-heading button").attributes("disabled"),
    ).toBeDefined();
    view.unmount();
    wrapper = undefined;
    resolve("confirm");
    await flushPromises();
    expect(mocks.deleteRun).not.toHaveBeenCalled();
  });

  it("侧滑预览不允许删除或清空记录", async () => {
    mocks.store.runs = [run()];
    const view = await mounted(true);
    expect(view.get(".run-delete").attributes("disabled")).toBeDefined();
    expect(
      view.get(".run-history .section-heading button").attributes("disabled"),
    ).toBeDefined();
    await view.get(".run-delete").trigger("click");
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.deleteRun).not.toHaveBeenCalled();
  });
});
