import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import NativeTaskSettings from "../src/components/NativeTaskSettings.vue";
import type { NativeTaskStatus } from "../src/core/platform/native-tasks";
import type { TaskNotificationStatus } from "../src/core/platform/notifications";

const mocks = vi.hoisted(() => ({
  supported: true,
  getNativeStatus: vi.fn(),
  getNotificationStatus: vi.fn(),
  ensurePermission: vi.fn(),
  sync: vi.fn(),
  openSettings: vi.fn(),
  openBatterySettings: vi.fn(),
  openAppSettings: vi.fn(),
  startBackground: vi.fn(),
  refresh: vi.fn(),
  notify: vi.fn(),
}));

vi.mock("../src/core/platform/native-tasks", () => ({
  isNativeTaskPlatform: () => mocks.supported,
  getNativeTaskStatus: mocks.getNativeStatus,
  ensureNativeTaskPermission: mocks.ensurePermission,
  syncNativeTasks: mocks.sync,
}));
vi.mock("../src/core/platform/notifications", () => ({
  getTaskNotificationStatus: mocks.getNotificationStatus,
  openTaskNotificationSettings: mocks.openSettings,
}));
vi.mock("../src/core/platform/background", () => ({
  openBackgroundBatterySettings: mocks.openBatterySettings,
  openBackgroundAppSettings: mocks.openAppSettings,
  enableBackgroundExecution: mocks.startBackground,
}));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => ({ refresh: mocks.refresh, notify: mocks.notify }),
}));

const nativeStatus: NativeTaskStatus = {
  supported: true,
  exactAlarmAllowed: true,
  notificationAllowed: true,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

let wrapper: VueWrapper | undefined;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.supported = true;
  mocks.getNativeStatus.mockResolvedValue({ ...nativeStatus });
  mocks.getNotificationStatus.mockResolvedValue({
    permission: "granted",
    headsUpEnabled: true,
  });
  mocks.ensurePermission.mockResolvedValue(true);
  mocks.sync.mockResolvedValue(true);
  mocks.openSettings.mockResolvedValue(true);
  mocks.openBatterySettings.mockResolvedValue(true);
  mocks.openAppSettings.mockResolvedValue(true);
  mocks.refresh.mockResolvedValue(undefined);
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
});

async function mounted(preview = false) {
  wrapper = mount(NativeTaskSettings, {
    global: { provide: { "stellatalk:swipe-preview": preview } },
  });
  await flushPromises();
  return wrapper;
}

function button(view: VueWrapper, label: string) {
  const result = view.findAll("button").find((item) => item.text() === label);
  expect(result).toBeDefined();
  return result!;
}

