import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter } from "vue-router";
import App from "../src/App.vue";
import { authState, logoutAccount } from "../src/core/auth/session";
import { useWorkspaceStore } from "../src/stores/workspace";

const lifecycle = vi.hoisted(() => ({
  native: false,
  selectedAccount: "account-a" as string | undefined,
  events: [] as string[],
  momentStops: [] as ReturnType<typeof vi.fn>[],
  proactiveStops: [] as ReturnType<typeof vi.fn>[],
  restore: vi.fn(),
  lock: vi.fn(),
  cancelAll: vi.fn(),
  activate: vi.fn(),
  syncProfile: vi.fn(),
  notify: vi.fn(),
  nativeStatus: vi.fn(),
  syncNative: vi.fn(),
  drainNative: vi.fn(),
  clearNative: vi.fn(),
  startScheduler: vi.fn(() => vi.fn()),
  startDailyMemory: vi.fn(() => vi.fn()),
  installBackground: vi.fn(() => vi.fn()),
  startMoments: vi.fn(),
  startProactive: vi.fn(),
}));

vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  const state = reactive({
    status: "authenticated",
    accessToken: "session-a",
    user: { id: "account-a", username: "user-a", displayName: "User A" },
  });
  return {
    authState: state,
    initializeAuth: vi.fn(async () => state.status),
    logoutAccount: vi.fn(),
  };
});
vi.mock("../src/stores/workspace", async () => {
  const { reactive } = await import("vue");
  const store = reactive({
    ready: true,
    storageError: "",
    toast: { message: "", type: "success" },
    settings: {
      theme: "light",
      appTitle: "樱绊",
      userName: "测试账号",
      userAvatar: "",
      userSignature: "",
      cancelWhenHidden: false,
    },
    activateAccount: lifecycle.activate,
    syncAccountProfile: lifecycle.syncProfile,
    notify: lifecycle.notify,
    refresh: vi.fn(async () => {}),
    init: vi.fn(async () => {}),
    setSettings: vi.fn(async () => {}),
  });
  return { useWorkspaceStore: () => store };
});
vi.mock("../src/data/db", async (original) => ({
  ...(await original<typeof import("../src/data/db")>()),
  activeAccountId: () => lifecycle.selectedAccount,
}));
vi.mock("../src/core/legal/consent", () => ({
  legalConsentState: { revision: 0 },
  hasLegalConsent: () => true,
}));
vi.mock("../src/core/security/credentials", () => ({
  credentials: { restore: lifecycle.restore, lock: lifecycle.lock },
}));
vi.mock("../src/core/network/chat", () => ({
  chatRuntime: { active: {}, revision: 0 },
  cancelAll: lifecycle.cancelAll,
}));
vi.mock("../src/core/scheduler", () => ({
  schedulerRuntime: { revision: 0 },
  startScheduler: lifecycle.startScheduler,
  renewScheduleRuns: vi.fn(async () => {}),
  scanDueTasks: vi.fn(async () => {}),
}));
vi.mock("../src/core/memory/daily", () => ({
  startDailyMemoryService: lifecycle.startDailyMemory,
  scanDailyMemories: vi.fn(async () => {}),
}));
vi.mock("../src/core/platform/background", () => ({
  installBackgroundExecution: lifecycle.installBackground,
  retireLegacyTaskKeepalive: vi.fn(async () => {}),
}));
vi.mock("../src/core/platform/native-tasks", () => ({
  isNativeTaskPlatform: () => lifecycle.native,
  getNativeTaskStatus: lifecycle.nativeStatus,
  syncNativeTasks: lifecycle.syncNative,
  drainNativeTaskResults: lifecycle.drainNative,
  clearNativeTasks: lifecycle.clearNative,
}));
vi.mock("../src/core/moments", () => ({
  momentsState: { unreadCount: 0 },
  startMomentsService: lifecycle.startMoments,
}));
vi.mock("../src/core/proactive", () => ({
  startProactiveService: lifecycle.startProactive,
}));

