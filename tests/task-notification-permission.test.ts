import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import TaskEditView from "../src/views/schedules/TaskEditView.vue";
import TasksView from "../src/views/schedules/TasksView.vue";
import type { Schedule } from "../src/data/models";

const mocks = vi.hoisted(() => ({
  native: false,
  getPermission: vi.fn(),
  requestPermission: vi.fn(),
  showTest: vi.fn(),
  openSettings: vi.fn(),
  saveSchedule: vi.fn(),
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
  registerPlugin: () => ({}),
}));
vi.mock("../src/core/platform/native-tasks", () => ({
  isNativeTaskPlatform: () => mocks.native,
  getNativeTaskStatus: async () => ({
    supported: true,
    exactAlarmAllowed: true,
    notificationAllowed: true,
  }),
  syncNativeTasks: async () => true,
  ensureNativeTaskPermission: async () => true,
}));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => mocks.store,
}));
vi.mock("../src/data/repositories", () => ({
  repository: { saveSchedule: mocks.saveSchedule },
}));
vi.mock("../src/core/platform/notifications", () => ({
  getTaskNotificationStatus: async () => ({
    permission: await mocks.getPermission(),
    headsUpEnabled: true,
  }),
  getSystemNotificationPermission: mocks.getPermission,
  requestSystemNotificationPermission: mocks.requestPermission,
  showTaskTestNotification: mocks.showTest,
  openTaskNotificationSettings: mocks.openSettings,
}));
vi.mock("../src/core/scheduler", () => ({
  nextOccurrence: () => Date.now() + 3600000,
  localDateTimeToUtc: (value: string) => new Date(`${value}Z`).getTime(),
  scanDueTasks: vi.fn(),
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
  mocks.native = false;
  mocks.store.personas = [{ id: "persona", name: "测试伙伴", avatar: "星" }];
  mocks.store.schedules = [];
  mocks.getPermission.mockResolvedValue("default");
  mocks.requestPermission.mockResolvedValue("granted");
  mocks.showTest.mockResolvedValue(true);
  mocks.openSettings.mockResolvedValue(true);
  mocks.saveSchedule.mockResolvedValue(undefined);
  mocks.store.refresh.mockResolvedValue(undefined);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});
async function mounted(path = "/tasks/new/edit") {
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
      ].map((route) => ({ path: route, component: { template: "<div />" } })),
    ],
  });
  await router.push(path);
  await router.isReady();
  wrapper = mount(path === "/tasks" ? TasksView : TaskEditView, {
    global: { plugins: [router] },
  });
  await flushPromises();
  return { view: wrapper, router };
}
async function fill(view: VueWrapper) {
  await view.get("#task-name").setValue("每日计划");
  await view.get("#target").setValue("persona");
  await view.get("#task-prompt").setValue("安排计划");
}
function button(view: VueWrapper, label: string) {
  return view.findAll("button").find((entry) => entry.text() === label)!;
}