describe("系统定时提醒设置", () => {
  it("默认收起提醒设置，移除教学文案及重复按钮", async () => {
    const view = await mounted();
    const settings = view.get<HTMLDetailsElement>(
      "details.native-task-settings",
    );
    expect(settings.element.open).toBe(false);
    expect(view.findAll("details")).toHaveLength(1);
    expect(view.get("summary").text()).toContain("系统定时提醒");
    expect(view.get("summary").text()).toContain("已就绪");
    expect(view.findAll("button").map((control) => control.text())).toEqual([
      "重新登记任务",
      "应用后台设置",
      "通知横幅设置",
    ]);
    expect(view.text()).not.toContain("OPPO / ColorOS");
    expect(view.text()).not.toContain("锁屏后由系统按计划");
    expect(view.text()).not.toContain("执行记录与系统限制");
    expect(view.text()).not.toContain("电池优化设置");
    expect(view.text()).not.toContain("刷新状态");
  });

  it.each([true, false])(
    "应用后台设置打开结果 %s 不启保活、不授权或登记任务",
    async (opened) => {
      mocks.openAppSettings.mockResolvedValue(opened);
      const view = await mounted();
      await button(view, "应用后台设置").trigger("click");
      await flushPromises();
      expect(mocks.openAppSettings).toHaveBeenCalledOnce();
      expect(mocks.openBatterySettings).not.toHaveBeenCalled();
      expect(mocks.ensurePermission).not.toHaveBeenCalled();
      expect(mocks.sync).not.toHaveBeenCalled();
      expect(mocks.startBackground).not.toHaveBeenCalled();
      expect(mocks.notify).not.toHaveBeenCalled();
      if (!opened)
        expect(view.get('[role="alert"]').text()).toContain(
          "无法打开应用后台设置",
        );
    },
  );

  it("应用设置打开期间阻止重复操作，返回后可刷新状态", async () => {
    const opening = deferred<boolean>();
    mocks.openAppSettings.mockReturnValueOnce(opening.promise);
    const view = await mounted();
    await button(view, "应用后台设置").trigger("click");
    for (const control of view.findAll("button"))
      expect(control.attributes("disabled")).toBeDefined();
    await button(view, "应用后台设置").trigger("click");
    expect(mocks.openAppSettings).toHaveBeenCalledOnce();
    opening.resolve(true);
    await flushPromises();
    expect(button(view, "应用后台设置").attributes("disabled")).toBeUndefined();
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(mocks.getNativeStatus).toHaveBeenCalledTimes(2);
    expect(mocks.sync).not.toHaveBeenCalled();
    expect(mocks.startBackground).not.toHaveBeenCalled();
  });

  it("卸载后应用设置迟到失败不显示错误或提示", async () => {
    const opening = deferred<boolean>();
    mocks.openAppSettings.mockReturnValueOnce(opening.promise);
    const view = await mounted();
    const state = view.vm as unknown as { error: string };
    await button(view, "应用后台设置").trigger("click");
    view.unmount();
    wrapper = undefined;
    opening.resolve(false);
    await flushPromises();
    expect(state.error).toBe("");
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.startBackground).not.toHaveBeenCalled();
  });

  it.each([
    {
      scheduleMode: "alarmClock" as const,
      batteryOptimizationExempt: true,
      modeLabel: "系统闹钟提醒",
      batteryLabel: "已豁免",
    },
    {
      scheduleMode: "exactAllowWhileIdle" as const,
      batteryOptimizationExempt: false,
      modeLabel: "标准定时提醒",
      batteryLabel: "未豁免",
    },
  ])("展开内容保留真实 $modeLabel 与 $batteryLabel 状态", async (result) => {
    mocks.getNativeStatus.mockResolvedValue({
      ...nativeStatus,
      scheduleMode: result.scheduleMode,
      batteryOptimizationExempt: result.batteryOptimizationExempt,
    });
    const view = await mounted();
    const diagnostic = view.get('[aria-label="后台执行记录"]');
    expect(diagnostic.text()).toContain(result.modeLabel);
    expect(diagnostic.text()).toContain(result.batteryLabel);
    expect(view.text()).not.toContain("厂商的自启动和后台限制仍需检查");
    expect(view.get<HTMLDetailsElement>("details").element.open).toBe(false);
  });

  it("老安装包未提供提醒方式与电池优化状态时保留未知，不阻断登记", async () => {
    const view = await mounted();
    const diagnostic = view.get('[aria-label="后台执行记录"]');
    expect(diagnostic.text().match(/待确认/g)).toHaveLength(2);
    await button(view, "重新登记任务").trigger("click");
    await flushPromises();
    expect(mocks.ensurePermission).toHaveBeenCalledOnce();
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.notify).toHaveBeenCalledWith(
      "系统定时任务已登记。",
      "success",
    );
  });

  it("未豁免电池优化也可登记任务，不新增授权门禁", async () => {
    mocks.getNativeStatus.mockResolvedValue({
      ...nativeStatus,
      scheduleMode: "alarmClock",
      batteryOptimizationExempt: false,
    });
    const view = await mounted();
    await button(view, "重新登记任务").trigger("click");
    await flushPromises();
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.openBatterySettings).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith(
      "系统定时任务已登记。",
      "success",
    );
  });

  it("显示真实执行阶段及通知投递时间，不能将后台错误误报为已就绪", async () => {
    mocks.getNativeStatus.mockResolvedValue({
      ...nativeStatus,
      pendingTasks: 2,
      running: true,
      lastError: "NOTIFICATION_DELIVERY_FAILED",
      lastErrorAt: 1700000005000,
      lastAlarmAt: 1700000000000,
      lastStartedAt: 1700000001000,
      lastCompletedAt: 1700000002000,
      lastNotificationAt: 1700000003000,
    });
    const view = await mounted();
    expect(view.get<HTMLDetailsElement>("details").element.open).toBe(false);
    expect(view.get('[role="status"]').text()).toBe("运行需要检查");
    expect(view.get('[role="alert"]').text()).toContain(
      "本次任务的系统通知未能投递",
    );
    const diagnostic = view.get('[aria-label="后台执行记录"]');
    expect(diagnostic.text()).toContain("2 项");
    expect(diagnostic.text()).toContain("正在后台执行");
    expect(diagnostic.text()).toContain("最近到点唤醒");
    expect(diagnostic.text()).toContain("最近通知投递");
    expect(diagnostic.text()).not.toContain("尚无记录");
  });

  it("没有原生执行时间时显示尚无记录，不将权限就绪当成已执行", async () => {
    const view = await mounted();
    const diagnostic = view.get('[aria-label="后台执行记录"]');
    expect(diagnostic.text().match(/尚无记录/g)).toHaveLength(4);
  });

  it.each([
    ["RECOVERY_SCHEDULE_FAILED", "系统未能登记任务恢复闹钟"],
    ["RESCHEDULE_FAILED", "系统未能登记后续任务闹钟"],
    ["MISSED", "系统唤醒任务时已超过计划时间"],
    ["CREDENTIAL_LOCKED", "本机凭据无法恢复"],
    ["CONFIGURATION", "AI 连接配置不完整"],
    ["INVALID_URL", "HTTPS 服务地址"],
    ["AUTH", "AI 服务拒绝了当前 API Key"],
    ["MODEL_NOT_FOUND", "模型不可用或尚未开通"],
    ["RATE_LIMIT", "请求过于频繁或额度不足"],
    ["TIMEOUT", "后台 AI 请求超时"],
    ["CANCELLED", "本次后台任务已停止"],
    ["CONTEXT_LENGTH", "任务上下文过长"],
    ["EMPTY_RESPONSE", "没有返回回复正文"],
    ["INVALID_RESPONSE", "无法识别的响应"],
    ["RESPONSE_TOO_LARGE", "AI 服务响应过大"],
    ["NETWORK", "后台任务无法连接 AI 服务"],
    ["PROVIDER", "AI 服务返回错误"],
    ["WORKER_DESTROYED", "后台执行服务已被系统终止"],
  ])("原生实际失败码 %s 显示对应原因", async (lastError, message) => {
    mocks.getNativeStatus.mockResolvedValue({ ...nativeStatus, lastError });
    const view = await mounted();
    expect(view.get('[role="status"]').text()).toBe("运行需要检查");
    expect(view.get('[role="alert"]').text()).toContain(message);
    expect(view.text()).not.toContain("系统记录了后台执行异常");
  });

  it("系统未能启动任务时显示具体原因，后续普通刷新不自行清掉错误", async () => {
    mocks.getNativeStatus.mockResolvedValue({
      ...nativeStatus,
      lastError: "TASK_START_FAILED",
    });
    const view = await mounted();
    expect(view.get('[role="alert"]').text()).toContain(
      "系统未能启动后台执行服务",
    );
    window.dispatchEvent(new Event("focus"));
    await flushPromises();
    expect(view.get('[role="status"]').text()).toBe("运行需要检查");
    expect(view.get('[role="alert"]').text()).toContain("自启动和后台运行限制");
  });

  it.each([
    { headsUpEnabled: false, label: "横幅未开启" },
    { headsUpEnabled: true, label: "已就绪" },
    { headsUpEnabled: undefined, label: "待确认横幅" },
  ])("横幅状态 $headsUpEnabled 显示为 $label", async (result) => {
    mocks.getNotificationStatus.mockResolvedValue({
      permission: "granted",
      ...(result.headsUpEnabled !== undefined
        ? { headsUpEnabled: result.headsUpEnabled }
        : {}),
    });
    const view = await mounted();
    expect(view.get('[role="status"]').text()).toBe(result.label);
    expect(mocks.getNativeStatus).toHaveBeenCalledOnce();
    expect(mocks.getNotificationStatus).toHaveBeenCalledOnce();
    if (result.headsUpEnabled === false) {
      expect(view.get('[role="alert"]').text()).toBe("聊天消息横幅未开启。");
    } else if (result.headsUpEnabled === undefined) {
      expect(view.text()).toContain("横幅状态待确认。");
    } else {
      expect(view.find('[role="alert"]').exists()).toBe(false);
      expect(view.text()).not.toContain("横幅状态待确认。");
    }
  });

  it("通知或闹钟未获授权时，不将可用横幅误报为已就绪", async () => {
    mocks.getNativeStatus.mockResolvedValue({
      ...nativeStatus,
      exactAlarmAllowed: false,
    });
    const view = await mounted();
    expect(view.get('[role="status"]').text()).toBe("需要授权");
    expect(view.text()).toContain("闹钟和提醒：未允许");
  });

  it("点击通知横幅设置打开系统通知设置，不申请权限或重新登记任务", async () => {
    const view = await mounted();
    await button(view, "通知横幅设置").trigger("click");
    await flushPromises();
    expect(mocks.openSettings).toHaveBeenCalledOnce();
    expect(mocks.ensurePermission).not.toHaveBeenCalled();
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it.each(["focus", "visibilitychange"] as const)(
    "%s 返回页面后重新读取横幅和闹钟状态",
    async (event) => {
      mocks.getNotificationStatus.mockResolvedValueOnce({
        permission: "granted",
        headsUpEnabled: false,
      });
      const view = await mounted();
      expect(view.get('[role="status"]').text()).toBe("横幅未开启");
      if (event === "focus") window.dispatchEvent(new Event(event));
      else document.dispatchEvent(new Event(event));
      await flushPromises();
      expect(mocks.getNativeStatus).toHaveBeenCalledTimes(2);
      expect(mocks.getNotificationStatus).toHaveBeenCalledTimes(2);
      expect(view.get('[role="status"]').text()).toBe("已就绪");
    },
  );

  it("后台 visibilitychange 不刷新，卸载后移除恢复监听", async () => {
    const view = await mounted();
    vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(mocks.getNativeStatus).toHaveBeenCalledOnce();
    view.unmount();
    wrapper = undefined;
    vi.spyOn(document, "hidden", "get").mockReturnValue(false);
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(mocks.getNativeStatus).toHaveBeenCalledOnce();
    expect(mocks.getNotificationStatus).toHaveBeenCalledOnce();
  });

  it.each(["resolve", "reject"] as const)(
    "卸载后迟到的状态读取 %s 不更新组件状态或提示",
    async (outcome) => {
      const pending = deferred<NativeTaskStatus>();
      mocks.getNativeStatus.mockReturnValueOnce(pending.promise);
      const view = await mounted();
      const state = view.vm as unknown as {
        status?: NativeTaskStatus;
        notificationStatus?: TaskNotificationStatus;
        error: string;
      };
      expect(state.status).toBeUndefined();
      expect(state.notificationStatus).toBeUndefined();
      view.unmount();
      wrapper = undefined;
      if (outcome === "resolve") pending.resolve({ ...nativeStatus });
      else pending.reject(new Error("迟到的状态错误"));
      await flushPromises();
      expect(state.status).toBeUndefined();
      expect(state.notificationStatus).toBeUndefined();
      expect(state.error).toBe("");
      expect(mocks.notify).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
    },
  );

  it("滑动预览不读取原生状态、不打开设置、不请求授权或同步任务", async () => {
    const view = await mounted(true);
    for (const control of view.findAll("button")) {
      expect(control.attributes("disabled")).toBeDefined();
      await control.trigger("click");
    }
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    for (const operation of [
      mocks.getNativeStatus,
      mocks.getNotificationStatus,
      mocks.openSettings,
      mocks.openBatterySettings,
      mocks.openAppSettings,
      mocks.startBackground,
      mocks.ensurePermission,
      mocks.sync,
      mocks.refresh,
      mocks.notify,
    ])
      expect(operation).not.toHaveBeenCalled();
  });
});
