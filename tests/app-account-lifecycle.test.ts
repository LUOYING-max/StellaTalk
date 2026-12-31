import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import App from "../src/App.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import { authState, logoutAccount } from "../src/core/auth/session";

const lifecycle = vi.hoisted(() => ({
  restore: vi.fn(async () => ({ failedRefs: [], legacyRefs: [] })),
  lock: vi.fn(),
  cancelAll: vi.fn(),
  startScheduler: vi.fn(() => vi.fn()),
  installBackground: vi.fn(() => vi.fn()),
  legalAccepted: true,
}));

vi.mock("../src/core/legal/consent", async () => {
  const { reactive } = await import("vue");
  return {
    legalConsentState: reactive({ revision: 0 }),
    hasLegalConsent: () => lifecycle.legalAccepted,
  };
});

vi.mock("../src/core/auth/session", async () => {
  const { reactive } = await import("vue");
  const state = reactive({
    status: "authenticated",
    accessToken: "session-a",
    user: null as { id: string; displayName: string; username: string } | null,
  });
  return {
    authState: state,
    initializeAuth: vi.fn(async () => state.status),
    logoutAccount: vi.fn(async () => {
      state.status = "anonymous";
    }),
  };
});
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
vi.mock("../src/core/platform/background", () => ({
  installBackgroundExecution: lifecycle.installBackground,
  retireLegacyTaskKeepalive: vi.fn(async () => {}),
}));
vi.mock("../src/core/platform/native-tasks", () => ({
  isNativeTaskPlatform: () => false,
  getNativeTaskStatus: vi.fn(),
  syncNativeTasks: vi.fn(),
}));

let wrapper: VueWrapper | undefined;
const mutableAuth = authState as unknown as {
  status: string;
  accessToken: string;
  user: { id: string; displayName: string; username: string } | null;
};

beforeEach(() => {
  vi.clearAllMocks();
  lifecycle.legalAccepted = true;
  mutableAuth.status = "authenticated";
  mutableAuth.accessToken = "session-a";
  mutableAuth.user = null;
  lifecycle.restore.mockResolvedValue({ failedRefs: [], legacyRefs: [] });
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  store.ready = true;
  vi.spyOn(store, "init").mockResolvedValue(undefined);
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  useWorkspaceStore().$dispose();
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
      },
    },
  });
  await flushPromises();
  return router;
}

function confirmation() {
  return (
    [...document.querySelectorAll<HTMLElement>('[role="dialog"]')].find(
      (dialog) => dialog.querySelector("h2")?.textContent?.trim() === "退出登录",
    ) ?? null
  );
}

function confirmationButton(text: string) {
  const button = [
    ...(confirmation()?.querySelectorAll<HTMLButtonElement>("button") ?? []),
  ].find((candidate) => candidate.textContent?.trim() === text);
  expect(button).toBeDefined();
  return button!;
}

async function requestSettingsLogout() {
  window.dispatchEvent(new Event("stellatalk:logout"));
  await flushPromises();
}

async function logout() {
  await requestSettingsLogout();
  confirmationButton("退出登录").click();
  await flushPromises();
}