describe("任务创建通知权限", () => {
  it("新建任务只填对象和内容即可保存，名称自动生成", async () => {
    mocks.getPermission.mockResolvedValue("granted");
    const { view } = await mounted();
    expect(view.find("details.editor-details").exists()).toBe(false);
    expect(view.get("#task-name").isVisible()).toBe(true);
    await view.get("#target").setValue("persona");
    await view.get("#task-prompt").setValue("每天给我一句鼓励");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "测试伙伴 · 每天给我一句鼓励",
        prompt: "每天给我一句鼓励",
      }),
    );
  });

  it("对象名称很长时自动任务名仍可保存，并保留任务内容", async () => {
    mocks.store.personas[0]!.name = "长".repeat(100);
    mocks.getPermission.mockResolvedValue("granted");
    const { view } = await mounted();
    const prompt = "每天给我一句鼓励".repeat(4);
    await view.get("#target").setValue("persona");
    await view.get("#task-prompt").setValue(prompt);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.saveSchedule).toHaveBeenCalledOnce();
    const saved = mocks.saveSchedule.mock.calls[0]![0] as Schedule;
    expect(saved.name.length).toBeLessThanOrEqual(80);
    expect(saved.name).toContain(` · ${prompt.slice(0, 24)}`);
    expect(saved.prompt).toBe(prompt);
  });

  it("编辑保存保留自定义任务名称，时区设置直接可见", async () => {
    mocks.store.schedules = [schedule({ name: "我自己的名称" })];
    const { view } = await mounted("/tasks/schedule/edit");
    expect(view.get("#timezone").isVisible()).toBe(true);
    await view.get("#task-prompt").setValue("新的任务内容");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ name: "我自己的名称", prompt: "新的任务内容" }),
    );
  });

  it("挂载仅检查，创建时fresh check并在用户操作中申请，通知默认开启", async () => {
    const { view, router } = await mounted();
    expect(mocks.getPermission).toHaveBeenCalledOnce();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(view.findAll('input[type="checkbox"]')).toHaveLength(1);
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.getPermission).toHaveBeenCalledTimes(2);
    expect(mocks.requestPermission).toHaveBeenCalledOnce();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, notificationEnabled: true }),
    );
    expect(router.currentRoute.value.path).toBe("/tasks");
  });
  it.each(["denied", "default", "unsupported"])(
    "权限 %s 时创建失败、不保存或导航",
    async (result) => {
      mocks.requestPermission.mockResolvedValue(result);
      const { view, router } = await mounted();
      await fill(view);
      await view.get("form").trigger("submit");
      await flushPromises();
      expect(mocks.saveSchedule).not.toHaveBeenCalled();
      expect(router.currentRoute.value.path).toBe("/tasks/new/edit");
      expect(view.get('[role="alert"]').text()).toContain("任务未创建或启用");
    },
  );
  it("新建暂停任务也必须先授权", async () => {
    mocks.requestPermission.mockResolvedValue("denied");
    const { view } = await mounted();
    await fill(view);
    await view.get('input[type="checkbox"]').setValue(false);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.requestPermission).toHaveBeenCalledOnce();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
  });
  it.each(["check", "request"])("%s 异常阻止保存并允许重试", async (phase) => {
    const { view } = await mounted();
    if (phase === "check")
      mocks.getPermission.mockRejectedValueOnce(new Error("offline"));
    else mocks.requestPermission.mockRejectedValueOnce(new Error("plugin"));
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("无法确认通知权限");
    expect(button(view, "保存任务").attributes("disabled")).toBeUndefined();
  });
  it("挂载已授权但保存时撤销，仍重新申请且拒绝后不保存", async () => {
    mocks.getPermission.mockResolvedValueOnce("granted");
    mocks.requestPermission.mockResolvedValue("denied");
    const { view } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.getPermission).toHaveBeenCalledTimes(2);
    expect(mocks.requestPermission).toHaveBeenCalledOnce();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
  });
  it("挂载迟到结果不覆盖fresh check", async () => {
    let finish!: (value: string) => void;
    mocks.getPermission
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValue("denied");
    mocks.requestPermission.mockResolvedValue("denied");
    const { view } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    finish("granted");
    await flushPromises();
    expect(view.get(".notification-permission").text()).toContain(
      "系统通知已关闭",
    );
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
  });
  it("申请中不允许重复提交", async () => {
    let allow!: (value: string) => void;
    mocks.requestPermission.mockReturnValue(
      new Promise((resolve) => {
        allow = resolve;
      }),
    );
    const { view } = await mounted();
    await fill(view);
    await view.get("form").trigger("submit");
    await flushPromises();
    await view.get("form").trigger("submit");
    expect(mocks.requestPermission).toHaveBeenCalledOnce();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    allow("granted");
    await flushPromises();
    expect(mocks.saveSchedule).toHaveBeenCalledOnce();
  });
  it("编辑暂停任务保留旧提醒设置、不申请权限", async () => {
    mocks.store.schedules = [schedule()];
    const { view, router } = await mounted("/tasks/schedule/edit");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.getPermission).toHaveBeenCalledOnce();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false, notificationEnabled: false }),
    );
    expect(router.currentRoute.value.path).toBe("/tasks");
  });
  it("编辑已启用任务也fresh check，通过后要求消息通知", async () => {
    mocks.store.schedules = [schedule({ enabled: true })];
    mocks.getPermission.mockResolvedValue("granted");
    const { view } = await mounted("/tasks/schedule/edit");
    await view.get("form").trigger("submit");
    await flushPromises();
    expect(mocks.getPermission).toHaveBeenCalledTimes(2);
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ notificationEnabled: true }),
    );
  });
});

