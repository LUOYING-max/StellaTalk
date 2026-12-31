import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import App from "../src/App.vue";
import { useWorkspaceStore } from "../src/stores/workspace";

const background = vi.hoisted(() => ({
  install: vi.fn(() => vi.fn()),
  startScheduler: vi.fn(() => vi.fn()),
  cancelAll: vi.fn(),
  retire: vi.fn(async () => {}),
  nativeStatus: vi.fn(async () => ({
    supported: true,
    exactAlarmAllowed: true,
    notificationAllowed: true,
  })),
  sync: vi.fn(async () => true),
  native: false,
  platform: "web",
}));

vi.mock("@capacitor/core", async (importOriginal) => {
  const original = await importOriginal<typeof import("@capacitor/core")>();
  return {
    ...original,
    Capacitor: {
      ...original.Capacitor,
      isNativePlatform: () => background.native,
      getPlatform: () => background.platform,
    },
  };
});
vi.mock("../src/core/network/chat", () => ({
  chatRuntime: { active: {}, revision: 0 },
  cancelAll: background.cancelAll,
}));
vi.mock("../src/core/platform/background", () => ({
  installBackgroundExecution: background.install,
  retireLegacyTaskKeepalive: background.retire,
}));
vi.mock("../src/core/platform/native-tasks", () => ({
  getNativeTaskStatus: background.nativeStatus,
  isNativeTaskPlatform: () =>
    background.native && background.platform === "android",
  syncNativeTasks: background.sync,
}));
vi.mock("../src/core/scheduler", () => ({
  schedulerRuntime: { revision: 0 },
  startScheduler: background.startScheduler,
  renewScheduleRuns: vi.fn(async () => {}),
  scanDueTasks: vi.fn(async () => {}),
}));
vi.mock("../src/core/auth/session", () => ({
  authState: { status: "authenticated" },
  initializeAuth: vi.fn(async () => "authenticated"),
  logoutAccount: vi.fn(async () => {}),
}));
vi.mock("../src/core/legal/consent", () => ({
  legalConsentState: { revision: 0 },
  hasLegalConsent: () => true,
}));

let wrapper: VueWrapper | undefined;

async function mountApp() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats", component: { template: "<div />" } },
      { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
    ],
  });
  await router.push("/chats");
  await router.isReady();
  wrapper = mount(App, {
    global: {
      plugins: [router],
      stubs: { ChatListPanel: true, MobilePagePreview: true },
    },
  });
  return wrapper;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

