import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import {
  installAdminFeedbackNavigation,
  navigateAdminFeedbackBack,
} from "../src/admin/feedback-navigation";

const native = vi.hoisted(() => ({ platform: "android", register: vi.fn() }));
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => native.platform },
}));
vi.mock("@capacitor/app", () => ({ App: { addListener: native.register } }));

let router: Router;
let host: HTMLElement;
let stop: (() => void) | undefined;
let mobile = true;
let listeners: { callback: () => void; remove: ReturnType<typeof vi.fn> }[];

async function at(path = "/feedback?thread=a") {
  await router.push(path);
  await flushPromises();
}

function pointer(
  name: string,
  x: number,
  y = 100,
  target: Element = host,
  overrides = {},
) {
  const event = new Event(name, { bubbles: true, cancelable: true });
  Object.assign(event, {
    clientX: x,
    clientY: y,
    pointerId: 7,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    ...overrides,
  });
  target.dispatchEvent(event);
  return event;
}

async function swipe(dx: number, dy = 0, target: Element = host) {
  pointer("pointerdown", 30, 100, target);
  pointer("pointermove", 30 + dx, 100 + dy, target);
  pointer("pointerup", 30 + dx, 100 + dy, target);
  await flushPromises();
}

beforeEach(async () => {
  vi.clearAllMocks();
  mobile = true;
  native.platform = "android";
  listeners = [];
  native.register.mockImplementation(
    async (_event: string, callback: () => void) => {
      const entry = { callback, remove: vi.fn(async () => {}) };
      listeners.push(entry);
      return { remove: entry.remove };
    },
  );
  vi.stubGlobal("matchMedia", () => ({ matches: mobile }));
  vi.stubGlobal("innerWidth", 390);
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
    {},
  ] as unknown as DOMRectList);
  router = createRouter({
    history: createMemoryHistory(),
    routes: ["/feedback", "/media", "/dashboard"].map((path) => ({
      path,
      component: { template: "<div />" },
    })),
  });
  host = document.createElement("main");
  host.innerHTML =
    '<section class="feedback-conversation"><p class="body">Message</p><textarea></textarea><button>Send</button></section>';
  document.body.append(host);
  await at();
});

