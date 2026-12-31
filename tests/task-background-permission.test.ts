import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import TaskEditView from "../src/views/schedules/TaskEditView.vue";
import TasksView from "../src/views/schedules/TasksView.vue";
import { ensureTaskBackgroundPermission } from "../src/core/platform/task-background-permission";
import type { NativeTaskStatus } from "../src/core/platform/native-tasks";
import type { Schedule } from "../src/data/models";

const mocks = vi.hoisted(() => ({
  native: true,
  permission: "granted" as string,
  requestedPermission: "granted" as string,
  status: {} as NativeTaskStatus,
  persisted: new Map<string, Schedule>(),
  getStatus: vi.fn(),
  openAlarmSettings: vi.fn(),
  legacyStart: vi.fn(),
  confirm: vi.fn(),
  getPermission: vi.fn(),
  requestPermission: vi.fn(),
  saveSchedule: vi.fn(),
  deleteSchedule: vi.fn(),
  sync: vi.fn(),
  scan: vi.fn(),
  store: {
    ready: true,
    init: vi.fn(),
    refresh: vi.fn(),
    notify: vi.fn(),
    personas: [{ id: "persona", name: "测试伙伴", avatar: "星" }],
    spaces: [],
    members: [],
    schedules: [] as Schedule[],
    runs: [],
  },
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => (mocks.native ? "android" : "web"),
  },
  registerPlugin: (name: string) =>
    name === "NativeTasks"
      ? {
          getStatus: mocks.getStatus,
          openAlarmSettings: mocks.openAlarmSettings,
        }
      : { start: mocks.legacyStart },
}));
vi.mock("element-plus", () => ({ ElMessageBox: { confirm: mocks.confirm } }));
vi.mock("../src/stores/workspace", async () => {
  const { reactive } = await import("vue");
  mocks.store = reactive(mocks.store);
  return { useWorkspaceStore: () => mocks.store };
});
vi.mock("../src/data/repositories", () => ({
  repository: {
    saveSchedule: mocks.saveSchedule,
    deleteSchedule: mocks.deleteSchedule,
  },
}));
vi.mock("../src/data/db", () => ({
  db: { schedules: { get: async (id: string) => mocks.persisted.get(id) } },
}));
vi.mock("../src/core/platform/native-tasks", async (original) => ({
  ...(await original<typeof import("../src/core/platform/native-tasks")>()),
  syncNativeTasks: mocks.sync,
}));
vi.mock("../src/core/platform/notifications", () => ({
  getTaskNotificationStatus: async () => ({
    permission: await mocks.getPermission(),
    headsUpEnabled: true,
  }),
  getSystemNotificationPermission: mocks.getPermission,
  requestSystemNotificationPermission: mocks.requestPermission,
  showTaskTestNotification: vi.fn(),
  openTaskNotificationSettings: vi.fn(),
}));
vi.mock("../src/core/scheduler", () => ({
  nextOccurrence: () => Date.now() + 3600000,
  localDateTimeToUtc: (value: string) => new Date(`${value}Z`).getTime(),
  scanDueTasks: mocks.scan,
  schedulerRuntime: { error: "" },
  runScheduleNow: vi.fn(),
}));

