import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import OnboardingGuide from "../src/components/OnboardingGuide.vue";
import { ONBOARDING_STEPS } from "../src/core/onboarding";

let wrapper: VueWrapper | undefined;
let opener: HTMLButtonElement, scene: HTMLDivElement, router: Router;
const dialog = () => document.querySelector<HTMLElement>(".onboarding-dialog")!;
const button = (name: string) =>
  [...dialog().querySelectorAll<HTMLButtonElement>("button")].find(
    (element) =>
      (element.getAttribute("aria-label") ?? element.textContent?.trim()) ===
      name,
  )!;
async function click(name: string) {
  button(name).click();
  await flushPromises();
}
function draw(path: string) {
  const target = ONBOARDING_STEPS.find(
    (step) => step.route === path && step.id !== "profile",
  )?.target;
  scene.innerHTML = `<nav data-onboarding="profile-settings"><a href="#">AI 连接</a></nav>${target ? `<button data-onboarding="${target}">真实操作</button>` : ""}`;
  if (path === "/settings/data")
    scene.innerHTML =
      '<details><summary>外观</summary><fieldset data-onboarding="appearance-settings"><input type="radio" name="theme" aria-label="深色"></fieldset></details>';
  const link = scene.querySelector("a");
  if (link)
    link.onclick = (event) => {
      event.preventDefault();
      void router.push("/settings/connections");
    };
  const action = scene.querySelector<HTMLButtonElement>(
    'button[data-onboarding="connection-create"]',
  );
  if (action)
    action.onclick = () => {
      const modal = document.createElement("section");
      modal.setAttribute("role", "dialog");
      modal.innerHTML =
        '<form data-onboarding-editor="connections"><input aria-label="真实连接名称"><button type="button">关闭真实窗口</button></form>';
      modal.querySelector("button")!.onclick = () => modal.remove();
      scene.append(modal);
    };
}
async function open(
  props: { restoreFocus?: () => boolean; suspended?: boolean } = {},
) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: ONBOARDING_STEPS.filter((step, index) => index !== 0).map(
      (step) => ({ path: step.route, component: { template: "<div />" } }),
    ),
  });
  router.afterEach((to) => draw(to.path));
  await router.push("/settings/data");
  await router.isReady();
  opener.focus();
  wrapper = mount(OnboardingGuide, {
    attachTo: document.body,
    props,
    global: { plugins: [router] },
  });
  await flushPromises();
}
beforeEach(() => {
  opener = document.createElement("button");
  opener.textContent = "重新查看新手引导";
  document.body.append(opener);
  scene = document.createElement("div");
  document.body.append(scene);
  opener.focus();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 20,
    top: 60,
    right: 120,
    bottom: 104,
    width: 100,
    height: 44,
    x: 20,
    y: 60,
    toJSON: () => ({}),
  });
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
    window.setTimeout(() => callback(performance.now()), 0),
  );
  vi.stubGlobal("cancelAnimationFrame", (id: number) =>
    window.clearTimeout(id),
  );
});
afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  await flushPromises();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("真实页面式新人引导", () => {
  it("每步打开对应真实路由，上一步也真正返回页面，完成保留外观页", async () => {
    await open();
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(wrapper?.emitted("profile")?.at(-1)).toEqual([true]);
    expect(button("上一步").disabled).toBe(true);
    await click("下一步");
    expect(router.currentRoute.value.path).toBe("/settings/connections");
    expect(dialog().querySelector("h3")?.textContent).toContain("连接你的 AI");
    await click("下一步");
    expect(router.currentRoute.value.path).toBe("/settings/personas");
    await click("上一步");
    expect(router.currentRoute.value.path).toBe("/settings/connections");
    await click("下一步");
    await click("下一步");
    expect(router.currentRoute.value.path).toBe("/chats");
    await click("下一步");
    expect(router.currentRoute.value.path).toBe("/settings/data");
    expect(scene.querySelector("details")?.open).toBe(true);
    expect(
      dialog().querySelector('[aria-label="引导进度"]')?.textContent,
    ).toContain("5 / 5");
    await click("开始使用");
    expect(wrapper?.emitted("finish")).toEqual([["completed"]]);
    expect(router.currentRoute.value.path).toBe("/settings/data");
  });
  it("真实高亮按钮打开表单，表单可编辑且关闭前不切走丢失输入", async () => {
    await open();
    await click("下一步");
    scene
      .querySelector<HTMLButtonElement>(
        '[data-onboarding="connection-create"]',
      )!
      .click();
    await flushPromises();
    await vi.waitFor(() =>
      expect(dialog().classList.contains("is-interacting")).toBe(true),
    );
    expect(document.body.dataset.onboardingInteracting).toBe("connections");
    const input = scene.querySelector<HTMLInputElement>("input")!;
    input.focus();
    input.value = "我实际填写的名称";
    input.dispatchEvent(new Event("input"));
    expect(document.activeElement).toBe(input);
    expect(
      [...dialog().querySelectorAll("button")].some((element) =>
        element.textContent?.includes("下一步"),
      ),
    ).toBe(false);
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
    expect(wrapper?.emitted("finish")).toBeUndefined();
    expect(input.value).toBe("我实际填写的名称");
    scene
      .querySelector<HTMLButtonElement>("[data-onboarding-editor] button")!
      .click();
    await vi.waitFor(() => expect(button("下一步").disabled).toBe(false));
    expect(document.body.dataset.onboardingInteracting).toBeUndefined();
  });
  it("直接点击高亮的个人主页入口也能推进到真实连接页", async () => {
    await open();
    scene.querySelector<HTMLAnchorElement>("a")!.click();
    await flushPromises();
    expect(router.currentRoute.value.path).toBe("/settings/connections");
    expect(dialog().textContent).toContain("2 / 5");
    expect(wrapper?.emitted("profile")?.at(-1)).toEqual([false]);
  });
  it("只高亮本页实际区域，缺失时不回退错误头像入口", async () => {
    await open();
    expect(
      document.querySelector<HTMLElement>(".onboarding-spotlight")?.style.left,
    ).toBe("13px");
    expect(document.querySelectorAll(".onboarding-shade")).toHaveLength(4);
    await click("下一步");
    scene.querySelector('[data-onboarding="connection-create"]')!.remove();
    window.dispatchEvent(new Event("resize"));
    await vi.waitFor(() =>
      expect(document.querySelector(".onboarding-spotlight")).toBeNull(),
    );
    expect(document.querySelectorAll(".onboarding-shade")).toHaveLength(1);
    expect(document.querySelector(".onboarding-action")).toBeNull();
  });
  it("跳过和Escape保留当前位置，且消费引导的Escape事件", async () => {
    await open();
    await click("下一步");
    await click("跳过引导");
    expect(wrapper?.emitted("finish")).toEqual([["skipped"]]);
    expect(router.currentRoute.value.path).toBe("/settings/connections");
    const event = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    dialog().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });
  it("焦点只在引导与真实高亮区域间移动，背景入口不能抢焦点", async () => {
    await open();
    expect(document.activeElement).toBe(dialog());
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    dialog().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(button("跳过引导"));
    opener.focus();
    expect(document.activeElement).toBe(dialog());
    scene.querySelector<HTMLAnchorElement>("a")!.focus();
    expect(document.activeElement).toBe(scene.querySelector("a"));
  });
  it("关闭后恢复入口焦点并移除监听及交互标记", async () => {
    await open();
    wrapper?.unmount();
    wrapper = undefined;
    await flushPromises();
    expect(document.activeElement).toBe(opener);
    expect(document.body.dataset.onboardingInteracting).toBeUndefined();
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    document.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
  });
  it("账号已变化时不恢复旧入口焦点", async () => {
    const restoreFocus = vi.fn(() => false);
    await open({ restoreFocus });
    wrapper?.unmount();
    wrapper = undefined;
    await flushPromises();
    expect(restoreFocus).toHaveBeenCalledOnce();
    expect(document.activeElement).not.toBe(opener);
  });
  it("真实全页编辑器保持可交互，嵌套确认暂停后原位继续且不吞按键", async () => {
    await open();
    await click("下一步");
    await click("下一步");
    scene.innerHTML =
      '<section data-onboarding-editor="personas"><textarea>未保存的性格</textarea><button>完成</button></section>';
    await router.push("/settings/personas?editor=personality");
    // The fixture route renderer is independent of a real component's query state.
    scene.innerHTML =
      '<section data-onboarding-editor="personas"><textarea>未保存的性格</textarea><button>完成</button></section>';
    window.dispatchEvent(new Event("resize"));
    await vi.waitFor(() =>
      expect(dialog().classList.contains("is-interacting")).toBe(true),
    );
    const textarea = scene.querySelector("textarea")!;
    textarea.focus();
    expect(document.activeElement).toBe(textarea);
    await wrapper!.setProps({ suspended: true });
    opener.focus();
    expect(document.activeElement).toBe(opener);
    const escape = new KeyboardEvent("keydown", {
      key: "Escape",
      bubbles: true,
      cancelable: true,
    });
    opener.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
    expect(wrapper?.emitted("finish")).toBeUndefined();
    await wrapper!.setProps({ suspended: false });
    await flushPromises();
    expect(router.currentRoute.value.fullPath).toBe(
      "/settings/personas?editor=personality",
    );
    expect(dialog().textContent).toContain("3 / 5");
    textarea.focus();
    expect(document.activeElement).toBe(textarea);
    expect(textarea.value).toBe("未保存的性格");
  });
});