afterEach(async () => {
  stop?.();
  stop = undefined;
  await flushPromises();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("后台反馈会话返回", () => {
  it("直接打开会话时替换为收件箱，重复返回不会再生成会话历史", async () => {
    const replace = vi.spyOn(router, "replace");
    expect(await navigateAdminFeedbackBack(router)).toBe(true);
    expect(router.currentRoute.value.fullPath).toBe("/feedback");
    expect(await navigateAdminFeedbackBack(router)).toBe(false);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  it("正常从收件箱进入时弹出历史，双击返回只执行一次，下一次可离开收件箱", async () => {
    await at("/dashboard");
    await at("/feedback");
    await at("/feedback?thread=a");
    router.options.history.state.back = "/feedback";
    const back = vi.spyOn(router, "back");
    const first = navigateAdminFeedbackBack(router);
    const second = navigateAdminFeedbackBack(router);
    expect(second).toBe(first);
    await Promise.all([first, second]);
    expect(back).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.fullPath).toBe("/feedback");
    router.back();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/dashboard");
  });

  it.each([
    "/media",
    "/dashboard",
    "/feedback",
    "/feedback?thread=",
    "/feedback?thread=a&thread=b",
  ])("不接管其他后台页面 %s", async (path) => {
    await at(path);
    const replace = vi.spyOn(router, "replace");
    expect(await navigateAdminFeedbackBack(router)).toBe(false);
    expect(replace).not.toHaveBeenCalled();
  });

  it("系统返回先关闭反馈图片预览，保留当前会话", async () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.innerHTML = '<button aria-label="关闭图片预览">Close</button>';
    dialog
      .querySelector("button")!
      .addEventListener("click", () => dialog.remove());
    document.body.append(dialog);
    expect(await navigateAdminFeedbackBack(router)).toBe(true);
    expect(dialog.isConnected).toBe(false);
    expect(router.currentRoute.value.query.thread).toBe("a");
  });
});

describe("后台反馈原生返回监听", () => {
  it("只在Android反馈会话注册，退出会话立即移除", async () => {
    await at("/feedback");
    stop = installAdminFeedbackNavigation(router, host);
    expect(native.register).not.toHaveBeenCalled();
    await at("/feedback?thread=a");
    expect(native.register).toHaveBeenCalledTimes(1);
    expect(host.style.touchAction).toBe("pan-y pinch-zoom");
    listeners[0]!.callback();
    listeners[0]!.callback();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/feedback");
    expect(listeners[0]!.remove).toHaveBeenCalledTimes(1);
    expect(host.style.touchAction).toBe("");
    listeners[0]!.callback();
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/feedback");
  });

  it("网页不注册原生监听；卸载后移除手势与原有touch-action", async () => {
    native.platform = "web";
    host.style.touchAction = "manipulation";
    stop = installAdminFeedbackNavigation(router, host);
    expect(native.register).not.toHaveBeenCalled();
    stop();
    expect(host.style.touchAction).toBe("manipulation");
    await swipe(200);
    expect(router.currentRoute.value.query.thread).toBe("a");
  });

  it("离开会话后才完成注册的原生监听也会被移除", async () => {
    let resolve!: (value: { remove: () => Promise<void> }) => void;
    native.register.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const remove = vi.fn(async () => {});
    stop = installAdminFeedbackNavigation(router, host);
    await at("/media");
    resolve({ remove });
    await flushPromises();
    expect(remove).toHaveBeenCalledTimes(1);
  });
});

describe("后台反馈手机右滑", () => {
  it("跟随右拖并返回收件箱，消费手势后产生的点击", async () => {
    stop = installAdminFeedbackNavigation(router, host);
    const conversation = host.querySelector<HTMLElement>(
      ".feedback-conversation",
    )!;
    pointer("pointerdown", 20);
    pointer("pointermove", 180);
    expect(conversation.style.transform).toContain("160px");
    pointer("pointerup", 180);
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    host.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe("/feedback");
    expect(conversation.style.transform).toBe("");
  });

  it.each([
    [20, 0],
    [-200, 0],
    [150, 200],
  ])("短滑/左滑/竖滑不返回 %s,%s", async (dx, dy) => {
    stop = installAdminFeedbackNavigation(router, host);
    await swipe(dx, dy);
    expect(router.currentRoute.value.query.thread).toBe("a");
    expect(
      host.querySelector<HTMLElement>(".feedback-conversation")!.style
        .transform,
    ).toBe("");
  });

  it.each(["textarea", "button"])(
    "%s上的输入操作不触发右滑",
    async (selector) => {
      stop = installAdminFeedbackNavigation(router, host);
      await swipe(200, 0, host.querySelector(selector)!);
      expect(router.currentRoute.value.query.thread).toBe("a");
    },
  );

  it("桌面和收件箱不触发导航，拖动期间切页会取消手势", async () => {
    stop = installAdminFeedbackNavigation(router, host);
    mobile = false;
    await swipe(200);
    expect(router.currentRoute.value.query.thread).toBe("a");
    mobile = true;
    pointer("pointerdown", 20);
    pointer("pointermove", 180);
    await at("/media");
    pointer("pointerup", 180);
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/media");
    await at("/feedback");
    await swipe(200);
    expect(router.currentRoute.value.fullPath).toBe("/feedback");
  });

  it("手势被取消后不返回，也不拦截键盘点击", async () => {
    stop = installAdminFeedbackNavigation(router, host);
    pointer("pointerdown", 20);
    pointer("pointermove", 180);
    pointer("pointercancel", 180);
    pointer("pointerup", 180);
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 0,
    });
    host.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    await flushPromises();
    expect(router.currentRoute.value.query.thread).toBe("a");
  });

  it("右滑后一次新的真实点击不会被当成手势残留点击拦截", async () => {
    stop = installAdminFeedbackNavigation(router, host);
    await swipe(200);
    const button = host.querySelector("button")!;
    pointer("pointerdown", 20, 100, button, { pointerType: "mouse" });
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    button.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
  });
});
