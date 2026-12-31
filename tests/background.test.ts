import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import BackgroundExecutionSettings from "../src/components/BackgroundExecutionSettings.vue";
import { db } from "../src/data/db";
import {
  backgroundRuntime,
  disableBackgroundExecution,
  enableBackgroundExecution,
  installBackgroundExecution,
  openBackgroundAppSettings,
  openBackgroundBatterySettings,
  prepareChatBackground,
  refreshBackgroundStatus,
  retireLegacyTaskKeepalive,
  type BackgroundExecutionStatus,
} from "../src/core/platform/background";

const mocks = vi.hoisted(() => ({
  native: true,
  platform: "android",
  getStatus: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  acknowledge: vi.fn(),
  openBatterySettings: vi.fn(),
  openAppSettings: vi.fn(),
  addListener: vi.fn(),
  remove: vi.fn(),
  getPermission: vi.fn(),
  requestPermission: vi.fn(),
  notify: vi.fn(),
  settings: { cancelWhenHidden: true },
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: {
    isNativePlatform: () => mocks.native,
    getPlatform: () => mocks.platform,
  },
  registerPlugin: (name: string) => {
    if (name !== "BackgroundExecution") throw new Error("unexpected plugin");
    return mocks;
  },
}));
vi.mock("../src/core/platform/notifications", () => ({
  getSystemNotificationPermission: mocks.getPermission,
  requestSystemNotificationPermission: mocks.requestPermission,
}));
vi.mock("../src/stores/workspace", () => ({
  useWorkspaceStore: () => ({ settings: mocks.settings, notify: mocks.notify }),
}));

function status(
  changes: Partial<BackgroundExecutionStatus> = {},
): BackgroundExecutionStatus {
  return {
    supported: true,
    enabled: false,
    running: false,
    batteryOptimizationsIgnored: false,
    notificationAllowed: true,
    lastHeartbeatAt: 0,
    ...changes,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let current: BackgroundExecutionStatus;
let wrapper: VueWrapper | undefined;
let dispose: (() => void) | undefined;
let tick: ((event: { timestamp: number }) => void) | undefined;
let stateChanged: ((value: BackgroundExecutionStatus) => void) | undefined;

beforeEach(async () => {
  await db.settings.clear();
  vi.resetAllMocks();
  mocks.native = true;
  mocks.platform = "android";
  mocks.settings.cancelWhenHidden = true;
  current = status();
  tick = undefined;
  stateChanged = undefined;
  Object.assign(
    backgroundRuntime,
    status({ supported: false, notificationAllowed: false }),
    {
      busy: false,
      error: "",
      lastStopReason: undefined,
    },
  );
  mocks.getStatus.mockImplementation(async () => ({ ...current }));
  mocks.start.mockImplementation(async () => {
    current = status({ enabled: true, running: true });
    return current;
  });
  mocks.stop.mockImplementation(async () => {
    current = status({ lastStopReason: "user_stopped" });
    return current;
  });
  mocks.acknowledge.mockImplementation(async () => ({ ...current }));
  mocks.openBatterySettings.mockResolvedValue({ opened: true });
  mocks.openAppSettings.mockResolvedValue({ opened: true });
  mocks.remove.mockResolvedValue(undefined);
  mocks.addListener.mockImplementation(
    async (event: string, listener: typeof tick | typeof stateChanged) => {
      if (event === "tick") tick = listener as typeof tick;
      else stateChanged = listener as typeof stateChanged;
      return { remove: mocks.remove };
    },
  );
  mocks.getPermission.mockResolvedValue("granted");
  mocks.requestPermission.mockResolvedValue("granted");
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
});

afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  dispose?.();
  dispose = undefined;
  await flushPromises();
  vi.restoreAllMocks();
});

