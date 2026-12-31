import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import { createMemoryHistory, createRouter } from "vue-router";
import ProfileDrawer from "../src/components/ProfileDrawer.vue";
import { useWorkspaceStore } from "../src/stores/workspace";
import * as backgroundMedia from "../src/core/media/background";
import { createCustomTheme } from "../src/core/themes";

let wrapper: VueWrapper | undefined;
let opener: HTMLButtonElement;
let pointerTime = 0;

beforeEach(() => {
  pointerTime = 0;
  setActivePinia(createPinia());
  opener = document.createElement("button");
  document.body.append(opener);
  opener.focus();
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  window.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function pointer(
  target: EventTarget,
  type: string,
  x: number,
  y: number,
  {
    id = 1,
    primary = true,
    pointerType = "touch",
    button = 0,
    time = pointerTime + 80,
  } = {},
) {
  pointerTime = Math.max(pointerTime, time);
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
    clientX: x,
    clientY: y,
  });
  Object.defineProperties(event, {
    pointerId: { value: id },
    pointerType: { value: pointerType },
    isPrimary: { value: primary },
    timeStamp: { value: time },
  });
  target.dispatchEvent(event);
  return event;
}

function endSlide(
  target = document.querySelector<HTMLElement>(".profile-drawer")!,
) {
  const event = new Event("transitionend", { bubbles: true });
  Object.defineProperty(event, "propertyName", { value: "transform" });
  target.dispatchEvent(event);
}

async function openDrawer(
  props: { openingOffset?: number; onClose?: () => void } = {},
) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/",
      "/settings/data",
      "/settings/personas",
      "/settings/connections",
      "/tasks",
      "/moments",
      "/settings/agent-tools",
      "/announcements",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  await router.push("/");
  wrapper = mount(ProfileDrawer, {
    props,
    attachTo: document.body,
    global: { plugins: [router] },
  });
  await flushPromises();
  return wrapper;
}

describe("个人面板布局大小", () => {
  it("个人资料仅保留头像编辑入口，取消后焦点返回头像", async () => {
    await openDrawer();
    const identity = document.querySelector(".profile-identity")!;
    expect(identity.querySelectorAll("button")).toHaveLength(1);
    expect(identity.querySelector(".profile-edit")).toBeNull();
    const avatar = identity.querySelector<HTMLButtonElement>(".profile-avatar-link")!;
    avatar.focus(); avatar.click();
    await flushPromises();
    expect(document.querySelector(".my-profile-form")).not.toBeNull();
    const close = document.querySelector<HTMLButtonElement>('[aria-label="关闭编辑个人资料"]')
      ?? document.querySelector<HTMLButtonElement>(".dialog-close");
    if (close) close.click();
    else document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flushPromises();
    expect(document.activeElement).toBe(avatar);
  });
  it("默认紧凑头像为 72px，切换布局后实时调整", async () => {
    const store = useWorkspaceStore();
    const drawer = await openDrawer();
    const avatar = () =>
      document.querySelector<HTMLElement>(".profile-avatar-link .user-avatar")!;
    expect(store.settings.layoutSize).toBe("compact");
    expect(avatar().style.width).toBe("72px");
    expect(avatar().style.height).toBe("72px");
    store.settings.layoutSize = "standard";
    await drawer.vm.$nextTick();
    expect(avatar().style.width).toBe("76px");
    store.settings.layoutSize = "comfortable";
    await drawer.vm.$nextTick();
    expect(avatar().style.width).toBe("80px");
    store.settings.layoutSize = "compact";
    await drawer.vm.$nextTick();
    expect(avatar().style.width).toBe("72px");
  });

  it("快捷卡保留全部功能入口，外观工具条保持可访问名称与选择反馈", async () => {
    const store = useWorkspaceStore();
    const save = vi
      .spyOn(store, "setSettings")
      .mockImplementation(async (value) => {
        Object.assign(store.settings, value);
      });
    await openDrawer();
    const links = [
      ...document.querySelectorAll<HTMLAnchorElement>(".profile-links a"),
    ];
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      "我们的动态",
      "MCP 商店",
      "系统公告",
      "AI 伙伴",
      "AI 连接",
      "定时任务",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/moments",
      "/settings/agent-tools",
      "/announcements",
      "/settings/personas",
      "/settings/connections",
      "/tasks",
    ]);
    const dark = document.querySelector<HTMLButtonElement>(
      '.profile-theme-options button[aria-label="切换深色主题"]',
    )!;
    expect(dark).not.toBeNull();
    const appearance = document.querySelector<HTMLDetailsElement>(".profile-themes")!;
    expect(appearance.open).toBe(false);
    appearance.open = true;
    dark.click();
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ theme: "dark", activeCustomThemeId: "" });
    expect(dark.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".profile-footer a")?.textContent).toContain(
      "设置",
    );
    expect(document.querySelector(".profile-footer button")).toBeNull();
    const settings = document.querySelector('.profile-footer a[href="/settings/data"]')!;
    const themes = document.querySelector(".profile-themes")!;
    expect(themes.compareDocumentPosition(settings) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(document.querySelectorAll('a[href="/settings/data"]')).toHaveLength(1);
  });
});