beforeEach(() => {
  setActivePinia(createPinia());
  background.native = false;
  background.platform = "web";
  background.retire.mockResolvedValue(undefined);
  background.nativeStatus.mockResolvedValue({
    supported: true,
    exactAlarmAllowed: true,
    notificationAllowed: true,
  });
  background.sync.mockResolvedValue(true);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("application background lifecycle", () => {
  it("Android 初始化先移除旧闲置常驻服务，再同步原生消息并安装监听", async () => {
    background.native = true;
    background.platform = "android";
    const store = useWorkspaceStore();
    vi.spyOn(store, "init").mockResolvedValue(undefined);
    const refresh = vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    await mountApp();
    await flushPromises();
    expect(background.nativeStatus).toHaveBeenCalledOnce();
    expect(background.retire).toHaveBeenCalledOnce();
    expect(background.sync).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledOnce();
    expect(background.install).toHaveBeenCalledOnce();
    expect(background.retire.mock.invocationCallOrder[0]).toBeLessThan(
      background.sync.mock.invocationCallOrder[0]!,
    );
    expect(background.sync.mock.invocationCallOrder[0]).toBeLessThan(
      refresh.mock.invocationCallOrder[0]!,
    );
    expect(refresh.mock.invocationCallOrder[0]).toBeLessThan(
      background.install.mock.invocationCallOrder[0]!,
    );
  });

  it("原生同步尚未结束时不刷新 store 或安装调度器，避免旧快照覆盖 outbox", async () => {
    background.native = true;
    background.platform = "android";
    const pending = deferred<boolean>();
    background.sync.mockReturnValueOnce(pending.promise);
    const store = useWorkspaceStore();
    vi.spyOn(store, "init").mockResolvedValue(undefined);
    const refresh = vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    await mountApp();
    await flushPromises();
    expect(background.retire).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
    expect(background.install).not.toHaveBeenCalled();
    pending.resolve(true);
    await flushPromises();
    expect(refresh).toHaveBeenCalledOnce();
    expect(background.install).toHaveBeenCalledOnce();
  });

  it("原生状态查询期间卸载，迟到结果不会安装后台或调度器", async () => {
    background.native = true;
    background.platform = "android";
    const pending = deferred<{
      supported: boolean;
      exactAlarmAllowed: boolean;
      notificationAllowed: boolean;
    }>();
    background.nativeStatus.mockReturnValueOnce(pending.promise);
    const store = useWorkspaceStore();
    vi.spyOn(store, "init").mockResolvedValue(undefined);
    const refresh = vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    await mountApp();
    await flushPromises();
    wrapper?.unmount();
    wrapper = undefined;
    pending.resolve({
      supported: true,
      exactAlarmAllowed: true,
      notificationAllowed: true,
    });
    await flushPromises();
    expect(refresh).not.toHaveBeenCalled();
    expect(background.install).not.toHaveBeenCalled();
    expect(background.startScheduler).not.toHaveBeenCalled();
  });

  it("原生 outbox 同步期间卸载，完成后不刷新或安装失效页面", async () => {
    background.native = true;
    background.platform = "android";
    const pending = deferred<boolean>();
    background.sync.mockReturnValueOnce(pending.promise);
    const store = useWorkspaceStore();
    vi.spyOn(store, "init").mockResolvedValue(undefined);
    const refresh = vi.spyOn(store, "refresh").mockResolvedValue(undefined);
    await mountApp();
    await flushPromises();
    wrapper?.unmount();
    wrapper = undefined;
    pending.resolve(true);
    await flushPromises();
    expect(refresh).not.toHaveBeenCalled();
    expect(background.install).not.toHaveBeenCalled();
    expect(background.startScheduler).not.toHaveBeenCalled();
  });

  it.each([
    { native: true, platform: "android", preference: true, cancelled: false },
    { native: true, platform: "android", preference: false, cancelled: false },
    { native: false, platform: "web", preference: true, cancelled: true },
    { native: false, platform: "web", preference: false, cancelled: false },
    { native: true, platform: "ios", preference: true, cancelled: true },
  ])(
    "hidden $platform with cancellation preference=$preference cancels=$cancelled",
    async ({ native, platform, preference, cancelled }) => {
      background.native = native;
      background.platform = platform;
      const store = useWorkspaceStore();
      store.settings.cancelWhenHidden = preference;
      vi.spyOn(store, "init").mockResolvedValue(undefined);
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: "/chats", component: { template: "<div />" } },
          { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
        ],
      });
      await router.push("/chats");
      await router.isReady();
      wrapper = mount(App, {
        global: {
          plugins: [router],
          stubs: { ChatListPanel: true, MobilePagePreview: true },
        },
      });
      await flushPromises();
      vi.spyOn(document, "hidden", "get").mockReturnValue(true);
      document.dispatchEvent(new Event("visibilitychange"));
      await flushPromises();
      expect(background.cancelAll).toHaveBeenCalledTimes(cancelled ? 1 : 0);
      // Do not silently rewrite the preference shared by browser installations.
      expect(store.settings.cancelWhenHidden).toBe(preference);
    },
  );

  it("does not install background execution or restart scheduling after a late initialization", async () => {
    let finish!: () => void;
    const initialization = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const store = useWorkspaceStore();
    vi.spyOn(store, "init").mockReturnValue(initialization);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: "/chats", component: { template: "<div />" } },
        { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
      ],
    });
    await router.push("/chats");
    await router.isReady();
    wrapper = mount(App, {
      global: {
        plugins: [router],
        stubs: { ChatListPanel: true, MobilePagePreview: true },
      },
    });
    wrapper.unmount();
    wrapper = undefined;
    finish();
    await flushPromises();
    expect(background.install).not.toHaveBeenCalled();
    expect(background.startScheduler).not.toHaveBeenCalled();
  });
});
