import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSwipeMotion } from "../src/core/platform/swipe-motion";
import type { SwipeDestination } from "../src/core/platform/swipe-navigation";

const left: SwipeDestination = {
  direction: "left",
  path: "/settings/computer",
};
const right: SwipeDestination = { direction: "right", path: "/chats" };
const profile: SwipeDestination = { direction: "right", profile: true };

let current: HTMLElement;
let neighbor: HTMLElement;
let neighborMounted: boolean;
let motion: ReturnType<typeof createSwipeMotion>;
let callbacks: Map<number, FrameRequestCallback>;
let nextFrame: number;
let now: number;
let reduced: boolean;
const width = vi.fn(() => 390);
const preview = vi.fn();
const profileOffset = vi.fn();

function paint(at = now + 16) {
  now = at;
  const pending = [...callbacks.values()];
  callbacks.clear();
  for (const callback of pending) callback(now);
  return pending.length;
}

function position(element: HTMLElement) {
  const match = /^translate3d\((-?[\d.]+)px, 0, 0\)$/.exec(
    element.style.transform,
  );
  expect(match).not.toBeNull();
  return Number(match![1]);
}

beforeEach(() => {
  vi.clearAllMocks();
  current = document.createElement("section");
  neighbor = document.createElement("section");
  document.body.append(current, neighbor);
  neighborMounted = true;
  callbacks = new Map();
  nextFrame = 0;
  now = 1000;
  reduced = false;
  width.mockReturnValue(390);
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("matchMedia", () => ({ matches: reduced }));
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = ++nextFrame;
    callbacks.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    callbacks.delete(id);
  });
  motion = createSwipeMotion({
    current: () => current,
    neighbor: () => (neighborMounted ? neighbor : undefined),
    width,
    preview,
    profileOffset,
  });
});

