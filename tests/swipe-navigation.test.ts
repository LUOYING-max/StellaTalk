import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import {
  createSwipeNavigation,
  type SwipeDestination,
} from "../src/core/platform/swipe-navigation";

let router: Router;
let handlers: ReturnType<typeof createSwipeNavigation>;
let surface: HTMLElement;
const blocked = vi.fn(() => false);
const openProfile = vi.fn();
const navigated = vi.fn(async (_direction: "left" | "right") => {});
const drag = vi.fn();
const settle = vi.fn(
  async (
    _offset: number,
    _duration: number,
    _destination?: SwipeDestination,
  ) => {},
);
const reset = vi.fn();
let mobile = true;
let now = 1000;
let width = 390;

function pointer(
  x: number,
  y: number,
  target: Element = surface,
  overrides: Partial<PointerEvent> = {},
) {
  return {
    clientX: x,
    clientY: y,
    target,
    currentTarget: surface,
    pointerId: 1,
    pointerType: "touch",
    isPrimary: true,
    button: 0,
    cancelable: true,
    timeStamp: now,
    preventDefault: vi.fn(),
    ...overrides,
  } as unknown as PointerEvent;
}

async function swipe(direction: "left" | "right", target?: Element) {
  const x = direction === "left" ? 260 : 40;
  const end = direction === "left" ? 40 : 260;
  handlers.begin(pointer(x, 180, target));
  now += 150;
  handlers.move(pointer(end, 182, target));
  now += 20;
  await handlers.finish(pointer(end, 182, target));
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function trailingClick() {
  const event = new MouseEvent("click", { detail: 1, cancelable: true });
  handlers.guardClick(event);
  return event;
}

beforeEach(async () => {
  vi.clearAllMocks();
  blocked.mockReturnValue(false);
  settle.mockReset().mockResolvedValue();
  navigated.mockReset().mockResolvedValue();
  mobile = true;
  now = 1000;
  width = 390;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  vi.stubGlobal("matchMedia", () => ({ matches: mobile }));
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      "/chats",
      "/chats/:id",
      "/settings/computer",
      "/moments",
      "/profile",
      "/spaces/:id/edit",
      "/settings/data",
      "/settings/connections",
      "/settings/personas",
      "/tasks/:id/edit",
    ].map((path) => ({ path, component: { template: "<div />" } })),
  });
  await router.push("/chats");
  handlers = createSwipeNavigation({
    router,
    blocked,
    openProfile,
    navigated,
    drag,
    settle,
    reset,
    width: () => width,
  });
  surface = document.createElement("div");
  document.body.append(surface);
});

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("移动端页面滑动", () => {
  it("依次切换消息、联系人、主机、动态，消息右滑打开统一个人主页", async () => {
    await swipe("right");
    expect(openProfile).toHaveBeenCalledOnce();
    expect(router.currentRoute.value.fullPath).toBe("/chats");
    for (const target of [
      "/chats?panel=contacts",
      "/settings/computer",
      "/moments",
    ]) {
      await swipe("left");
      expect(router.currentRoute.value.fullPath).toBe(target);
    }
    await swipe("left");
    expect(router.currentRoute.value.fullPath).toBe("/moments");
    for (const target of [
      "/settings/computer",
      "/chats?panel=contacts",
      "/chats",
    ]) {
      await swipe("right");
      expect(router.currentRoute.value.fullPath).toBe(target);
    }
    expect(navigated.mock.calls.map(([direction]) => direction)).toEqual([
      "left",
      "left",
      "left",
      "right",
      "right",
      "right",
    ]);
  });

  it("私聊或群聊右滑回列表，左滑不切走当前对话", async () => {
    await router.push("/chats/group-chat");
    await swipe("left");
    expect(router.currentRoute.value.path).toBe("/chats/group-chat");
    await swipe("right");
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it.each(["/spaces/new/edit", "/tasks/new/edit"])(
    "编辑页 %s 不通过滑动丢失表单",
    async (path) => {
      await router.push(path);
      await swipe("left");
      await swipe("right");
      expect(router.currentRoute.value.path).toBe(path);
    },
  );

  it("纵向滚动、斜滑和同时间戳的短滑均不触发切页", async () => {
    handlers.begin(pointer(230, 100));
    handlers.move(pointer(225, 160));
    await handlers.finish(pointer(40, 160));
    for (const [dx, dy] of [
      [40, 2],
      [100, 90],
    ]) {
      handlers.begin(pointer(230, 100));
      await handlers.finish(pointer(230 - dx!, 100 + dy!));
    }
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(navigated).not.toHaveBeenCalled();
  });

  it.each([
    "input",
    "textarea",
    "select",
    "button",
    "a",
    "label",
    "summary",
    "canvas",
    "pre",
  ])("不接管 %s 上的手势", async (tag) => {
    const control = document.createElement(tag);
    surface.append(control);
    await swipe("left", control);
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("联系人整行可滑动切页，滑动后的点击不会打开私聊", async () => {
    await router.push("/chats?panel=contacts");
    const contact = document.createElement("button");
    contact.className = "contact-row";
    const name = document.createElement("strong");
    contact.append(name);
    surface.append(contact);
    await swipe("left", name);
    expect(router.currentRoute.value.path).toBe("/settings/computer");
    const click = new MouseEvent("click", { detail: 1, cancelable: true });
    handlers.guardClick(click);
    expect(click.defaultPrevented).toBe(true);
  });

  it.each([
    ["/settings/data?section=appearance", "/settings/data"],
    ["/settings/data?section=chat", "/settings/data"],
    ["/settings/data?section=backup", "/settings/data"],
    ["/settings/data?section=diagnostics", "/settings/data"],
    ["/settings/data?section=privacy", "/settings/data"],
    ["/settings/data?section=background", "/settings/data?section=chat"],
    ["/chats/official-feedback", "/settings/data"],
  ])(
    "settings screen %s swipes right to %s without switching tabs",
    async (path, parent) => {
      await router.push(path);
      const push = vi.spyOn(router, "push");
      const replace = vi.spyOn(router, "replace");
      await swipe("left");
      expect(router.currentRoute.value.fullPath).toBe(path);
      await swipe("right");
      expect(router.currentRoute.value.fullPath).toBe(parent);
      expect(replace).toHaveBeenCalledExactlyOnceWith(parent);
      expect(push).not.toHaveBeenCalled();
      expect(openProfile).not.toHaveBeenCalled();
      expect(settle).toHaveBeenLastCalledWith(390, expect.any(Number), {
        direction: "right",
        path: parent,
      });
    },
  );

  it("后台通知逐级右滑回聊天设置和设置首页，首页不进入横向tab切换", async () => {
    await router.push("/settings/data?section=background");
    await swipe("right");
    expect(router.currentRoute.value.fullPath).toBe(
      "/settings/data?section=chat",
    );
    await swipe("right");
    expect(router.currentRoute.value.fullPath).toBe("/settings/data");
    await swipe("right");
    expect(router.currentRoute.value.fullPath).toBe("/settings/data");
    expect(openProfile).not.toHaveBeenCalled();
  });

  it.each([
    "/settings/data?section=profile",
    "/settings/connections",
    "/settings/personas",
  ])("设置子页 %s 保留表单，不通过横滑切走", async (path) => {
    await router.push(path);
    await swipe("left");
    expect(router.currentRoute.value.fullPath).toBe(path);
    await swipe("right");
    expect(router.currentRoute.value.fullPath).toBe(path);
  });

  it("会话行右滑正常打开个人主页，横向内容保留自己的滚动", async () => {
    const row = document.createElement("article");
    row.className = "recent-row";
    surface.append(row);
    await swipe("right", row);
    expect(openProfile).toHaveBeenCalledOnce();
    expect(trailingClick().defaultPrevented).toBe(true);
    surface.style.overflowX = "auto";
    Object.defineProperties(surface, {
      scrollWidth: { value: 700 },
      clientWidth: { value: 350 },
    });
    await swipe("left");
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("弹层打开、选择文字、取消及多指操作不会切页", async () => {
    blocked.mockReturnValue(true);
    await swipe("left");
    blocked.mockReturnValue(false);
    handlers.begin(pointer(260, 180));
    blocked.mockReturnValue(true);
    await handlers.finish(pointer(40, 180));
    blocked.mockReturnValue(false);
    handlers.begin(pointer(260, 180));
    handlers.cancel();
    await handlers.finish(pointer(40, 180));
    handlers.begin(pointer(260, 180));
    handlers.begin(
      pointer(200, 180, surface, { pointerId: 2, isPrimary: false }),
    );
    await handlers.finish(pointer(40, 180));
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "选中的文字",
    } as Selection);
    await swipe("left");
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("桌面、鼠标拖动以及手势期间的路由变化不触发切页", async () => {
    mobile = false;
    await swipe("left");
    mobile = true;
    handlers.begin(pointer(260, 180, surface, { pointerType: "mouse" }));
    await handlers.finish(pointer(40, 180, surface, { pointerType: "mouse" }));
    handlers.begin(pointer(260, 180));
    await router.push("/settings/computer");
    await handlers.finish(pointer(40, 180));
    expect(router.currentRoute.value.path).toBe("/settings/computer");
    expect(navigated).not.toHaveBeenCalled();
  });

  it("消费滑动后的兼容点击，但保留键盘操作和普通点击", async () => {
    await swipe("left");
    const keyboardClick = new MouseEvent("click", {
      detail: 0,
      cancelable: true,
    });
    handlers.guardClick(keyboardClick);
    expect(keyboardClick.defaultPrevented).toBe(false);
    const ghost = new MouseEvent("click", { detail: 1, cancelable: true });
    handlers.guardClick(ghost);
    expect(ghost.defaultPrevented).toBe(true);
    const normal = new MouseEvent("click", { detail: 1, cancelable: true });
    handlers.guardClick(normal);
    expect(normal.defaultPrevented).toBe(false);
  });

  it("没有尾随点击时，下一次独立触摸不被吞掉", async () => {
    await swipe("left");
    const button = document.createElement("button");
    surface.append(button);
    handlers.begin(pointer(120, 180, button));
    await handlers.finish(pointer(120, 180, button));
    const click = new MouseEvent("click", { detail: 1, cancelable: true });
    handlers.guardClick(click);
    expect(click.defaultPrevented).toBe(false);
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it("达到 7px 且横向明显占优才锁定，锁定后实时跟随手指", async () => {
    const capture = vi.fn();
    Object.defineProperty(surface, "setPointerCapture", { value: capture });
    handlers.begin(pointer(260, 180));
    const short = pointer(254, 180);
    handlers.move(short);
    expect(drag).not.toHaveBeenCalled();
    expect(short.preventDefault).not.toHaveBeenCalled();
    handlers.move(pointer(250, 189));
    expect(drag).not.toHaveBeenCalled();
    const lock = pointer(248, 185);
    handlers.move(lock);
    expect(capture).toHaveBeenCalledWith(1);
    expect(lock.preventDefault).toHaveBeenCalledOnce();
    expect(drag).toHaveBeenLastCalledWith(-12, {
      direction: "left",
      path: "/chats?panel=contacts",
    });
    handlers.move(pointer(205, 189));
    expect(drag).toHaveBeenLastCalledWith(-55, expect.any(Object));
    await handlers.finish(pointer(205, 189));
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(settle).toHaveBeenLastCalledWith(
      0,
      expect.any(Number),
      expect.any(Object),
    );
  });

  it("旧 WebView 不支持指针捕获时仍可完成滑动", async () => {
    Object.defineProperty(surface, "setPointerCapture", {
      value: () => {
        throw new Error("unsupported");
      },
    });
    await swipe("left");
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it.each([
    [200, 51, false],
    [200, 52, true],
    [390, 85, false],
    [390, 86, true],
    [700, 95, false],
    [700, 96, true],
  ])(
    "宽度 %ipx 慢拖 %ipx 的提交结果为 %s",
    async (viewportWidth, distance, commits) => {
      width = viewportWidth as number;
      handlers.begin(pointer(260, 180));
      now += 500;
      handlers.move(pointer(260 - (distance as number), 180));
      now += 100;
      await handlers.finish(pointer(260 - (distance as number), 180));
      expect(router.currentRoute.value.fullPath).toBe(
        commits ? "/chats?panel=contacts" : "/chats",
      );
      expect(settle.mock.lastCall![0]).toBe(commits ? -width : 0);
    },
  );

  it("速度使用硬件事件时间戳，主线程延迟处理不把快扫误判成慢拖", async () => {
    handlers.begin(pointer(260, 180, surface, { timeStamp: 0 }));
    now += 10000;
    handlers.move(pointer(230, 180, surface, { timeStamp: 6 }));
    now += 10000;
    await handlers.finish(pointer(200, 180, surface, { timeStamp: 12 }));
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it("同批处理的慢速硬件事件不会被相同 Date.now 误判成快扫", async () => {
    handlers.begin(pointer(260, 180, surface, { timeStamp: 0 }));
    handlers.move(pointer(230, 180, surface, { timeStamp: 150 }));
    await handlers.finish(pointer(200, 180, surface, { timeStamp: 300 }));
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(settle.mock.lastCall![0]).toBe(0);
  });

  it.each([undefined, Number.NaN, Number.POSITIVE_INFINITY, -1])(
    "缺失或无效的事件时间戳 %s 才回退到 Date.now",
    async (timeStamp) => {
      handlers.begin(pointer(260, 180, surface, { timeStamp }));
      now += 6;
      handlers.move(pointer(230, 180, surface, { timeStamp }));
      now += 6;
      await handlers.finish(pointer(200, 180, surface, { timeStamp }));
      expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
    },
  );

  it("短促甩动可以提交，低于 24px 的动作仍回弹", async () => {
    handlers.begin(pointer(260, 180));
    now += 20;
    handlers.move(pointer(240, 180));
    now += 20;
    await handlers.finish(pointer(235, 180));
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
    handlers.begin(pointer(260, 180));
    now += 20;
    await handlers.finish(pointer(237, 180));
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
    expect(settle.mock.lastCall![0]).toBe(0);
  });

  it.each([
    [0, false],
    [3, false],
    [4, true],
    [12, true],
  ])(
    "高刷新率下 %ims 的 60px 轻扫提交为 %s，瞬时事件不计算速度",
    async (elapsed, commits) => {
      handlers.begin(pointer(260, 180));
      now += Math.floor((elapsed as number) / 2);
      handlers.move(pointer(230, 180));
      now += Math.ceil((elapsed as number) / 2);
      await handlers.finish(pointer(200, 180));
      expect(router.currentRoute.value.fullPath).toBe(
        commits ? "/chats?panel=contacts" : "/chats",
      );
      expect(settle.mock.lastCall![0]).toBe(commits ? -390 : 0);
    },
  );

  it("停止拖动超过速度窗口后不沿用先前的甩动速度", async () => {
    handlers.begin(pointer(260, 180));
    now += 20;
    handlers.move(pointer(225, 180));
    now += 300;
    await handlers.finish(pointer(225, 180));
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(settle.mock.lastCall![0]).toBe(0);
  });

  it("超过距离后反向抬手会回弹，长时间慢拖仍可提交", async () => {
    handlers.begin(pointer(260, 180));
    now += 100;
    handlers.move(pointer(100, 180));
    now += 20;
    await handlers.finish(pointer(120, 180));
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(settle.mock.lastCall![0]).toBe(0);
    handlers.begin(pointer(260, 180));
    now += 1600;
    handlers.move(pointer(150, 180));
    now += 300;
    await handlers.finish(pointer(150, 180));
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it("会话主链接右滑打开个人主页、左滑切到联系人并消费兼容点击", async () => {
    const row = document.createElement("article");
    row.className = "recent-row";
    const link = document.createElement("a");
    link.className = "recent-main";
    const title = document.createElement("strong");
    link.append(title);
    row.append(link);
    surface.append(row);
    await swipe("right", title);
    expect(openProfile).toHaveBeenCalledOnce();
    expect(drag).toHaveBeenLastCalledWith(220, {
      direction: "right",
      profile: true,
    });
    expect(trailingClick().defaultPrevented).toBe(true);
    await swipe("left", title);
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
    expect(trailingClick().defaultPrevented).toBe(true);
  });

  it("会话行先左拖再右移按最终方向打开个人主页", async () => {
    const row = document.createElement("article");
    row.className = "recent-row";
    surface.append(row);
    handlers.begin(pointer(160, 180, row));
    now += 50;
    handlers.move(pointer(140, 180, row));
    now += 200;
    handlers.move(pointer(260, 180, row));
    now += 30;
    await handlers.finish(pointer(270, 180, row));
    expect(openProfile).toHaveBeenCalledOnce();
    expect(router.currentRoute.value.path).toBe("/chats");
  });

  it("弹层或文字选择在拖动途中出现时取消视觉状态", async () => {
    handlers.begin(pointer(260, 180));
    handlers.move(pointer(150, 180));
    reset.mockClear();
    blocked.mockReturnValue(true);
    handlers.move(pointer(100, 180));
    await handlers.finish(pointer(40, 180));
    expect(reset).toHaveBeenCalledOnce();
    blocked.mockReturnValue(false);
    handlers.begin(pointer(260, 180));
    handlers.move(pointer(150, 180));
    vi.spyOn(window, "getSelection").mockReturnValue({
      toString: () => "拖动中选中文字",
    } as Selection);
    await handlers.finish(pointer(40, 180));
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(settle).not.toHaveBeenCalled();
  });

  it("无关指针的移动和抬手不结束当前主指手势", async () => {
    handlers.begin(pointer(260, 180));
    handlers.move(pointer(100, 180, surface, { pointerId: 2 }));
    await handlers.finish(pointer(100, 180, surface, { pointerId: 2 }));
    expect(drag).not.toHaveBeenCalled();
    now += 150;
    await handlers.finish(pointer(100, 180));
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it("子元素转移隐式捕获时的 lostpointercapture 不取消已锁定拖动", async () => {
    const child = document.createElement("div");
    surface.append(child);
    handlers.begin(pointer(260, 180, child));
    handlers.move(pointer(150, 180, child));
    reset.mockClear();
    handlers.lostCapture(pointer(150, 180, child));
    expect(reset).not.toHaveBeenCalled();
    await handlers.finish(pointer(100, 180));
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it("根容器自身丢失指针捕获时才取消拖动并清理视觉状态", async () => {
    handlers.begin(pointer(260, 180));
    handlers.move(pointer(150, 180));
    reset.mockClear();
    handlers.lostCapture(pointer(150, 180));
    expect(reset).toHaveBeenCalledOnce();
    await handlers.finish(pointer(100, 180));
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(settle).not.toHaveBeenCalled();
  });

  it("先完成松手动画，再提交路由和收尾钩子", async () => {
    const animation = deferred();
    settle.mockReturnValueOnce(animation.promise);
    const push = vi.spyOn(router, "push");
    handlers.begin(pointer(260, 180));
    handlers.move(pointer(140, 180));
    reset.mockClear();
    const finished = handlers.finish(pointer(100, 180));
    expect(settle).toHaveBeenCalledWith(-390, expect.any(Number), {
      direction: "left",
      path: "/chats?panel=contacts",
    });
    expect(push).not.toHaveBeenCalled();
    expect(reset).not.toHaveBeenCalled();
    animation.resolve();
    await finished;
    expect(push).toHaveBeenCalledWith("/chats?panel=contacts");
    expect(navigated).toHaveBeenCalledWith("left");
    expect(reset).toHaveBeenCalledOnce();
    expect(settle.mock.invocationCallOrder[0]).toBeLessThan(
      push.mock.invocationCallOrder[0]!,
    );
    expect(push.mock.invocationCallOrder[0]).toBeLessThan(
      navigated.mock.invocationCallOrder[0]!,
    );
    expect(navigated.mock.invocationCallOrder[0]).toBeLessThan(
      reset.mock.invocationCallOrder[0]!,
    );
  });

  it("个人主页也在松手动画完成后才打开", async () => {
    const animation = deferred();
    settle.mockReturnValueOnce(animation.promise);
    handlers.begin(pointer(40, 180));
    const finished = handlers.finish(pointer(260, 180));
    expect(openProfile).not.toHaveBeenCalled();
    animation.resolve();
    await finished;
    expect(openProfile).toHaveBeenCalledOnce();
    expect(navigated).not.toHaveBeenCalled();
  });

  it("快速重复触摸不重复提交，动画结束后可以立即继续切页", async () => {
    const animation = deferred();
    settle.mockReturnValueOnce(animation.promise);
    const push = vi.spyOn(router, "push");
    handlers.begin(pointer(260, 180));
    const finished = handlers.finish(pointer(100, 180));
    handlers.begin(pointer(260, 180));
    await handlers.finish(pointer(100, 180));
    expect(settle).toHaveBeenCalledOnce();
    animation.resolve();
    await finished;
    expect(push).toHaveBeenCalledTimes(1);
    await swipe("left");
    expect(router.currentRoute.value.path).toBe("/settings/computer");
    expect(push).toHaveBeenCalledTimes(2);
  });

  it("无目标回弹可立即被反向手势接管，旧收尾不清除新动画或解锁提交", async () => {
    await router.push("/chats/private");
    const returning = deferred();
    const committing = deferred();
    settle
      .mockReturnValueOnce(returning.promise)
      .mockReturnValueOnce(committing.promise);
    handlers.begin(pointer(260, 180));
    const first = handlers.finish(pointer(100, 180));
    expect(settle).toHaveBeenLastCalledWith(0, expect.any(Number), undefined);

    handlers.begin(pointer(40, 180));
    handlers.move(pointer(160, 180));
    reset.mockClear();
    const second = handlers.finish(pointer(260, 180));
    expect(settle).toHaveBeenCalledTimes(2);
    expect(settle).toHaveBeenLastCalledWith(390, expect.any(Number), {
      direction: "right",
      path: "/chats",
    });

    returning.resolve();
    await first;
    expect(reset).not.toHaveBeenCalled();
    expect(router.currentRoute.value.path).toBe("/chats/private");
    handlers.begin(pointer(260, 180));
    await handlers.finish(pointer(100, 180));
    expect(settle).toHaveBeenCalledTimes(2);
    expect(reset).not.toHaveBeenCalled();

    committing.resolve();
    await second;
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(reset).toHaveBeenCalledOnce();
    await swipe("left");
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it("距离不足的回弹可被新手势接管，重置唤醒旧动画也不会擦掉新拖动", async () => {
    const returning = deferred();
    settle.mockReturnValueOnce(returning.promise);
    handlers.begin(pointer(260, 180));
    const first = handlers.finish(pointer(240, 180));
    expect(settle).toHaveBeenLastCalledWith(0, expect.any(Number), {
      direction: "left",
      path: "/chats?panel=contacts",
    });

    reset.mockImplementationOnce(() => returning.resolve());
    handlers.begin(pointer(40, 180));
    reset.mockClear();
    handlers.move(pointer(120, 180));
    await first;
    expect(reset).not.toHaveBeenCalled();
    expect(drag).toHaveBeenLastCalledWith(80, {
      direction: "right",
      profile: true,
    });
    await handlers.finish(pointer(260, 180));
    expect(openProfile).toHaveBeenCalledOnce();
    expect(reset).toHaveBeenCalledOnce();
  });

  it("被接管的旧回弹失败也不清除当前提交的路由保护", async () => {
    let failReturn!: (error: Error) => void;
    const returning = new Promise<void>((_resolve, reject) => {
      failReturn = reject;
    });
    const committing = deferred();
    settle
      .mockReturnValueOnce(returning)
      .mockReturnValueOnce(committing.promise);
    router.afterEach(() => handlers.routeChanged());
    handlers.begin(pointer(260, 180));
    const first = handlers.finish(pointer(240, 180));
    const firstResult = expect(first).rejects.toThrow("interrupted return");
    handlers.begin(pointer(260, 180));
    const second = handlers.finish(pointer(100, 180));
    reset.mockClear();
    failReturn(new Error("interrupted return"));
    await firstResult;
    expect(reset).not.toHaveBeenCalled();
    committing.resolve();
    await second;
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
    expect(navigated).toHaveBeenCalledExactlyOnceWith("left");
    expect(reset).toHaveBeenCalledOnce();
  });

  it("自己提交的路由通知不取消收尾，外部路由则取消拖动", async () => {
    router.afterEach(() => handlers.routeChanged());
    await swipe("left");
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
    expect(navigated).toHaveBeenCalledOnce();
    handlers.begin(pointer(260, 180));
    handlers.move(pointer(150, 180));
    reset.mockClear();
    await router.push("/settings/data");
    expect(reset).toHaveBeenCalledOnce();
    await handlers.finish(pointer(40, 180));
    expect(router.currentRoute.value.path).toBe("/settings/data");
  });

  it("松手动画期间外部导航不会被稍后完成的手势覆盖", async () => {
    const animation = deferred();
    settle.mockReturnValueOnce(animation.promise);
    router.afterEach(() => handlers.routeChanged());
    handlers.begin(pointer(260, 180));
    const finished = handlers.finish(pointer(100, 180));
    await router.push("/settings/connections");
    animation.resolve();
    await finished;
    expect(router.currentRoute.value.path).toBe("/settings/connections");
    expect(navigated).not.toHaveBeenCalled();
  });

  it("显式取消等待中的动画不提交旧路由，也不重复清理", async () => {
    const animation = deferred();
    settle.mockReturnValueOnce(animation.promise);
    handlers.begin(pointer(260, 180));
    const finished = handlers.finish(pointer(100, 180));
    reset.mockClear();
    handlers.cancel();
    expect(reset).toHaveBeenCalledOnce();
    animation.resolve();
    await finished;
    expect(router.currentRoute.value.path).toBe("/chats");
    expect(reset).toHaveBeenCalledOnce();
    await swipe("left");
    expect(router.currentRoute.value.fullPath).toBe("/chats?panel=contacts");
  });

  it.each(["settle", "router", "navigated"])(
    "%s 失败时清理视觉状态并允许下一次手势",
    async (phase) => {
      const error = new Error(`${phase} failed`);
      if (phase === "settle") settle.mockRejectedValueOnce(error);
      if (phase === "router")
        vi.spyOn(router, "push").mockRejectedValueOnce(error);
      if (phase === "navigated") navigated.mockRejectedValueOnce(error);
      handlers.begin(pointer(260, 180));
      reset.mockClear();
      await expect(handlers.finish(pointer(100, 180))).rejects.toThrow(
        `${phase} failed`,
      );
      expect(reset).toHaveBeenCalledOnce();
      const before = router.currentRoute.value.fullPath;
      await swipe("left");
      expect(router.currentRoute.value.fullPath).not.toBe(before);
    },
  );

  it("短滑回弹也消费尾随点击，保留键盘点击与后续独立点击", async () => {
    handlers.begin(pointer(260, 180));
    await handlers.finish(pointer(240, 180));
    expect(router.currentRoute.value.path).toBe("/chats");
    const keyboard = new MouseEvent("click", { detail: 0, cancelable: true });
    handlers.guardClick(keyboard);
    expect(keyboard.defaultPrevented).toBe(false);
    expect(trailingClick().defaultPrevented).toBe(true);
    expect(trailingClick().defaultPrevented).toBe(false);
    await swipe("left");
    now += 500;
    expect(trailingClick().defaultPrevented).toBe(false);
  });
});