describe("个人面板自定义主题", () => {
  it("显示已保存主题，并且切回内置主题会清除自定义选择", async () => {
    const store = useWorkspaceStore();
    const custom = createCustomTheme("dark");
    custom.name = "我的月光";
    store.settings.customThemes = [custom];
    const save = vi.spyOn(store, "setSettings").mockImplementation(async (value) => {
      Object.assign(store.settings, value);
    });
    await openDrawer();
    const button = document.querySelector<HTMLButtonElement>('button[aria-label="切换我的月光主题"]')!;
    button.click();
    await flushPromises();
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".profile-themes summary")?.textContent).toContain("我的月光");
    document.querySelector<HTMLButtonElement>('button[aria-label="切换浅色主题"]')!.click();
    await flushPromises();
    expect(save).toHaveBeenLastCalledWith({ theme: "light", activeCustomThemeId: "" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    expect(store.settings.customThemes).toHaveLength(1);
  });
});

describe("个人面板键盘焦点", () => {
  it("确认弹窗打开时让出焦点和按键，暂停抽屉手势，取消后恢复焦点约束", async () => {
    const drawer = await openDrawer();
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    await drawer.setProps({ suspended: true });
    expect(
      document.querySelector(".profile-backdrop")!.hasAttribute("inert"),
    ).toBe(true);
    opener.focus();
    expect(document.activeElement).toBe(opener);
    for (const key of ["Escape", "Tab"]) {
      const event = new KeyboardEvent("keydown", { key, cancelable: true });
      document.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    const cover = document.querySelector(".profile-cover")!;
    pointer(cover, "pointerdown", 260, 20);
    pointer(cover, "pointermove", 20, 20);
    pointer(cover, "pointerup", 20, 20);
    expect(drawer.emitted("close")).toBeUndefined();
    expect(panel.style.transform).toBe("translate3d(0px, 0, 0)");
    await drawer.setProps({ suspended: false });
    expect(
      document.querySelector(".profile-backdrop")!.hasAttribute("inert"),
    ).toBe(false);
    panel.focus();
    opener.focus();
    expect(document.activeElement).toBe(panel);
  });
  it("7px 后即可跟手，6px 以内保留点击容差", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    pointer(cover, "pointerdown", 230, 20, { time: 0 });
    pointer(cover, "pointermove", 224, 20, { time: 16 });
    expect(panel.style.transform).toBe("translate3d(0px, 0, 0)");
    pointer(cover, "pointermove", 223, 20, { time: 32 });
    expect(panel.style.transform).toBe("translate3d(-7px, 0, 0)");
    await drawer.vm.$nextTick();
    expect(panel.classList.contains("is-dragging")).toBe(true);
    pointer(window, "pointercancel", 223, 20, { time: 40 });
    expect(drawer.emitted("close")).toBeUndefined();
  });
  it("距离较短的快速轻扫也会关闭，滑出完成前不发关闭事件", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    pointer(cover, "pointerdown", 230, 20, { time: 0 });
    pointer(cover, "pointermove", 220, 20, { time: 16 });
    pointer(cover, "pointerup", 194, 20, { time: 60 });
    await drawer.vm.$nextTick();
    expect(panel.classList.contains("is-closing")).toBe(true);
    expect(panel.style.transform).toBe("translate3d(-420px, 0, 0)");
    expect(drawer.emitted("close")).toBeUndefined();
    endSlide(cover as HTMLElement);
    expect(drawer.emitted("close")).toBeUndefined();
    endSlide();
    expect(drawer.emitted("close")).toHaveLength(1);
    endSlide();
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("快速移动后停住再松手，不能使用过期速度误关闭", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    pointer(cover, "pointerdown", 230, 20, { time: 0 });
    pointer(cover, "pointermove", 190, 20, { time: 40 });
    pointer(cover, "pointerup", 190, 20, { time: 260 });
    expect(drawer.emitted("close")).toBeUndefined();
    expect(
      document.querySelector<HTMLElement>(".profile-drawer")!.style.transform,
    ).toBe("translate3d(0px, 0, 0)");
  });
  it("超过距离后向右反拉可撤回，重新向左拉动仍可关闭", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    pointer(cover, "pointerdown", 230, 20, { time: 0 });
    pointer(cover, "pointermove", 80, 20, { time: 80 });
    pointer(cover, "pointermove", 110, 20, { time: 105 });
    pointer(cover, "pointerup", 110, 20, { time: 120 });
    expect(drawer.emitted("close")).toBeUndefined();
    pointer(cover, "pointerdown", 230, 20, { time: 200 });
    pointer(cover, "pointermove", 80, 20, { time: 280 });
    pointer(cover, "pointermove", 110, 20, { time: 305 });
    pointer(cover, "pointermove", 60, 20, { time: 340 });
    pointer(cover, "pointerup", 60, 20, { time: 350 });
    endSlide();
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("transitionend 缺失时有限时收尾，卸载后不补发关闭事件", async () => {
    const onClose = vi.fn();
    const drawer = await openDrawer({ onClose });
    vi.useFakeTimers();
    const cover = document.querySelector(".profile-cover")!;
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointerup", 100, 20);
    expect(drawer.emitted("close")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(300);
    expect(onClose).toHaveBeenCalledOnce();
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointerup", 100, 20);
    drawer.unmount();
    wrapper = undefined;
    await vi.advanceTimersByTimeAsync(300);
    expect(onClose).toHaveBeenCalledOnce();
  });
  it("减少动态效果时立即关闭，不等待滑出动画", async () => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: query === "(prefers-reduced-motion: reduce)",
      })),
    );
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointerup", 100, 20);
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("个人功能与设置整行允许左滑，松手后的兼容点击不误导航", async () => {
    const drawer = await openDrawer();
    const target = document.querySelector<HTMLElement>(
      ".profile-links a span",
    )!;
    const link = target.closest("a")!;
    pointer(target, "pointerdown", 230, 20);
    pointer(target, "pointermove", 100, 20);
    pointer(target, "pointerup", 100, 20);
    const click = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    link.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(drawer.emitted("close")).toBeUndefined();
    endSlide();
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("内容区域左滑跟手拖动并关闭，垂直滚动不能中途变成关闭手势", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 220, 100);
    pointer(cover, "pointerup", 100, 25);
    expect(drawer.emitted("close")).toBeUndefined();
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 100, 25);
    await drawer.vm.$nextTick();
    expect(panel.style.transform).toBe("translate3d(-130px, 0, 0)");
    expect(panel.classList.contains("is-dragging")).toBe(true);
    pointer(cover, "pointerup", 100, 25);
    expect(drawer.emitted("close")).toBeUndefined();
    await drawer.vm.$nextTick();
    expect(panel.style.transform).toBe("translate3d(-420px, 0, 0)");
    expect(panel.classList.contains("is-closing")).toBe(true);
    endSlide();
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("短滑、右滑和取消手势会回位而不关闭", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 180, 20);
    await drawer.vm.$nextTick();
    expect(panel.style.transform).toBe("translate3d(-50px, 0, 0)");
    pointer(window, "pointerup", 180, 20);
    await drawer.vm.$nextTick();
    expect(panel.style.transform).toBe("translate3d(0px, 0, 0)");
    expect(panel.classList.contains("is-dragging")).toBe(false);
    pointer(cover, "pointerdown", 100, 20);
    pointer(cover, "pointermove", 230, 20);
    pointer(cover, "pointerup", 230, 20);
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 100, 20);
    pointer(window, "pointercancel", 100, 20);
    pointer(window, "pointerup", 100, 20);
    await drawer.vm.$nextTick();
    expect(panel.style.transform).toBe("translate3d(0px, 0, 0)");
    expect(drawer.emitted("close")).toBeUndefined();
  });
  it.each(["button", "input", "textarea", "a", "editable"])(
    "%s 控件上的左滑不关闭个人主页",
    async (kind) => {
      const drawer = await openDrawer();
      const target = document.createElement(kind === "editable" ? "div" : kind);
      if (kind === "editable")
        target.setAttribute("contenteditable", "plaintext-only");
      if (kind === "a") target.setAttribute("href", "#");
      document.querySelector(".profile-content")!.append(target);
      pointer(target, "pointerdown", 230, 20);
      pointer(target, "pointermove", 100, 20);
      pointer(target, "pointerup", 100, 20);
      expect(drawer.emitted("close")).toBeUndefined();
    },
  );
  it("选择文本时或拖动中开始选择文本，左滑都不会关闭", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    const selection = window.getSelection()!;
    let selected = "已选择的个人名称";
    vi.spyOn(selection, "toString").mockImplementation(() => selected);
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 100, 20);
    pointer(cover, "pointerup", 100, 20);
    expect(drawer.emitted("close")).toBeUndefined();
    selected = "";
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 200, 20);
    selected = "拖动时选中的片段";
    pointer(cover, "pointermove", 100, 20);
    pointer(cover, "pointerup", 100, 20);
    expect(drawer.emitted("close")).toBeUndefined();
  });
  it("拖动后落在链接上的兼容点击被消耗，下次主动点击仍正常", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    const link =
      document.querySelector<HTMLAnchorElement>(".profile-footer a")!;
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 180, 20);
    pointer(link, "pointerup", 180, 20);
    const compatClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      detail: 1,
    });
    link.dispatchEvent(compatClick);
    expect(compatClick.defaultPrevented).toBe(true);
    expect(drawer.emitted("close")).toBeUndefined();
    pointer(link, "pointerdown", 180, 20);
    pointer(link, "pointerup", 180, 20);
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
    );
    await flushPromises();
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("多指触摸取消当前手势，全部松开后可重新单指关闭", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 200, 20);
    pointer(document.body, "pointerdown", 210, 40, { id: 2, primary: false });
    pointer(cover, "pointermove", 100, 20);
    pointer(window, "pointerup", 100, 20);
    pointer(window, "pointerup", 210, 40, { id: 2, primary: false });
    expect(drawer.emitted("close")).toBeUndefined();
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointerup", 100, 20);
    endSlide();
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("拖动没有产生尾随点击时，下一次独立点击也不会被吞", async () => {
    const drawer = await openDrawer();
    const cover = document.querySelector(".profile-cover")!;
    const link =
      document.querySelector<HTMLAnchorElement>(".profile-footer a")!;
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointermove", 180, 20);
    pointer(cover, "pointerup", 180, 20);
    pointer(link, "pointerdown", 180, 20);
    pointer(link, "pointerup", 180, 20);
    link.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }),
    );
    await flushPromises();
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it.each([{ pointerType: "mouse" }, { primary: false }, { button: 2 }])(
    "非触摸主指或非主键不启动关闭手势：%j",
    async (options) => {
      const drawer = await openDrawer();
      const cover = document.querySelector(".profile-cover")!;
      pointer(cover, "pointerdown", 230, 20, options);
      pointer(cover, "pointermove", 100, 20, options);
      pointer(cover, "pointerup", 100, 20, options);
      expect(drawer.emitted("close")).toBeUndefined();
    },
  );
  it("没有可见叉号，打开聚焦面板，外部焦点会收回，关闭后回到入口", async () => {
    const drawer = await openDrawer();
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    expect(document.querySelector(".profile-close,.lucide-x")).toBeNull();
    expect(panel.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(panel);
    opener.focus();
    expect(document.activeElement).toBe(panel);
    drawer.unmount();
    wrapper = undefined;
    expect(document.activeElement).toBe(opener);
  });

  it("切换主题期间保留当前按钮焦点并避免重复保存", async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const save = vi
      .spyOn(useWorkspaceStore(), "setSettings")
      .mockImplementation(() => pending);
    await openDrawer();
    const theme = document.querySelector<HTMLButtonElement>(
      'button[aria-label="切换深色主题"]',
    )!;
    document.querySelector<HTMLDetailsElement>(".profile-themes")!.open = true;
    theme.focus();
    theme.click();
    await flushPromises();
    expect(theme.getAttribute("aria-disabled")).toBe("true");
    expect(theme.disabled).toBe(false);
    expect(document.activeElement).toBe(theme);
    theme.click();
    expect(save).toHaveBeenCalledTimes(1);
    finish();
    await flushPromises();
    expect(theme.getAttribute("aria-disabled")).toBe("false");
    expect(document.activeElement).toBe(theme);
  });

  it("Tab 和 Shift+Tab 在面板首尾循环，Escape 发出关闭事件", async () => {
    // jsdom 不计算布局，这里只为键盘边界测试声明元素可见。
    vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([
      { width: 1, height: 1 },
    ] as unknown as DOMRectList);
    const drawer = await openDrawer();
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    const first = document.querySelector<HTMLButtonElement>(
      '[aria-label="更换个人封面"]',
    )!;
    const last = document.querySelector<HTMLAnchorElement>(
      '.profile-footer a[href="/settings/data"]',
    )!;
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", cancelable: true }),
    );
    expect(document.activeElement).toBe(first);
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(last);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", cancelable: true }),
    );
    expect(document.activeElement).toBe(first);
    panel.focus();
    document.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: true,
        cancelable: true,
      }),
    );
    expect(document.activeElement).toBe(last);
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", cancelable: true }),
    );
    expect(drawer.emitted("close")).toHaveLength(1);
  });
  it("无可见可聚焦控件时 Tab 焦点仍留在面板", async () => {
    const drawer = await openDrawer();
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    const tab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(panel);
    expect(drawer.emitted("close")).toBeUndefined();
  });
  it("遮罩、辅助关闭入口及 Android 返回转发的 Escape 均可关闭", async () => {
    const drawer = await openDrawer();
    document.querySelector<HTMLElement>(".profile-backdrop")!.click();
    expect(drawer.emitted("close")).toHaveLength(1);
    const assistiveClose =
      document.querySelector<HTMLButtonElement>(".profile-dismiss")!;
    expect(assistiveClose.tabIndex).toBe(-1);
    assistiveClose.click();
    expect(drawer.emitted("close")).toHaveLength(2);
    document.querySelector<HTMLElement>(".profile-drawer")!.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(drawer.emitted("close")).toHaveLength(3);
  });
});