afterEach(() => {
  motion.reset();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("跟手滑动的逐帧绘制", () => {
  it("同一帧多次拖动只绘制最新位置，不在移动中重复测宽", () => {
    const currentPaint = vi.spyOn(current.style, "transform", "set");
    const neighborPaint = vi.spyOn(neighbor.style, "transform", "set");
    motion.drag(-25, left);
    motion.drag(-60, left);
    motion.drag(-105, left);
    expect(callbacks.size).toBe(1);
    expect(currentPaint).not.toHaveBeenCalled();
    expect(neighborPaint).not.toHaveBeenCalled();
    expect(width).toHaveBeenCalledOnce();
    expect(preview).toHaveBeenCalledExactlyOnceWith(left);
    expect(paint()).toBe(1);
    expect(currentPaint).toHaveBeenCalledOnce();
    expect(neighborPaint).toHaveBeenCalledOnce();
    expect(position(current)).toBe(-105);
    expect(position(neighbor)).toBe(285);
    expect(current.style.willChange).toBe("transform");
    expect(neighbor.style.willChange).toBe("transform");
    motion.drag(-130, left);
    motion.drag(-145, left);
    expect(callbacks.size).toBe(1);
    paint();
    expect(currentPaint).toHaveBeenCalledTimes(2);
    expect(neighborPaint).toHaveBeenCalledTimes(2);
    expect(position(current)).toBe(-145);
    expect(position(neighbor)).toBe(245);
    expect(width).toHaveBeenCalledOnce();
  });

  it.each([
    { destination: left, offset: -96, neighborX: 294 },
    { destination: right, offset: 96, neighborX: -294 },
  ])("$destination.direction 时当前页与邻页始终相隔一屏", (sample) => {
    motion.drag(sample.offset, sample.destination);
    paint();
    expect(position(current)).toBe(sample.offset);
    expect(position(neighbor)).toBe(sample.neighborX);
    expect(Math.abs(position(current) - position(neighbor))).toBe(390);
  });

  it("个人主页跟随手指进入，当前页面同步产生轻微视差", () => {
    neighborMounted = false;
    motion.drag(156, profile);
    expect(profileOffset).not.toHaveBeenCalled();
    paint();
    expect(profileOffset).toHaveBeenLastCalledWith(-234);
    expect(position(current)).toBeCloseTo(28.08);
    motion.drag(390, profile);
    paint();
    expect(profileOffset).toHaveBeenLastCalledWith(0);
    expect(position(current)).toBeCloseTo(70.2);
    expect(preview).toHaveBeenCalledExactlyOnceWith(profile);
  });

  it("拖回相反方向会更新预览，进入无目标边缘时清除旧预览", () => {
    motion.drag(-90, left);
    paint();
    expect(position(neighbor)).toBe(300);
    motion.drag(-100, { ...left });
    expect(preview).toHaveBeenCalledTimes(1);
    motion.drag(70, right);
    expect(preview).toHaveBeenCalledTimes(2);
    expect(preview).toHaveBeenLastCalledWith(right);
    paint();
    expect(position(current)).toBe(70);
    expect(position(neighbor)).toBe(-320);
    // The renderer removes the neighboring pane when preview has no destination.
    neighborMounted = false;
    motion.drag(18);
    expect(preview).toHaveBeenLastCalledWith(undefined);
    expect(preview).toHaveBeenCalledTimes(3);
    paint();
    expect(position(current)).toBe(18);
    expect(profileOffset).not.toHaveBeenCalled();
  });

  it("最外侧没有相邻页面时仍可绘制边缘阻尼位移", () => {
    neighborMounted = false;
    motion.drag(12);
    paint();
    expect(position(current)).toBe(12);
    expect(neighbor.style.transform).toBe("");
    expect(preview).not.toHaveBeenCalled();
  });
});

describe("松手收尾与取消", () => {
  it("从当前拖动位置连续收尾，完成前不会直接跳到终点", async () => {
    motion.drag(-78, left);
    paint();
    const started = now;
    const completed = vi.fn();
    const settling = motion.settle(-390, 240).then(completed);
    expect(position(current)).toBe(-78);
    expect(position(neighbor)).toBe(312);
    expect(callbacks.size).toBe(1);
    paint(started);
    expect(position(current)).toBe(-78);
    paint(started + 120);
    expect(position(current)).toBeLessThan(-78);
    expect(position(current)).toBeGreaterThan(-390);
    expect(position(neighbor) - position(current)).toBeCloseTo(390);
    expect(completed).not.toHaveBeenCalled();
    paint(started + 240);
    await settling;
    expect(position(current)).toBe(-390);
    expect(position(neighbor)).toBe(0);
    expect(completed).toHaveBeenCalledOnce();
    expect(callbacks.size).toBe(0);
  });

  it("未提交的滑动平滑回弹，当前页和邻页一起回到起点", async () => {
    motion.drag(55, right);
    paint();
    const started = now;
    const settling = motion.settle(0, 180);
    paint(started + 90);
    expect(position(current)).toBeGreaterThan(0);
    expect(position(current)).toBeLessThan(55);
    paint(started + 180);
    await settling;
    expect(position(current)).toBe(0);
    expect(position(neighbor)).toBe(-390);
    expect(callbacks.size).toBe(0);
  });

  it("reset 取消尚未绘制的帧，不会留下样式或迟到的绘制", () => {
    const currentPaint = vi.spyOn(current.style, "transform", "set");
    motion.drag(-65, left);
    expect(callbacks.size).toBe(1);
    motion.reset();
    expect(callbacks.size).toBe(0);
    expect(paint()).toBe(0);
    expect(currentPaint).not.toHaveBeenCalled();
    expect(current.style.transform).toBe("");
    expect(neighbor.style.transform).toBe("");
    expect(current.style.willChange).toBe("");
    expect(neighbor.style.willChange).toBe("");
    expect(preview).toHaveBeenLastCalledWith();
  });

  it("reset 会完成等待中的收尾 Promise，避免导航永久等待", async () => {
    motion.drag(-90, left);
    paint();
    const completed = vi.fn();
    void motion.settle(-390, 240).then(completed);
    expect(callbacks.size).toBe(1);
    motion.reset();
    await Promise.resolve();
    expect(completed).toHaveBeenCalledOnce();
    expect(callbacks.size).toBe(0);
    expect(paint(now + 500)).toBe(0);
    expect(current.style.transform).toBe("");
    expect(neighbor.style.transform).toBe("");
    expect(current.style.willChange).toBe("");
    expect(neighbor.style.willChange).toBe("");
    width.mockReturnValue(320);
    motion.drag(30, right);
    paint();
    expect(position(current)).toBe(30);
    expect(position(neighbor)).toBe(-290);
    expect(width).toHaveBeenCalledTimes(2);
  });

  it("新收尾会结束旧等待，并只保留一个动画帧", async () => {
    motion.drag(-70, left);
    paint();
    const previousCompleted = vi.fn();
    void motion.settle(-390, 240).then(previousCompleted);
    const latest = motion.settle(0, 180);
    await Promise.resolve();
    expect(previousCompleted).toHaveBeenCalledOnce();
    expect(callbacks.size).toBe(1);
    paint(now + 180);
    await latest;
    expect(position(current)).toBe(0);
    expect(callbacks.size).toBe(0);
  });

  it("减少动态效果时立即收尾并取消待绘制帧", async () => {
    reduced = true;
    motion.drag(-40, left);
    expect(callbacks.size).toBe(1);
    await motion.settle(-390, 240);
    expect(position(current)).toBe(-390);
    expect(position(neighbor)).toBe(0);
    expect(callbacks.size).toBe(0);
    expect(paint()).toBe(0);
  });
});
