import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import App from "../src/App.vue";
import { initializeAuth } from "../src/core/auth/session";

const auth = vi.hoisted(() => ({ status: "anonymous" as string }));

vi.mock("../src/core/auth/session", () => ({
  authState: auth,
  initializeAuth: vi.fn(async () => auth.status),
  logoutAccount: vi.fn(async () => {}),
}));

let wrapper: VueWrapper | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  auth.status = "anonymous";
  setActivePinia(createPinia());
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  vi.unstubAllGlobals();
});

describe("authentication entry", () => {
  it("waits for the first lazy public route instead of replacing it with login", async () => {
    let finish!: (value: { template: string }) => void;
    const component = new Promise<{ template: string }>((resolve) => {
      finish = resolve;
    });
    const history = createMemoryHistory();
    history.push("/legal/privacy");
    const router = createRouter({
      history,
      routes: [
        {
          path: "/legal/privacy",
          meta: { public: true },
          component: () => component,
        },
        { path: "/login", component: { template: "<main>登录</main>" } },
      ],
    });
    wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();
    expect(initializeAuth).not.toHaveBeenCalled();
    finish({ template: '<main class="public-privacy">隐私政策全文</main>' });
    await router.isReady();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/legal/privacy");
    expect(wrapper.find(".public-privacy").exists()).toBe(true);
    expect(initializeAuth).not.toHaveBeenCalled();
  });

  it("shows public agreements without waiting for account initialization or workspace services", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: "/legal/privacy",
          meta: { public: true },
          component: {
            template: '<main class="public-privacy">隐私政策全文</main>',
          },
        },
      ],
    });
    await router.push("/legal/privacy");
    const storeInit = vi.spyOn(
      (await import("../src/stores/workspace")).useWorkspaceStore(),
      "init",
    );
    wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();
    expect(wrapper.find(".public-privacy").exists()).toBe(true);
    expect(wrapper.find(".app-shell").exists()).toBe(false);
    expect(initializeAuth).not.toHaveBeenCalled();
    expect(storeInit).not.toHaveBeenCalled();
  });

  it("shows the login route without initializing the local workspace", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: "/login",
          component: { template: '<main class="login-view">登录</main>' },
        },
        { path: "/chats", component: { template: "<main />" } },
      ],
    });
    await router.push("/login");
    const storeInit = vi.spyOn(
      (await import("../src/stores/workspace")).useWorkspaceStore(),
      "init",
    );
    wrapper = mount(App, { global: { plugins: [router] } });
    await flushPromises();

    expect(wrapper.find(".login-view").exists()).toBe(true);
    expect(wrapper.find(".app-shell").exists()).toBe(false);
    expect(storeInit).not.toHaveBeenCalled();
  });
});
