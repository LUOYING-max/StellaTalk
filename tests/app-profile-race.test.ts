import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import App from "../src/App.vue";
import { useWorkspaceStore } from "../src/stores/workspace";

vi.mock("../src/core/scheduler", async (original) => ({
  ...(await original<typeof import("../src/core/scheduler")>()),
  startScheduler: vi.fn(() => vi.fn()),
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
let frameId = 0;
let pointerTime = 0;
const frames = new Map<number, FrameRequestCallback>();

beforeEach(() => {
  setActivePinia(createPinia());
  const store = useWorkspaceStore();
  store.ready = true;
  vi.spyOn(store, "init").mockResolvedValue(undefined);
  vi.spyOn(store, "refresh").mockResolvedValue(undefined);
  vi.stubGlobal("innerWidth", 390);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++frameId;
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  pointerTime = 0;
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  frames.clear();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function pointer(target: HTMLElement, type: string, x: number) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: 320,
    button: 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: "touch" },
    isPrimary: { value: true },
    timeStamp: { value: (pointerTime += 80) },
  });
  target.dispatchEvent(event);
}

async function finishFrames() {
  for (const [id, callback] of [...frames]) {
    frames.delete(id);
    callback(performance.now() + 1000);
  }
  await flushPromises();
}

async function mountedApp() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/chats",
      "/spaces",
      "/settings/computer",
      "/tasks",
      "/settings/data",
      "/settings/personas",
      "/settings/connections",
    ].map((path) => ({
      path,
      component: { template: '<div class="fixture-page">本地测试页面</div>' },
    })),
  });
  await router.push("/chats");
  await router.isReady();
  wrapper = mount(App, {
    attachTo: document.body,
    global: {
      plugins: [router],
      stubs: { ChatListPanel: true, MobilePagePreview: true },
    },
  });
  await flushPromises();
  return { router, target: wrapper.get<HTMLElement>(".fixture-page").element };
}

describe("应用个人面板关闭竞态", () => {
  it("右滑打开尚未收尾时按 Escape，迟到动画不重新打开面板且仍可切页", async () => {
    const { target, router } = await mountedApp();
    pointer(target, "pointerdown", 30);
    pointer(target, "pointermove", 240);
    await flushPromises();
    expect(document.querySelector(".profile-drawer.is-opening")).not.toBeNull();
    pointer(target, "pointerup", 270);
    await flushPromises();
    expect(frames.size).toBeGreaterThan(0);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
    await flushPromises();
    expect(document.querySelector(".profile-drawer")).toBeNull();
    await finishFrames();
    expect(document.querySelector(".profile-drawer")).toBeNull();

    pointer(target, "pointerdown", 300);
    pointer(target, "pointermove", 120);
    pointer(target, "pointerup", 80);
    await finishFrames();
    await vi.waitFor(() =>
      expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts"),
    );
    expect(document.querySelector(".profile-drawer")).toBeNull();
  });
});