describe("任务列表通知权限", () => {
  it.each(["denied", "default", "unsupported"])(
    "重新启用权限 %s 时不写enabled",
    async (result) => {
      mocks.store.schedules = [schedule()];
      mocks.requestPermission.mockResolvedValue(result);
      const { view } = await mounted("/tasks");
      await view.get(".switch input").setValue(true);
      await flushPromises();
      expect(mocks.getPermission).toHaveBeenCalledTimes(2);
      expect(mocks.saveSchedule).not.toHaveBeenCalled();
      expect(view.get('[role="alert"]').text()).toContain("任务未启用");
      expect(mocks.store.schedules[0]!.enabled).toBe(false);
      expect(view.get<HTMLInputElement>(".switch input").element.checked).toBe(
        false,
      );
    },
  );
  it("已授权启用也检查并打开通知；暂停不问权限", async () => {
    mocks.store.schedules = [schedule()];
    mocks.getPermission.mockResolvedValue("granted");
    const { view } = await mounted("/tasks");
    await view.get(".switch input").setValue(true);
    await flushPromises();
    expect(mocks.getPermission).toHaveBeenCalledTimes(2);
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true, notificationEnabled: true }),
    );
    wrapper!.unmount();
    wrapper = undefined;
    mocks.store.schedules = [schedule({ enabled: true })];
    mocks.getPermission.mockClear();
    mocks.saveSchedule.mockClear();
    const reopened = await mounted("/tasks");
    await reopened.view.get(".switch input").setValue(false);
    await flushPromises();
    expect(mocks.getPermission).toHaveBeenCalledOnce();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false }),
    );
  });
  it("启用申请异常明确失败、不更改暂停状态", async () => {
    mocks.store.schedules = [schedule()];
    mocks.requestPermission.mockRejectedValue(new Error("failed"));
    const { view } = await mounted("/tasks");
    await view.get(".switch input").setValue(true);
    await flushPromises();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
    expect(view.get('[role="alert"]').text()).toContain("无法确认系统通知权限");
  });
  it("已授权列表仅展示通知状态，不再显示测试按钮", async () => {
    mocks.getPermission.mockResolvedValue("granted");
    const { view } = await mounted("/tasks");
    expect(view.get('[aria-label="消息通知"]').text()).toContain("已允许");
    expect(view.text()).not.toContain("发送测试消息");
    expect(view.text()).not.toContain("检查到期任务");
    expect(mocks.showTest).not.toHaveBeenCalled();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
  });
  it("Android 仅保留折叠的原生提醒入口，可打开通知频道设置", async () => {
    mocks.native = true;
    const { view } = await mounted("/tasks");
    expect(view.find(".notification-tip").exists()).toBe(false);
    expect(
      view.get("details.native-task-settings").attributes("open"),
    ).toBeUndefined();
    await button(view, "通知横幅设置").trigger("click");
    await flushPromises();
    expect(mocks.openSettings).toHaveBeenCalledOnce();
    expect(view.text()).toContain("系统定时");
    expect(view.text()).not.toContain("启用 Android");
    expect(view.text()).not.toContain("关闭页面、休眠或后台节流时无法保证执行");
  });
  it("编辑页测试消息用所选角色，Android提供设置入口", async () => {
    mocks.native = true;
    mocks.getPermission.mockResolvedValue("granted");
    const { view } = await mounted();
    await fill(view);
    await button(view, "发送测试消息").trigger("click");
    await flushPromises();
    expect(mocks.showTest).toHaveBeenCalledWith(
      expect.objectContaining({ senderName: "测试伙伴", avatar: "星" }),
    );
    await button(view, "系统通知设置").trigger("click");
    await flushPromises();
    expect(mocks.openSettings).toHaveBeenCalledOnce();
    expect(mocks.saveSchedule).not.toHaveBeenCalled();
  });
});