describe("Android 后台运行适配", () => {
  it("首次迁移只停止一次旧定时任务常驻服务", async () => {
    current = status({ enabled: true, running: true });
    await retireLegacyTaskKeepalive(() => true);
    await retireLegacyTaskKeepalive(() => true);
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(
      (await db.settings.get("native-tasks:legacy-keepalive-retired:v1"))
        ?.value,
    ).toBe(true);
    expect(backgroundRuntime.enabled).toBe(false);
  });

  it("活跃聊天不迁移或停止服务，聊天完成后再迁移", async () => {
    current = status({ enabled: true, running: true });
    await retireLegacyTaskKeepalive(() => false);
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(
      await db.settings.get("native-tasks:legacy-keepalive-retired:v1"),
    ).toBeUndefined();
    await retireLegacyTaskKeepalive(() => true);
    expect(mocks.stop).toHaveBeenCalledOnce();
  });

  it("用户手动启用新的后台支持后不被旧服务迁移撤销", async () => {
    await enableBackgroundExecution();
    await retireLegacyTaskKeepalive(() => true);
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(backgroundRuntime.enabled).toBe(true);
    expect(backgroundRuntime.running).toBe(true);
  });

  it("迁移读取状态期间聊天开始，不停止正在使用的后台服务", async () => {
    current = status({ enabled: true, running: true });
    const reading = deferred<BackgroundExecutionStatus>();
    mocks.getStatus.mockReturnValueOnce(reading.promise);
    let idle = true;
    const retiring = retireLegacyTaskKeepalive(() => idle);
    await flushPromises();
    idle = false;
    reading.resolve(current);
    await retiring;
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(
      await db.settings.get("native-tasks:legacy-keepalive-retired:v1"),
    ).toBeUndefined();
  });
  it("网页 unsupported，全部操作不调用原生或申请权限", async () => {
    mocks.native = false;
    mocks.platform = "web";
    expect((await refreshBackgroundStatus()).supported).toBe(false);
    expect((await enableBackgroundExecution()).running).toBe(false);
    expect((await disableBackgroundExecution()).running).toBe(false);
    expect(await openBackgroundBatterySettings()).toBe(false);
    expect(await openBackgroundAppSettings()).toBe(false);
    await expect(prepareChatBackground()).resolves.toBeUndefined();
    dispose = installBackgroundExecution(vi.fn());
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(mocks.addListener).not.toHaveBeenCalled();
    expect(mocks.getPermission).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it.each(["denied", "default", "unsupported"])(
    "通知仍为 %s 时不启动服务",
    async (permission) => {
      mocks.getPermission.mockResolvedValue("default");
      mocks.requestPermission.mockResolvedValue(permission);
      await expect(enableBackgroundExecution()).rejects.toThrow(
        "未获系统通知权限",
      );
      expect(mocks.start).not.toHaveBeenCalled();
      expect(backgroundRuntime.running).toBe(false);
      expect(backgroundRuntime.busy).toBe(false);
    },
  );

  it("显式启用后回读真实运行状态，已经授权不重复申请", async () => {
    const value = await enableBackgroundExecution();
    expect(value.running).toBe(true);
    expect(backgroundRuntime.running).toBe(true);
    expect(mocks.start).toHaveBeenCalledWith();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
    expect(mocks.start.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getStatus.mock.invocationCallOrder[0]!,
    );
  });

  it("start 返回成功但回读没有运行时不能报启用成功", async () => {
    mocks.start.mockResolvedValue(status({ enabled: true }));
    await expect(enableBackgroundExecution()).rejects.toThrow("尚未启动");
    expect(backgroundRuntime.running).toBe(false);
    expect(backgroundRuntime.busy).toBe(false);
  });

  it("停用只调用原生停止和回读，不改变聊天偏好", async () => {
    current = status({ enabled: true, running: true });
    await refreshBackgroundStatus();
    expect((await disableBackgroundExecution()).running).toBe(false);
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(backgroundRuntime.enabled).toBe(false);
    expect(mocks.settings.cancelWhenHidden).toBe(true);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("tick 先确认心跳，长回调不会阻塞后续 tick，时间戳原样透传", async () => {
    current = status({ enabled: true, running: true });
    const firstAck = deferred<BackgroundExecutionStatus>();
    const work = deferred<void>();
    const onTick = vi.fn(() => work.promise);
    dispose = installBackgroundExecution(onTick);
    await flushPromises();
    mocks.acknowledge.mockReturnValueOnce(firstAck.promise);
    tick?.({ timestamp: 100 });
    expect(mocks.acknowledge).toHaveBeenCalledWith({ timestamp: 100 });
    expect(onTick).not.toHaveBeenCalled();
    firstAck.resolve(current);
    await flushPromises();
    expect(onTick).toHaveBeenCalledOnce();
    tick?.({ timestamp: 200 });
    await flushPromises();
    expect(onTick).toHaveBeenCalledTimes(2);
    tick?.({ timestamp: 200 });
    await flushPromises();
    expect(onTick).toHaveBeenCalledTimes(2);
    work.resolve();
  });

  it("卸载后晚到的事件和心跳完成不执行扫描或恢复状态", async () => {
    current = status({ enabled: true, running: true });
    const ack = deferred<BackgroundExecutionStatus>();
    const onTick = vi.fn();
    dispose = installBackgroundExecution(onTick);
    await flushPromises();
    mocks.acknowledge.mockReturnValueOnce(ack.promise);
    tick?.({ timestamp: 100 });
    dispose();
    ack.resolve(status());
    tick?.({ timestamp: 200 });
    stateChanged?.(status());
    await flushPromises();
    expect(onTick).not.toHaveBeenCalled();
    expect(backgroundRuntime.running).toBe(true);
    expect(mocks.acknowledge).toHaveBeenCalledOnce();
    expect(mocks.remove).toHaveBeenCalledTimes(2);
  });

  it("首次安装只恢复已开启且已授权的状态，不自动弹权限", async () => {
    current = status({ enabled: true });
    dispose = installBackgroundExecution(vi.fn());
    await flushPromises();
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(backgroundRuntime.running).toBe(true);
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it("首次恢复权限被拒绝时不申请也不启动", async () => {
    current = status({ enabled: true });
    mocks.getPermission.mockResolvedValue("denied");
    dispose = installBackgroundExecution(vi.fn());
    await flushPromises();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it("手动聊天恢复已开启且已授权服务，并合并同时到来的恢复检查", async () => {
    current = status({ enabled: true });
    const permission = deferred<string>();
    mocks.getPermission.mockReturnValue(permission.promise);
    const first = prepareChatBackground();
    const second = prepareChatBackground();
    await flushPromises();
    expect(mocks.getStatus).toHaveBeenCalledOnce();
    expect(mocks.getPermission).toHaveBeenCalledOnce();
    permission.resolve("granted");
    await Promise.all([first, second]);
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(mocks.start).toHaveBeenCalledWith({ resumeOnly: true });
    expect(backgroundRuntime.running).toBe(true);
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it("原生执行恢复前已被停止时回读关闭状态，不虚报后台运行", async () => {
    current = status({ enabled: true });
    mocks.start.mockImplementationOnce(async (options) => {
      expect(options).toEqual({ resumeOnly: true });
      // Notification Stop can execute on Android before this queued resume call.
      current = status({ lastStopReason: "user_stopped" });
      return current;
    });
    await expect(prepareChatBackground()).resolves.toBeUndefined();
    expect(backgroundRuntime.enabled).toBe(false);
    expect(backgroundRuntime.running).toBe(false);
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it.each([
    { enabled: false, running: false },
    { enabled: true, running: true },
    { enabled: true, running: false, notificationAllowed: false },
    { enabled: true, running: false, supported: false },
  ])("手动聊天不改变无需或不允许恢复的状态 %j", async (changes) => {
    current = status(changes);
    await expect(prepareChatBackground()).resolves.toBeUndefined();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.getPermission).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it("手动聊天检查到通知拒绝时不索权、不启动也不抛错", async () => {
    current = status({ enabled: true });
    mocks.getPermission.mockResolvedValue("denied");
    await expect(prepareChatBackground()).resolves.toBeUndefined();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it.each(["read", "permission", "start"])(
    "手动聊天的 %s 后台检查失败不会中断正常聊天",
    async (phase) => {
      current = status({ enabled: true });
      const failure = new Error("后台暂时不可用");
      if (phase === "read") mocks.getStatus.mockRejectedValueOnce(failure);
      if (phase === "permission")
        mocks.getPermission.mockRejectedValueOnce(failure);
      if (phase === "start") mocks.start.mockRejectedValueOnce(failure);
      await expect(prepareChatBackground()).resolves.toBeUndefined();
      expect(mocks.requestPermission).not.toHaveBeenCalled();
      expect(backgroundRuntime.error).toContain("后台暂时不可用");
    },
  );

  it("手动聊天恢复期间显式停用不会被迟到权限重新开启", async () => {
    current = status({ enabled: true });
    const permission = deferred<string>();
    mocks.getPermission.mockReturnValue(permission.promise);
    const pending = prepareChatBackground();
    await flushPromises();
    await disableBackgroundExecution();
    permission.resolve("granted");
    await pending;
    expect(mocks.start).not.toHaveBeenCalled();
    expect(backgroundRuntime.enabled).toBe(false);
  });

  it("手动聊天恢复读取期间原生停止事件不会被旧读取覆盖或重启", async () => {
    dispose = installBackgroundExecution(vi.fn());
    await flushPromises();
    const stale = deferred<BackgroundExecutionStatus>();
    mocks.getStatus.mockReturnValueOnce(stale.promise);
    const pending = prepareChatBackground();
    current = status({ lastStopReason: "user_stopped" });
    stateChanged?.(current);
    stale.resolve(status({ enabled: true }));
    await pending;
    expect(mocks.start).not.toHaveBeenCalled();
    expect(backgroundRuntime.enabled).toBe(false);
    expect(mocks.getPermission).not.toHaveBeenCalled();
  });

  it("权限检查期间安装器卸载后，不启动迟到的后台恢复", async () => {
    current = status({ enabled: true });
    const permission = deferred<string>();
    mocks.getPermission.mockReturnValue(permission.promise);
    dispose = installBackgroundExecution(vi.fn());
    await flushPromises();
    dispose();
    permission.resolve("granted");
    await flushPromises();
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("隐藏页面或显式设置操作忙碌时不准备后台", async () => {
    current = status({ enabled: true });
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await prepareChatBackground();
    expect(mocks.getStatus).not.toHaveBeenCalled();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    backgroundRuntime.busy = true;
    await prepareChatBackground();
    expect(mocks.getStatus).not.toHaveBeenCalled();
  });

  it("前台 focus 和 visibility 会恢复已同意服务，并合并同时发生的事件", async () => {
    dispose = installBackgroundExecution(vi.fn());
    await flushPromises();
    current = status({ enabled: true });
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    await flushPromises();
    expect(mocks.start).toHaveBeenCalledOnce();
    expect(backgroundRuntime.running).toBe(true);
    expect(mocks.requestPermission).not.toHaveBeenCalled();
  });

  it("恢复检查期间原生停止事件不会被迟到授权结果重新开启", async () => {
    current = status({ enabled: true });
    const permission = deferred<string>();
    mocks.getPermission.mockReturnValue(permission.promise);
    dispose = installBackgroundExecution(vi.fn());
    await flushPromises();
    stateChanged?.(status({ lastStopReason: "user_stopped" }));
    permission.resolve("granted");
    await flushPromises();
    expect(mocks.start).not.toHaveBeenCalled();
    expect(backgroundRuntime.enabled).toBe(false);
  });

  it("前台刷新不被更早发起的状态读取覆盖，卸载移除恢复监听", async () => {
    dispose = installBackgroundExecution(vi.fn());
    await flushPromises();
    const stale = deferred<BackgroundExecutionStatus>();
    mocks.getStatus.mockReturnValueOnce(stale.promise);
    window.dispatchEvent(new Event("focus"));
    stateChanged?.(status({ enabled: true, running: true }));
    stale.resolve(status());
    await flushPromises();
    expect(backgroundRuntime.running).toBe(true);
    dispose();
    const reads = mocks.getStatus.mock.calls.length;
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(mocks.getStatus).toHaveBeenCalledTimes(reads);
  });
});

describe("后台运行设置卡", () => {
  it("网页显示不支持，开关禁用", async () => {
    mocks.native = false;
    mocks.platform = "web";
    wrapper = mount(BackgroundExecutionSettings);
    await flushPromises();
    expect(wrapper.text()).toContain("仅 Android 安装版支持");
    expect(
      wrapper.get<HTMLInputElement>("#background-execution-enabled").element
        .disabled,
    ).toBe(true);
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("拒绝通知后开关保持关闭，并保留停止生成偏好", async () => {
    mocks.getPermission.mockResolvedValue("default");
    mocks.requestPermission.mockResolvedValue("denied");
    wrapper = mount(BackgroundExecutionSettings);
    await flushPromises();
    expect(wrapper.text()).toContain(
      "Android 安装版切到后台不会主动取消 AI 回复",
    );
    const input = wrapper.get<HTMLInputElement>(
      "#background-execution-enabled",
    );
    await input.setValue(true);
    // The migration marker is an actual IndexedDB transaction, beyond one microtask flush.
    await vi.waitFor(() => expect(mocks.notify).toHaveBeenCalled());
    expect(input.element.checked).toBe(false);
    expect(mocks.start).not.toHaveBeenCalled();
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.stringContaining("未获系统通知权限"),
      "error",
    );
    expect(mocks.settings.cancelWhenHidden).toBe(true);
  });

  it("原生启停后按 running 反映开关，明确说明停用不取消聊天和任务", async () => {
    wrapper = mount(BackgroundExecutionSettings);
    await flushPromises();
    const input = wrapper.get<HTMLInputElement>(
      "#background-execution-enabled",
    );
    await input.setValue(true);
    await vi.waitFor(() => expect(input.element.checked).toBe(true));
    expect(input.element.checked).toBe(true);
    await input.setValue(false);
    await flushPromises();
    expect(input.element.checked).toBe(false);
    expect(mocks.stop).toHaveBeenCalledOnce();
    expect(wrapper.text()).toContain(
      "停止聊天保活不会删除或暂停系统定时任务，也不会取消当前正常聊天",
    );
  });

  it("已开启但系统停止时开关不虚报运行并显示中文原因", async () => {
    current = status({ enabled: true, lastStopReason: "heartbeat_timeout" });
    wrapper = mount(BackgroundExecutionSettings);
    await flushPromises();
    expect(
      wrapper.get<HTMLInputElement>("#background-execution-enabled").element
        .checked,
    ).toBe(false);
    expect(wrapper.text()).toContain("后台心跳已中断");
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it("滑动预览不读取原生状态或触发权限与服务", async () => {
    wrapper = mount(BackgroundExecutionSettings, {
      global: { provide: { "stellatalk:swipe-preview": true } },
    });
    await flushPromises();
    expect(mocks.getStatus).not.toHaveBeenCalled();
    expect(mocks.getPermission).not.toHaveBeenCalled();
    expect(mocks.start).not.toHaveBeenCalled();
  });
});