const mutableAuth = authState as unknown as {
  status: string;
  accessToken: string;
  user: { id: string; username: string; displayName: string };
};
let wrapper: VueWrapper | undefined;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((finish) => {
    resolve = finish;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  lifecycle.native = false;
  lifecycle.selectedAccount = "account-a";
  lifecycle.events.length = 0;
  lifecycle.momentStops.length = 0;
  lifecycle.proactiveStops.length = 0;
  mutableAuth.status = "authenticated";
  mutableAuth.accessToken = "session-a";
  mutableAuth.user = {
    id: "account-a",
    username: "user-a",
    displayName: "User A",
  };
  const store = useWorkspaceStore();
  store.ready = true;
  store.storageError = "";
  lifecycle.restore.mockResolvedValue({ failedRefs: [], legacyRefs: [] });
  lifecycle.activate.mockImplementation(async (userId?: string) => {
    lifecycle.selectedAccount = userId;
    lifecycle.events.push(`activate:${userId}`);
  });
  lifecycle.syncProfile.mockResolvedValue(undefined);
  lifecycle.nativeStatus.mockImplementation(async () => {
    lifecycle.events.push(`status:${lifecycle.selectedAccount}`);
    return { supported: true };
  });
  lifecycle.syncNative.mockImplementation(async () => {
    lifecycle.events.push(`sync:${lifecycle.selectedAccount}`);
    return true;
  });
  lifecycle.drainNative.mockResolvedValue(undefined);
  lifecycle.clearNative.mockResolvedValue(undefined);
  lifecycle.startMoments.mockImplementation(() => {
    lifecycle.events.push(
      `moments:${mutableAuth.user.id}:${mutableAuth.accessToken}`,
    );
    const stop = vi.fn();
    lifecycle.momentStops.push(stop);
    return stop;
  });
  lifecycle.startProactive.mockImplementation(() => {
    const stop = vi.fn();
    lifecycle.proactiveStops.push(stop);
    return stop;
  });
  vi.mocked(logoutAccount).mockImplementation(async () => {
    mutableAuth.status = "anonymous";
  });
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

async function mountApp() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/chats", component: { template: "<div />" } },
      { path: "/login", component: { template: "<div />" } },
      { path: "/:pathMatch(.*)*", component: { template: "<div />" } },
    ],
  });
  await router.push("/chats");
  wrapper = mount(App, {
    global: {
      plugins: [router],
      stubs: {
        ChatListPanel: true,
        MobilePagePreview: true,
        SharedMediaInbox: true,
        ProfileDrawer: true,
        UserAvatar: true,
        AppUpdatePrompt: true,
        AnnouncementNotice: true,
        AmbientBackdrop: true,
      },
    },
  });
  await flushPromises();
  return router;
}

function switchToB() {
  // The workspace's synchronous auth watcher can select B before App's watcher.
  lifecycle.selectedAccount = "account-b";
  mutableAuth.user = {
    id: "account-b",
    username: "user-b",
    displayName: "User B",
  };
  mutableAuth.accessToken = "session-b";
}