describe("首页手势控制的个人面板预览", () => {
  it("openingOffset 同步位移和遮罩，预览期间不抢焦点或拦截 Tab", async () => {
    const drawer = await openDrawer({ openingOffset: -420 });
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    const backdrop = document.querySelector<HTMLElement>(".profile-backdrop")!;
    const cover = document.querySelector(".profile-cover")!;
    expect(panel.style.transform).toBe("translate3d(-420px, 0, 0)");
    expect(backdrop.style.getPropertyValue("--profile-backdrop-alpha")).toBe(
      "0",
    );
    expect(document.activeElement).toBe(opener);
    const tab = new KeyboardEvent("keydown", { key: "Tab", cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    pointer(cover, "pointerdown", 230, 20);
    pointer(cover, "pointerup", 100, 20);
    expect(drawer.emitted("close")).toBeUndefined();
    await drawer.setProps({ openingOffset: -210 });
    expect(panel.style.transform).toBe("translate3d(-210px, 0, 0)");
    expect(
      Number(backdrop.style.getPropertyValue("--profile-backdrop-alpha")),
    ).toBeCloseTo(1 / 6);
    await drawer.setProps({ openingOffset: 0 });
    expect(document.activeElement).toBe(opener);
    await drawer.setProps({ openingOffset: undefined });
    await flushPromises();
    expect(document.activeElement).toBe(panel);
    expect(panel.getAttribute("aria-modal")).toBe("true");
    opener.focus();
    expect(document.activeElement).toBe(panel);
    drawer.unmount();
    wrapper = undefined;
    expect(document.activeElement).toBe(opener);
  });
  it("预览取消时不抢回已移动的焦点，外部偏移会限制在面板宽度内", async () => {
    const drawer = await openDrawer({ openingOffset: -1000 });
    const panel = document.querySelector<HTMLElement>(".profile-drawer")!;
    expect(panel.style.transform).toBe("translate3d(-420px, 0, 0)");
    await drawer.setProps({ openingOffset: 100 });
    expect(panel.style.transform).toBe("translate3d(0px, 0, 0)");
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    expect(document.activeElement).toBe(other);
    drawer.unmount();
    wrapper = undefined;
    expect(document.activeElement).toBe(other);
  });
});

describe("个人封面编辑", () => {
  const picture =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

  function uploadFile() {
    const input = document.querySelector<HTMLInputElement>(
      'input[aria-label="个人封面文件"]',
    )!;
    Object.defineProperty(input, "files", {
      value: [new File(["图片"], "封面.png", { type: "image/png" })],
      configurable: true,
    });
    input.dispatchEvent(new Event("change"));
  }

  it("上传失败沿用红色浮动提示并显示在个人面板上方，保留原封面", async () => {
    const message = "背景文件不能为空，且不能超过 10 MB。";
    vi.spyOn(backgroundMedia, "prepareBackground").mockRejectedValue(new Error(message));
    const store = useWorkspaceStore();
    store.settings.userCover = picture;
    const save = vi.spyOn(store, "setSettings");
    const notify = vi.spyOn(store, "notify");
    const drawer = await openDrawer();
    uploadFile();
    await flushPromises();
    const error = document.querySelector<HTMLElement>(".profile-cover-error.app-toast.error[role='alert']");
    expect(error?.textContent?.trim()).toBe(message);
    expect(document.body.contains(error)).toBe(true);
    expect(error?.closest(".profile-backdrop, .profile-drawer, #app")).toBeNull();
    expect(document.querySelector('[aria-label="更换个人封面"]')?.getAttribute("aria-describedby")).toBe(error?.id);
    expect(document.querySelector<HTMLImageElement>(".profile-cover-image")?.src).toBe(picture);
    expect(document.querySelector(".profile-cover")?.getAttribute("aria-busy")).toBe("false");
    expect(drawer.emitted("close")).toBeUndefined();
    expect(store.settings.userCover).toBe(picture);
    expect(save).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("浮动提示自动消失，再次上传失败会重新计时", async () => {
    vi.useFakeTimers();
    vi.spyOn(backgroundMedia, "prepareBackground")
      .mockRejectedValueOnce(new Error("背景文件不能超过 10 MB。"))
      .mockRejectedValueOnce(new Error("背景时长不能超过 10 秒。"));
    const notify = vi.spyOn(useWorkspaceStore(), "notify");
    await openDrawer();
    uploadFile();
    await flushPromises();
    await vi.advanceTimersByTimeAsync(4000);
    expect(document.querySelector(".profile-cover-error")?.textContent).toContain("10 MB");
    uploadFile();
    await flushPromises();
    await vi.advanceTimersByTimeAsync(800);
    expect(document.querySelector(".profile-cover-error")?.textContent).toContain("10 秒");
    await vi.advanceTimersByTimeAsync(3999);
    expect(document.querySelector(".profile-cover-error")).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(document.querySelector(".profile-cover-error")).toBeNull();
    expect(document.querySelector('[aria-label="更换个人封面"]')?.hasAttribute("aria-describedby")).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("关闭个人面板立即清除已有提示，主页和重开的面板均无残留", async () => {
    vi.spyOn(backgroundMedia, "prepareBackground").mockRejectedValue(new Error("背景文件不能超过 10 MB。"));
    const notify = vi.spyOn(useWorkspaceStore(), "notify");
    const drawer = await openDrawer();
    uploadFile();
    await flushPromises();
    expect(document.querySelector(".profile-cover-error")).not.toBeNull();
    document.querySelector<HTMLButtonElement>('[aria-label="关闭个人面板"]')!.click();
    await flushPromises();
    expect(drawer.emitted("close")).toHaveLength(1);
    expect(document.querySelector(".profile-cover-error")).toBeNull();
    drawer.unmount();
    wrapper = undefined;
    await openDrawer();
    expect(document.querySelector(".profile-cover-error")).toBeNull();
    expect(notify).not.toHaveBeenCalled();
  });

  it("服务端保存失败也留在个人面板，重新选择成功后清除错误", async () => {
    vi.spyOn(backgroundMedia, "prepareBackground").mockResolvedValue(picture);
    const store = useWorkspaceStore();
    const save = vi.spyOn(store, "setSettings").mockRejectedValueOnce(new Error("封面保存失败，请重试。"))
      .mockImplementationOnce(async (value) => { Object.assign(store.settings, value); });
    const notify = vi.spyOn(store, "notify");
    const drawer = await openDrawer();
    uploadFile();
    await flushPromises();
    expect(document.querySelector(".profile-cover-error")?.textContent).toContain("封面保存失败");
    expect(drawer.emitted("close")).toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
    uploadFile();
    await flushPromises();
    expect(document.querySelector(".profile-cover-error")).toBeNull();
    expect(save).toHaveBeenCalledTimes(2);
    expect(store.settings.userCover).toBe(picture);
    expect(notify).not.toHaveBeenCalled();
  });

  it("退出个人面板后迟到的上传失败不出现在主页或重开的面板", async () => {
    let fail!: (cause: Error) => void;
    vi.spyOn(backgroundMedia, "prepareBackground").mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    const store = useWorkspaceStore();
    const notify = vi.spyOn(store, "notify");
    const save = vi.spyOn(store, "setSettings");
    const drawer = await openDrawer();
    uploadFile();
    drawer.unmount();
    wrapper = undefined;
    await openDrawer();
    fail(new Error("背景文件不能超过 10 MB。"));
    await flushPromises();
    expect(document.querySelector(".profile-cover-error")).toBeNull();
    expect(notify).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("上传图片优先于主题背景，只保留更换封面入口", async () => {
    vi.spyOn(backgroundMedia, "prepareBackground").mockResolvedValue(picture);
    const store = useWorkspaceStore();
    const save = vi
      .spyOn(store, "setSettings")
      .mockImplementation(async (value) => {
        Object.assign(store.settings, value);
      });
    await openDrawer();
    uploadFile();
    await flushPromises();
    expect(save).toHaveBeenCalledWith({ userCover: picture });
    expect(
      document.querySelector<HTMLImageElement>(".profile-cover-image")?.src,
    ).toBe(picture);
    store.settings.theme = "starry";
    await flushPromises();
    expect(document.querySelector(".profile-cover-image")).not.toBeNull();
    expect(
      document.querySelector('button[aria-label="恢复默认封面"]'),
    ).toBeNull();
    expect(document.querySelectorAll(".cover-actions button")).toHaveLength(1);
    expect(
      document.querySelector('button[aria-label="更换个人封面"]'),
    ).not.toBeNull();
    expect(store.settings.userCover).toBe(picture);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("关闭面板后未完成的图片解码不会覆盖本地设置", async () => {
    let finish!: (value: string) => void;
    vi.spyOn(backgroundMedia, "prepareBackground").mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const save = vi.spyOn(useWorkspaceStore(), "setSettings");
    const drawer = await openDrawer();
    uploadFile();
    drawer.unmount();
    wrapper = undefined;
    finish(picture);
    await flushPromises();
    expect(save).not.toHaveBeenCalled();
  });
});
