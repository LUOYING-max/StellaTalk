import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBottomFollower } from "../src/views/chat/bottomFollower";

let frames: Map<number, FrameRequestCallback>;
let time: number;
function advance(count = 1, interval = 16) {
  for (let i = 0; i < count; i++) {
    time += interval;
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(time);
  }
}
function setup(roundPosition = false) {
  let top = 500;
  const element = {
    scrollHeight: 1000,
    clientHeight: 400,
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      const next = Math.max(
        0,
        Math.min(value, this.scrollHeight - this.clientHeight),
      );
      top = roundPosition ? Math.round(next) : next;
    },
  };
  let activeElement: typeof element | undefined = element;
  let follow = true;
  let reduced = false;
  const detach = vi.fn(() => {
    follow = false;
  });
  const follower = createBottomFollower({
    element: () => activeElement,
    shouldFollow: () => follow,
    reducedMotion: () => reduced,
    detach,
  });
  return {
    element,
    follower,
    detach,
    stop: () => {
      follow = false;
    },
    reduce: () => {
      reduced = true;
    },
    remove: () => {
      activeElement = undefined;
    },
  };
}
beforeEach(() => {
  frames = new Map();
  time = 0;
  let nextId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextId, callback);
    return nextId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
});
afterEach(() => vi.unstubAllGlobals());

describe("聊天底部跟随", () => {
  it("首屏和显式定位即时到达，不创建历史滚动动画", () => {
    const { follower, element } = setup();
    follower.request();
    expect(element.scrollTop).toBe(600);
    expect(follower.ownsScroll()).toBe(true);
    expect(frames.size).toBe(0);
  });
  it("流式更新合并为一个动画并追随变化的目标，不重启或倒退", () => {
    const { follower, element } = setup();
    follower.request(true);
    for (let i = 0; i < 100; i++) follower.request(true);
    expect(frames.size).toBe(1);
    advance();
    expect(element.scrollTop).toBeGreaterThan(500);
    expect(element.scrollTop).toBeLessThan(540);
    const first = element.scrollTop;
    element.scrollHeight = 1100;
    follower.request(true);
    advance();
    expect(element.scrollTop).toBeGreaterThan(first);
    advance(40);
    expect(element.scrollTop).toBe(700);
    expect(frames.size).toBe(0);
  });
  it("底部布局变化的浏览器锚点移动不误判为上翻，可继续定位到最新消息", () => {
    const { follower, element, detach } = setup();
    follower.request();
    element.scrollHeight += 204;
    element.scrollTop += 35;
    expect(follower.ownsScroll()).toBe(true);
    follower.request();
    expect(element.scrollTop).toBe(804);
    element.clientHeight -= 70;
    expect(follower.ownsScroll()).toBe(true);
    follower.request();
    expect(element.scrollTop).toBe(874);
    expect(detach).not.toHaveBeenCalled();
    element.scrollTop -= 160;
    expect(follower.ownsScroll()).toBe(false);
  });
  it("未建立可滚动底部前，不把独立的阅读滚动当作布局锚点", () => {
    const { follower, element } = setup();
    element.scrollHeight = 400;
    element.scrollTop = 0;
    follower.request();
    element.scrollHeight = 1200;
    element.scrollTop = 20;
    expect(follower.ownsScroll()).toBe(false);
  });
  it.each([false, true])(
    "平滑跟随%s开始后布局向上锚定仍继续贴底，不从旧坐标跳动",
    (advanceFirst) => {
      const { follower, element, detach } = setup();
      follower.request();
      element.scrollHeight = 1200;
      follower.request(true);
      if (advanceFirst) advance();
      const previous = element.scrollTop;
      element.scrollHeight -= 40;
      element.scrollTop -= 40;
      expect(follower.ownsScroll()).toBe(true);
      advance();
      expect(detach).not.toHaveBeenCalled();
      expect(element.scrollTop).toBeGreaterThan(previous - 40);
      expect(element.scrollTop).toBeLessThan(previous + 10);
      advance(40);
      expect(element.scrollTop).toBe(760);
      expect(frames.size).toBe(0);
    },
  );
  it("用户上滑优先，中止待执行动画且后续分片不抢回底部", () => {
    const { follower, element, detach } = setup();
    follower.request(true);
    advance();
    element.scrollTop = 480;
    advance();
    expect(detach).toHaveBeenCalledOnce();
    expect(element.scrollTop).toBe(480);
    element.scrollHeight = 1400;
    follower.request(true);
    advance(10);
    expect(element.scrollTop).toBe(480);
    expect(frames.size).toBe(0);
  });
  it("高刷新率与整数滚动位置下仍能收敛到最后一像素", () => {
    const { follower, element } = setup(true);
    follower.request(true);
    advance(160, 6);
    expect(element.scrollTop).toBe(600);
    expect(frames.size).toBe(0);
  });
  it("视口扩大导致浏览器夹到新底部时不会误判为用户上滑", () => {
    const { follower, element, detach } = setup();
    follower.request(true);
    advance();
    element.clientHeight = 510;
    element.scrollTop = 490;
    advance();
    expect(detach).not.toHaveBeenCalled();
    expect(element.scrollTop).toBe(490);
    expect(frames.size).toBe(0);
  });
  it("减少动态直接定位，并可即时终止已在进行的动画", () => {
    const { follower, element, reduce } = setup();
    follower.request(true);
    advance();
    reduce();
    follower.request(true);
    expect(element.scrollTop).toBe(600);
    expect(frames.size).toBe(0);
  });
  it("切会话和卸载清理旧帧，不再修改旧滚动区", () => {
    const { follower, element, remove } = setup();
    follower.request(true);
    follower.reset();
    advance(10);
    expect(element.scrollTop).toBe(500);
    expect(follower.ownsScroll()).toBe(false);
    follower.request(true);
    remove();
    advance();
    expect(element.scrollTop).toBe(500);
    expect(frames.size).toBe(0);
  });
  it("失去跟随条件后不会写入滚动位置", () => {
    const { follower, element, stop } = setup();
    follower.request(true);
    stop();
    advance();
    expect(element.scrollTop).toBe(500);
    expect(frames.size).toBe(0);
  });
});