describe("authenticated application session scopes", () => {
  it("preserves the same account's native outbox when first signing in after an anonymous cold boot", async () => {
    lifecycle.native = true;
    lifecycle.selectedAccount = undefined;
    mutableAuth.status = "anonymous";
    mutableAuth.accessToken = "";
    const router = await mountApp();
    expect(router.currentRoute.value.path).toBe("/login");
    expect(lifecycle.nativeStatus).not.toHaveBeenCalled();
    expect(lifecycle.syncNative).not.toHaveBeenCalled();
    expect(lifecycle.drainNative).not.toHaveBeenCalled();
    expect(lifecycle.clearNative).not.toHaveBeenCalled();

    mutableAuth.accessToken = "session-a";
    mutableAuth.status = "authenticated";
    await flushPromises();

    expect(lifecycle.activate).toHaveBeenCalledExactlyOnceWith("account-a");
    expect(lifecycle.nativeStatus).toHaveBeenCalledOnce();
    expect(lifecycle.syncNative).toHaveBeenCalledOnce();
    expect(lifecycle.events.slice(0, 3)).toEqual([
      "activate:account-a",
      "status:account-a",
      "sync:account-a",
    ]);
    // The native status/sync handshake owns account matching and may import
    // this account's offline results; App must not discard them beforehand.
    expect(lifecycle.drainNative).not.toHaveBeenCalled();
    expect(lifecycle.clearNative).not.toHaveBeenCalled();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("restarts account services after the same account receives a new token", async () => {
    lifecycle.native = true;
    await mountApp();
    mutableAuth.accessToken = "renewed-token";
    await flushPromises();
    expect(lifecycle.momentStops[0]).toHaveBeenCalledExactlyOnceWith(true);
    expect(lifecycle.proactiveStops[0]).toHaveBeenCalledExactlyOnceWith(true);
    expect(lifecycle.clearNative).toHaveBeenCalledOnce();
    expect(lifecycle.drainNative).toHaveBeenCalledOnce();
    expect(lifecycle.startMoments).toHaveBeenCalledTimes(2);
    expect(lifecycle.startProactive).toHaveBeenCalledTimes(2);
    expect(lifecycle.startScheduler).toHaveBeenCalledTimes(2);
    expect(lifecycle.events).toContain("moments:account-a:renewed-token");
  });

  it("waits for native cleanup on a direct A to B transition and never drains A into B", async () => {
    lifecycle.native = true;
    await mountApp();
    const cleanup = deferred<void>();
    lifecycle.clearNative.mockReturnValueOnce(cleanup.promise);
    switchToB();
    await flushPromises();
    expect(lifecycle.clearNative).toHaveBeenCalledOnce();
    expect(lifecycle.drainNative).not.toHaveBeenCalled();
    expect(lifecycle.momentStops[0]).toHaveBeenCalledExactlyOnceWith(true);
    expect(lifecycle.proactiveStops[0]).toHaveBeenCalledExactlyOnceWith(true);
    expect(lifecycle.syncNative).toHaveBeenCalledOnce();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    cleanup.resolve();
    await flushPromises();
    expect(lifecycle.syncNative).toHaveBeenCalledTimes(2);
    expect(lifecycle.events).toContain("sync:account-b");
    expect(lifecycle.events).toContain("moments:account-b:session-b");
    expect(lifecycle.startMoments).toHaveBeenCalledTimes(2);
  });

  it("does not let an old credential restoration activate services after B has started", async () => {
    const oldRestore = deferred<{ failedRefs: []; legacyRefs: [] }>();
    lifecycle.restore.mockReturnValueOnce(oldRestore.promise);
    await mountApp();
    expect(lifecycle.startMoments).not.toHaveBeenCalled();
    switchToB();
    await flushPromises();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    expect(lifecycle.events).toContain("moments:account-b:session-b");
    oldRestore.resolve({ failedRefs: [], legacyRefs: [] });
    await flushPromises();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    expect(lifecycle.startScheduler).toHaveBeenCalledOnce();
    expect(lifecycle.syncProfile).toHaveBeenCalledOnce();
    expect(lifecycle.events).not.toContain("moments:account-a:session-a");
  });

  it("rejects a late native initialization response for the previous account", async () => {
    lifecycle.native = true;
    const oldSync = deferred<boolean>();
    lifecycle.syncNative.mockReturnValueOnce(oldSync.promise);
    await mountApp();
    expect(lifecycle.startMoments).not.toHaveBeenCalled();
    switchToB();
    await flushPromises();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    oldSync.resolve(true);
    await flushPromises();
    expect(lifecycle.startScheduler).toHaveBeenCalledOnce();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    expect(lifecycle.syncProfile).toHaveBeenCalledOnce();
    expect(useWorkspaceStore().refresh).toHaveBeenCalledOnce();
  });

  it("does not start B's native sync when the old native registration cannot be cleared", async () => {
    lifecycle.native = true;
    await mountApp();
    lifecycle.clearNative.mockRejectedValue(new Error("native cleanup failed"));
    switchToB();
    await flushPromises();
    expect(lifecycle.clearNative).toHaveBeenCalledTimes(2);
    expect(lifecycle.drainNative).not.toHaveBeenCalled();
    expect(lifecycle.syncNative).toHaveBeenCalledOnce();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    expect(lifecycle.notify).toHaveBeenCalledWith(
      "native cleanup failed",
      "error",
    );
    lifecycle.clearNative.mockResolvedValue(undefined);
    mutableAuth.accessToken = "retry-token";
    await flushPromises();
    expect(lifecycle.clearNative).toHaveBeenCalledTimes(3);
    expect(lifecycle.events).toContain("moments:account-b:retry-token");
  });

  it("cleans up only once when explicit logout also triggers the status watcher", async () => {
    lifecycle.native = true;
    const router = await mountApp();
    window.dispatchEvent(new Event("stellatalk:logout"));
    await flushPromises();
    const confirm = [
      ...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    ].find((button) => button.textContent?.trim() === "退出登录");
    expect(confirm).toBeDefined();
    confirm!.click();
    await flushPromises();
    expect(logoutAccount).toHaveBeenCalledOnce();
    expect(lifecycle.lock).toHaveBeenCalledOnce();
    expect(lifecycle.cancelAll).toHaveBeenCalledOnce();
    expect(lifecycle.clearNative).toHaveBeenCalledOnce();
    expect(lifecycle.drainNative).toHaveBeenCalledOnce();
    expect(lifecycle.momentStops[0]).toHaveBeenCalledExactlyOnceWith(true);
    expect(lifecycle.proactiveStops[0]).toHaveBeenCalledExactlyOnceWith(true);
    expect(router.currentRoute.value.path).toBe("/login");
  });

  it("preserves running services when the same account's profile object is refreshed", async () => {
    await mountApp();
    mutableAuth.user = { ...mutableAuth.user, displayName: "Updated User A" };
    await flushPromises();
    expect(lifecycle.startMoments).toHaveBeenCalledOnce();
    expect(lifecycle.startProactive).toHaveBeenCalledOnce();
    expect(lifecycle.momentStops[0]).not.toHaveBeenCalled();
    expect(lifecycle.cancelAll).not.toHaveBeenCalled();
    expect(lifecycle.clearNative).not.toHaveBeenCalled();
  });
});