let wrapper: VueWrapper | undefined;
const schedule = (changes: Partial<Schedule> = {}): Schedule => ({
  id: "schedule",
  name: "每日计划",
  enabled: false,
  scheduleType: "daily",
  localTime: "08:00",
  weekdays: [1, 2, 3, 4, 5],
  nextRunAt: Date.now() + 3600000,
  timezone: "Asia/Shanghai",
  targetType: "persona",
  targetId: "persona",
  prompt: "安排计划",
  notificationEnabled: false,
  missedPolicy: "skip",
  createdAt: 1,
  updatedAt: 1,
  ...changes,
});
beforeEach(() => {
  vi.resetAllMocks();
  mocks.native = true;
  mocks.permission = "granted";
  mocks.requestedPermission = "granted";
  mocks.status = {
    supported: true,
    exactAlarmAllowed: true,
    notificationAllowed: true,
  };
  mocks.persisted.clear();
  mocks.store.schedules = [];
  mocks.getStatus.mockImplementation(async () => ({ ...mocks.status }));
  mocks.getPermission.mockImplementation(async () => mocks.permission);
  mocks.requestPermission.mockImplementation(async () => {
    mocks.permission = mocks.requestedPermission;
    mocks.status.notificationAllowed = mocks.permission === "granted";
    return mocks.permission;
  });
  mocks.openAlarmSettings.mockResolvedValue({ opened: true });
  mocks.confirm.mockResolvedValue("confirm");
  mocks.saveSchedule.mockImplementation(async (value: Schedule) => {
    mocks.persisted.set(value.id, { ...value, weekdays: [...value.weekdays] });
  });
  mocks.deleteSchedule.mockImplementation(async (id: string) => {
    mocks.persisted.delete(id);
  });
  mocks.store.refresh.mockImplementation(async () => {
    mocks.store.schedules = [...mocks.persisted.values()].map((value) => ({
      ...value,
    }));
  });
  mocks.scan.mockResolvedValue(undefined);
  mocks.sync.mockResolvedValue(true);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

async function mounted(path = "/tasks/new/edit", preview = false) {
  for (const value of mocks.store.schedules)
    mocks.persisted.set(value.id, { ...value });
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/tasks/:id/edit", component: TaskEditView },
      { path: "/tasks", component: TasksView },
      ...[
        "/settings/personas",
        "/settings/connections",
        "/settings/data",
        "/spaces/new/edit",
      ].map((path) => ({ path, component: { template: "<div />" } })),
    ],
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(path === "/tasks" ? TasksView : TaskEditView, {
    global: {
      plugins: [router],
      provide: { "stellatalk:swipe-preview": preview },
    },
  });
  await flushPromises();
  return { view: wrapper, router };
}
async function fill(view: VueWrapper) {
  await view.get("#task-name").setValue("每日计划");
  await view.get("#target").setValue("persona");
  await view.get("#task-prompt").setValue("安排计划");
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

describe("系统定时任务授权", () => {
  it("非 Android 不读取原生状态或请求权限", async () => {
    mocks.native = false;
    expect(await ensureTaskBackgroundPermission(() => true)).toBe(true);
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });
  it("已有闹钟与通知授权通过，不启动常驻后台服务", async () => {
    expect(await ensureTaskBackgroundPermission(() => true)).toBe(true);
    expect(mocks.getStatus).toHaveBeenCalledTimes(2);
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.legacyStart).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });
  it("缺少原生插件明确失败，不能使用 Web 假成功", async () => {
    mocks.getStatus.mockRejectedValue(new Error("not implemented"));
    await expect(ensureTaskBackgroundPermission(() => true)).rejects.toThrow();
    expect(mocks.legacyStart).not.toHaveBeenCalled();
  });
  it("不支持系统任务的安装包明确失败", async () => {
    mocks.status.supported = false;
    await expect(ensureTaskBackgroundPermission(() => true)).rejects.toThrow(
      "不支持系统定时任务",
    );
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });
  it("拒绝通知权限不打开闹钟设置", async () => {
    mocks.permission = "default";
    mocks.requestedPermission = "denied";
    await expect(ensureTaskBackgroundPermission(() => true)).rejects.toThrow(
      "未获通知权限",
    );
    expect(mocks.requestPermission).toHaveBeenCalledOnce();
    expect(mocks.openAlarmSettings).not.toHaveBeenCalled();
  });
  it.each(["cancel", "close"])(
    "拒绝或关闭闹钟授权（%s）不打开系统设置",
    async (action) => {
      mocks.status.exactAlarmAllowed = false;
      mocks.confirm.mockRejectedValue(action);
      await expect(ensureTaskBackgroundPermission(() => true)).rejects.toThrow(
        "未允许系统定时任务",
      );
      expect(mocks.openAlarmSettings).not.toHaveBeenCalled();
    },
  );
  it("打开闹钟设置不视为授权成功，返回后必须重新启用", async () => {
    mocks.status.exactAlarmAllowed = false;
    await expect(ensureTaskBackgroundPermission(() => true)).rejects.toThrow(
      "返回应用后重新保存或启用任务",
    );
    expect(mocks.openAlarmSettings).toHaveBeenCalledOnce();
    expect(mocks.legacyStart).not.toHaveBeenCalled();
  });
  it("通知频道关闭时失败，即使系统权限已允许", async () => {
    mocks.status.notificationAllowed = false;
    await expect(ensureTaskBackgroundPermission(() => true)).rejects.toThrow(
      "通知权限已关闭",
    );
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });
  it("授权弹窗期间离开页面，随后同意不打开设置", async () => {
    mocks.status.exactAlarmAllowed = false;
    const confirmation = deferred<string>();
    mocks.confirm.mockReturnValue(confirmation.promise);
    let current = true;
    const activation = ensureTaskBackgroundPermission(() => current);
    await flushPromises();
    current = false;
    confirmation.resolve("confirm");
    expect(await activation).toBe(false);
    expect(mocks.openAlarmSettings).not.toHaveBeenCalled();
  });
  it("状态读取迟到且页面离开时不继续申请权限", async () => {
    const reading = deferred<NativeTaskStatus>();
    mocks.getStatus.mockReturnValue(reading.promise);
    let current = true;
    const activation = ensureTaskBackgroundPermission(() => current);
    await flushPromises();
    current = false;
    reading.resolve({ ...mocks.status });
    expect(await activation).toBe(false);
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });
});

describe("任务页面系统调度接入", () => {
  it("启用任务保存后同步系统闹钟，成功后才离开编辑页", async () => {
    const { view, router } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, notificationEnabled: true }),
    );
    expect(mocks.sync).toHaveBeenCalled();
    expect(mocks.saveSchedule.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.sync.mock.invocationCallOrder[0]!,
    );
    expect(mocks.legacyStart).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/tasks");
  });
  it("列表启用任务先授权，保存成功后同步闹钟", async () => {
    mocks.store.schedules = [schedule()];
    const { view } = await mounted("/tasks");
    await view.get(".switch input").setValue(true);
    await flushPromises();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, notificationEnabled: true }),
    );
    expect(mocks.sync).toHaveBeenCalled();
    expect(mocks.store.notify).toHaveBeenCalledWith("任务已启用", "success");
  });
  it("列表拒绝通知保持暂停，既不保存也不启用", async () => {
    mocks.store.schedules = [schedule()];
    mocks.permission = "default";
    mocks.requestedPermission = "denied";
    const { view } = await mounted("/tasks");
    await view.get(".switch input").setValue(true);
    await flushPromises();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(view.get<HTMLInputElement>(".switch input").element.checked).toBe(
      false,
    );
    expect(view.get('[role="alert"]').text()).toContain("未获通知权限");
  });
  it("编辑页拒绝闹钟授权不创建任务或离开页面", async () => {
    mocks.status.exactAlarmAllowed = false;
    mocks.confirm.mockRejectedValue("cancel");
    const { view, router } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/tasks/new/edit");
    expect(view.get('[role="alert"]').text()).toContain("未允许系统定时任务");
  });
  it("缺少原生插件时编辑页不保存、不假成功", async () => {
    mocks.getStatus.mockRejectedValue(new Error("not implemented"));
    const { view, router } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(mocks.store.notify).not.toHaveBeenCalledWith(
      expect.anything(),
      "success",
    );
    expect(router.currentRoute.value.path).toBe("/tasks/new/edit");
  });
  it("系统同步失败回滚列表启用状态，不弹成功提示", async () => {
    mocks.store.schedules = [schedule()];
    mocks.sync.mockRejectedValue(new Error("系统闹钟注册失败"));
    const { view } = await mounted("/tasks");
    await view.get(".switch input").setValue(true);
    await flushPromises();
    expect(mocks.sync).toHaveBeenCalled();
    expect(mocks.persisted.get("schedule")?.enabled).toBe(false);
    expect(mocks.store.notify).not.toHaveBeenCalledWith(
      "任务已启用",
      "success",
    );
    expect(view.get('[role="alert"]').text()).toContain("系统闹钟注册失败");
  });
  it("新建任务系统同步失败留在编辑页且不留下启用任务", async () => {
    mocks.sync.mockRejectedValue(new Error("系统闹钟注册失败"));
    const { view, router } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.sync).toHaveBeenCalled();
    expect([...mocks.persisted.values()].some((value) => value.enabled)).toBe(
      false,
    );
    expect(mocks.store.notify).not.toHaveBeenCalledWith(
      expect.anything(),
      "success",
    );
    expect(router.currentRoute.value.path).toBe("/tasks/new/edit");
  });
  it("新建暂停任务无需系统授权即可保存", async () => {
    mocks.permission = "denied";
    const { view } = await mounted();
    await fill(view);
    await view.get('input[type="checkbox"]').setValue(false);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(mocks.confirm).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
  });
  it("暂停任务同步撤除闹钟，不检查后台授权", async () => {
    mocks.store.schedules = [schedule({ enabled: true })];
    const { view } = await mounted("/tasks");
    const statusReads = mocks.getStatus.mock.calls.length;
    await view.get(".switch input").setValue(false);
    await flushPromises();
    expect(mocks.getStatus).toHaveBeenCalledTimes(statusReads);
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
    expect(mocks.sync).toHaveBeenCalled();
  });
  it("权限确认未结束时重复提交只发起一次申请", async () => {
    mocks.status.exactAlarmAllowed = false;
    const confirmation = deferred<string>();
    mocks.confirm.mockReturnValue(confirmation.promise);
    const { view } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    await view.get("form").trigger("submit");
    expect(mocks.confirm).toHaveBeenCalledOnce();
    confirmation.resolve("confirm");
    await flushPromises();
    expect(mocks.openAlarmSettings).toHaveBeenCalledOnce();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
  });
  it("任务列表滑动预览不扫描、不授权、不保存或注册闹钟", async () => {
    mocks.store.schedules = [schedule()];
    const { view } = await mounted("/tasks", true);
    await view.get(".switch input").trigger("change");
    await flushPromises();
    expect(mocks.scan).not.toHaveBeenCalled();
    expect(mocks.getPermission).not.toHaveBeenCalled();
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it("编辑页滑动预览提交不授权或写入", async () => {
    const { view } = await mounted("/tasks/new/edit", true);
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.getPermission).not.toHaveBeenCalled();
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});