describe("account lifecycle and local credentials", () => {
  it("waits for explicit current-version consent before restoring workspace or starting services", async () => {
    lifecycle.legalAccepted = false;
    const store = useWorkspaceStore();
    const activate = vi.spyOn(store, "activateAccount");
    const router = await mountApp();
    expect(router.currentRoute.value.path).toBe("/legal/consent");
    expect(activate).not.toHaveBeenCalled();
    expect(lifecycle.restore).not.toHaveBeenCalled();
    expect(lifecycle.startScheduler).not.toHaveBeenCalled();
    expect(lifecycle.installBackground).not.toHaveBeenCalled();
    const { legalConsentState } = await import("../src/core/legal/consent");
    lifecycle.legalAccepted = true;
    legalConsentState.revision++;
    await flushPromises();
    expect(activate).toHaveBeenCalledOnce();
    expect(lifecycle.restore).toHaveBeenCalledOnce();
    expect(lifecycle.startScheduler).toHaveBeenCalledOnce();
  });

  it("stops running services and leaves the workspace when the current consent becomes invalid", async () => {
    const router = await mountApp();
    const stopScheduler = lifecycle.startScheduler.mock.results[0]!.value;
    const stopBackground = lifecycle.installBackground.mock.results[0]!.value;
    const { legalConsentState } = await import("../src/core/legal/consent");
    lifecycle.legalAccepted = false;
    legalConsentState.revision++;
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/legal/consent");
    expect(stopScheduler).toHaveBeenCalledOnce();
    expect(stopBackground).toHaveBeenCalledOnce();
    expect(lifecycle.cancelAll).toHaveBeenCalledOnce();
    expect(wrapper?.find(".app-shell").exists()).toBe(false);
  });

  it("keeps the session and running services when logout is pending, cancelled or dismissed with Escape", async () => {
    const router = await mountApp();
    await requestSettingsLogout();
    expect(confirmation()?.textContent).toContain("确定要退出当前账号吗？");
    expect(logoutAccount).not.toHaveBeenCalled();
    expect(lifecycle.lock).not.toHaveBeenCalled();
    expect(lifecycle.cancelAll).not.toHaveBeenCalled();
    expect(
      lifecycle.startScheduler.mock.results[0]!.value,
    ).not.toHaveBeenCalled();
    confirmationButton("取消").click();
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(mutableAuth.status).toBe("authenticated");
    expect(router.currentRoute.value.path).toBe("/chats");
    await requestSettingsLogout();
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(logoutAccount).not.toHaveBeenCalled();
    expect(lifecycle.lock).not.toHaveBeenCalled();
    expect(lifecycle.cancelAll).not.toHaveBeenCalled();
    expect(
      lifecycle.startScheduler.mock.results[0]!.value,
    ).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("confirms the settings logout event, keeps one dialog and runs cleanup only once on repeated confirmation", async () => {
    const router = await mountApp();
    window.dispatchEvent(new Event("stellatalk:logout"));
    window.dispatchEvent(new Event("stellatalk:logout"));
    await flushPromises();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    expect(logoutAccount).not.toHaveBeenCalled();
    let finish!: () => void;
    vi.mocked(logoutAccount).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      mutableAuth.status = "anonymous";
    });
    const confirm = confirmationButton("退出登录");
    confirm.click();
    confirm.click();
    await flushPromises();
    expect(logoutAccount).toHaveBeenCalledOnce();
    expect(lifecycle.lock).toHaveBeenCalledOnce();
    expect(lifecycle.cancelAll).toHaveBeenCalledOnce();
    window.dispatchEvent(new Event("stellatalk:logout"));
    await flushPromises();
    expect(confirmation()).toBeNull();
    finish();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/login");
    expect(logoutAccount).toHaveBeenCalledOnce();
    expect(lifecycle.lock).toHaveBeenCalledOnce();
    expect(lifecycle.cancelAll).toHaveBeenCalledOnce();
  });

  it("closes a stale confirmation when the session expires without issuing another logout", async () => {
    const router = await mountApp();
    await requestSettingsLogout();
    const staleConfirm = confirmationButton("退出登录");
    mutableAuth.status = "anonymous";
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(router.currentRoute.value.path).toBe("/login");
    staleConfirm.click();
    window.dispatchEvent(new Event("stellatalk:logout"));
    await flushPromises();
    expect(confirmation()).toBeNull();
    expect(logoutAccount).not.toHaveBeenCalled();
    expect(lifecycle.lock).toHaveBeenCalledOnce();
    expect(lifecycle.cancelAll).toHaveBeenCalledOnce();
  });

  it("discards confirmation after the account token changes and preserves the newer session", async () => {
    const router = await mountApp();
    window.dispatchEvent(new Event("stellatalk:logout"));
    await flushPromises();
    const staleConfirm = confirmationButton("退出登录");
    mutableAuth.accessToken = "session-b";
    await flushPromises();
    expect(confirmation()).toBeNull();
    staleConfirm.click();
    await flushPromises();
    expect(logoutAccount).not.toHaveBeenCalled();
    expect(lifecycle.lock).toHaveBeenCalledOnce();
    expect(lifecycle.cancelAll).toHaveBeenCalledOnce();
    expect(lifecycle.startScheduler).toHaveBeenCalledTimes(2);
    expect(mutableAuth.status).toBe("authenticated");
    expect(mutableAuth.accessToken).toBe("session-b");
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("restores local credentials again when logging in with an already ready store", async () => {
    await mountApp();
    expect(lifecycle.restore).toHaveBeenCalledTimes(1);
    await logout();
    expect(lifecycle.lock).toHaveBeenCalledOnce();
    expect(lifecycle.cancelAll).toHaveBeenCalledOnce();
    mutableAuth.status = "authenticated";
    await flushPromises();
    expect(lifecycle.restore).toHaveBeenCalledTimes(2);
    expect(lifecycle.startScheduler).toHaveBeenCalledTimes(2);
    expect(useWorkspaceStore().init).not.toHaveBeenCalled();
  });

  it("does not activate stale initialization after logout and a newer login", async () => {
    await mountApp();
    let resolveOld!: (value: { failedRefs: []; legacyRefs: [] }) => void;
    lifecycle.restore.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    await logout();
    mutableAuth.status = "authenticated";
    await flushPromises();
    await logout();
    mutableAuth.status = "authenticated";
    await flushPromises();
    expect(lifecycle.startScheduler).toHaveBeenCalledTimes(2);
    resolveOld({ failedRefs: [], legacyRefs: [] });
    await flushPromises();
    expect(lifecycle.startScheduler).toHaveBeenCalledTimes(2);
  });

  it("keeps confirmation open when a profile response replaces the same account object", async () => {
    mutableAuth.user = {
      id: "profile-refresh-account",
      username: "profile-test",
      displayName: "更新前的名字",
    };
    await vi.waitFor(() => expect(useWorkspaceStore().ready).toBe(true));
    const router = await mountApp();
    await vi.waitFor(async () => {
      window.dispatchEvent(new Event("stellatalk:logout"));
      await flushPromises();
      expect(confirmation()).not.toBeNull();
    });
    const dialog = confirmation();
    expect(dialog).not.toBeNull();
    mutableAuth.user = { ...mutableAuth.user, displayName: "更新后的名字" };
    await flushPromises();
    expect(confirmation()).toBe(dialog);
    expect(mutableAuth.accessToken).toBe("session-a");
    expect(mutableAuth.status).toBe("authenticated");
    expect(logoutAccount).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/chats");
    confirmationButton("取消").click();
    await flushPromises();
    expect(confirmation()).toBeNull();
  });
});
