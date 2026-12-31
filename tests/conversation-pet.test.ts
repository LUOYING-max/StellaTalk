import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import { nextTick } from "vue";
import ConversationPet from "../src/components/ConversationPet.vue";
import {
  CONVERSATION_PETS,
  getConversationPet,
  type ConversationPetId,
} from "../src/core/pet/catalog";
import {
  clampPetPoint,
  petArea,
  restingPetPoint,
  walkingPetPoint,
} from "../src/core/pet/geometry";
import type { PetActivity, PetSignal } from "../src/core/pet/interactions";

const native = vi.hoisted(() => ({
  enabled: false,
  register: vi.fn(),
  getState: vi.fn(),
  remove: vi.fn(),
  changed: undefined as ((state: { isActive: boolean }) => void) | undefined,
}));
vi.mock("@capacitor/core", () => ({
  Capacitor: { isNativePlatform: () => native.enabled },
}));
vi.mock("@capacitor/app", () => ({
  App: { addListener: native.register, getState: native.getState },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((accept) => {
    resolve = accept;
  });
  return { promise, resolve };
}

let wrapper: VueWrapper | undefined;
let width: number;
let height: number;
let hidden: boolean;
let frameId: number;
let frames: Map<number, FrameRequestCallback>;
let resize: (() => void) | undefined;
let disconnect: ReturnType<typeof vi.fn>;
let motion: {
  matches: boolean;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};
let motionChanged: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(Math, "random").mockReturnValue(0);
  width = 390;
  height = 500;
  hidden = false;
  frameId = 0;
  frames = new Map();
  resize = undefined;
  motionChanged = undefined;
  disconnect = vi.fn();
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(
    function (this: Element) {
      return this.classList.contains("conversation-pet") ? width : 0;
    },
  );
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(
    function (this: Element) {
      return this.classList.contains("conversation-pet") ? height : 0;
    },
  );
  motion = {
    matches: false,
    addEventListener: vi.fn((_event: string, callback: () => void) => {
      motionChanged = callback;
    }),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("matchMedia", () => motion);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      disconnect = disconnect;
      constructor(callback: () => void) {
        resize = callback;
      }
    },
  );
  vi.stubGlobal(
    "requestAnimationFrame",
    vi.fn((callback: FrameRequestCallback) => {
      frames.set(++frameId, callback);
      return frameId;
    }),
  );
  vi.stubGlobal(
    "cancelAnimationFrame",
    vi.fn((id: number) => {
      frames.delete(id);
    }),
  );
  native.enabled = false;
  native.changed = undefined;
  native.remove.mockReset().mockResolvedValue(undefined);
  native.getState.mockReset().mockResolvedValue({ isActive: true });
  native.register.mockReset().mockImplementation(async (_event, callback) => {
    native.changed = callback;
    return { remove: native.remove };
  });
});

afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  await flushPromises();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

function show(
  props: {
    suspended?: boolean;
    paused?: boolean;
    petId?: ConversationPetId;
    activity?: PetActivity;
    signal?: PetSignal;
    customPet?: import("../src/core/pet/custom").CustomConversationPet;
  } = {},
) {
  wrapper = mount(ConversationPet, { attachTo: document.body, props });
  return wrapper;
}

async function ready(
  props: {
    suspended?: boolean;
    paused?: boolean;
    petId?: ConversationPetId;
    activity?: PetActivity;
    signal?: PetSignal;
    customPet?: import("../src/core/pet/custom").CustomConversationPet;
  } = {},
) {
  const view = show(props);
  await view.get("img").trigger("load");
  await flushPromises();
  return view;
}

function pet() {
  if (!wrapper) throw new Error("Pet is not mounted");
  return wrapper.get<HTMLButtonElement>(".conversation-pet-handle");
}

function point() {
  const transform = pet().element.style.transform;
  const match = transform.match(/translate3d\(([-.\d]+)px, ([-.\d]+)px, 0\)/);
  if (!match) throw new Error(`Unexpected pet transform: ${transform}`);
  return { x: Number(match[1]), y: Number(match[2]) };
}

function pointer(type: string, x: number, y: number, pointerId = 1) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
  });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    pointerType: { value: "touch" },
    isPrimary: { value: true },
  });
  pet().element.dispatchEvent(event);
  return event;
}

async function click(detail = 1) {
  pet().element.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, detail }),
  );
  await nextTick();
}

async function renderDragFrame() {
  for (const [id, callback] of [...frames]) {
    frames.delete(id);
    callback(performance.now());
  }
  await nextTick();
}

describe("会话宠物的消息区边界", () => {
  it.each([
    { width: 320, size: 160 },
    { width: 390, size: 184 },
    { width: 768, size: 200 },
  ])(
    "人物在 $width px 消息区放大到 $size px 并完整留在边界内",
    ({ width, size }) => {
      const area = petArea(width, 500, "character");
      expect(area.size).toBe(size);
      expect(area.visible).toBe(true);
      const point = clampPetPoint({ x: 10000, y: 10000 }, area);
      expect(point.x).toBeGreaterThanOrEqual(8);
      expect(point.y).toBeGreaterThanOrEqual(8);
      expect(point.x + size).toBeLessThanOrEqual(width - 8);
      expect(point.y + size).toBeLessThanOrEqual(500 - 8);
      const compressed = petArea(width, 160, "character");
      expect(compressed.size).toBe(144);
      expect(restingPetPoint(compressed).y).toBe(8);
    },
  );

  it.each([
    { width: 320, size: 56 },
    { width: 390, size: 64 },
    { width: 768, size: 72 },
  ])("在 $width px 消息区使用 $size px 宠物且留出边距", ({ width, size }) => {
    const area = petArea(width, 500);
    expect(area.size).toBe(size);
    expect(area.visible).toBe(true);
    const bottomRight = restingPetPoint(area);
    expect(bottomRight.x).toBeGreaterThanOrEqual(8);
    expect(bottomRight.y).toBeGreaterThanOrEqual(8);
    expect(bottomRight.x + size).toBeLessThanOrEqual(width - 8);
    expect(bottomRight.y + size).toBeLessThanOrEqual(500 - 8);
  });

  it("键盘压缩或无效尺寸时隐藏，越界和非有限坐标始终夹在消息区内", () => {
    expect(petArea(390, 159).visible).toBe(false);
    expect(petArea(159, 500).visible).toBe(false);
    expect(petArea(Number.NaN, -100)).toMatchObject({
      width: 0,
      height: 0,
      visible: false,
    });
    const area = petArea(390, 500);
    expect(clampPetPoint({ x: -1000, y: 1000 }, area)).toEqual({
      x: 8,
      y: 428,
    });
    expect(clampPetPoint({ x: Infinity, y: Number.NaN }, area)).toEqual({
      x: 8,
      y: 8,
    });
    expect(clampPetPoint({ x: 100, y: 100 }, petArea(0, 0))).toEqual({
      x: 0,
      y: 0,
    });
  });

  it("靠近边缘时掉头短距离走动，保持高度且不越过消息区", () => {
    const area = petArea(320, 250);
    const start = restingPetPoint(area);
    for (const random of [0, 0.25, 0.5, 1, Infinity, Number.NaN]) {
      const next = walkingPetPoint(start, area, random);
      expect(next).toEqual(clampPetPoint(next, area));
      expect(next.y).toBe(start.y);
      expect(Math.abs(next.x - start.x)).toBeLessThanOrEqual(96);
      expect(next.x).toBeLessThan(start.x);
    }
  });
});

describe("会话宠物交互与节能生命周期", () => {
  it.each(CONVERSATION_PETS)(
    "$name 按人物或原宠物尺寸显示并保留互动动画",
    async (selected) => {
      const view = await ready({ petId: selected.id });
      expect(view.get(".conversation-pet").attributes("data-pet-id")).toBe(
        selected.id,
      );
      expect(view.get("img").attributes("src")).toBe(selected.spriteUrl);
      expect(pet().element.style.getPropertyValue("--pet-size")).toBe(
        selected.id.startsWith("character-") ? "184px" : "64px",
      );
      expect(view.get("img").element.style.left).toBe(
        selected.layout === "atlas" ? "-100%" : "",
      );
      expect(view.get("img").element.style.top).toBe(
        selected.layout === "atlas" ? "-100%" : "",
      );
      expect(view.get(".pet-sprite").classes()).not.toContain("is-single");
      await click();
      expect(pet().attributes("data-state")).toBe("react");
    },
  );

  it("切换角色时立即重新测量并限制拖动后的位置", async () => {
    const view = await ready({ petId: "character-dusk-star" });
    pointer("pointerdown", 300, 400);
    pointer("pointermove", 500, 800);
    await renderDragFrame();
    pointer("pointerup", 500, 800);
    await view.setProps({ petId: "character-neon-chime" });
    expect(pet().element.style.getPropertyValue("--pet-size")).toBe("184px");
    const largeArea = petArea(width, height, "character");
    expect(point()).toEqual(clampPetPoint(point(), largeArea));
    await view.setProps({ petId: "character-dusk-star" });
    expect(pet().element.style.getPropertyValue("--pet-size")).toBe("184px");
  });

  it("旧会话默认使用原宠物，切换角色重新等待图片且忽略旧图片事件", async () => {
    expect(getConversationPet(undefined).id).toBe("character-dusk-star");
    expect(getConversationPet("unknown").id).toBe("character-dusk-star");
    const view = await ready();
    const oldImage = view.get("img");
    await view.setProps({ petId: "character-neon-chime" });
    expect(pet().isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await oldImage.trigger("load");
    await oldImage.trigger("error");
    expect(pet().isVisible()).toBe(false);
    expect(view.emitted("unavailable")).toBeUndefined();
    await view.get("img").trigger("load");
    expect(pet().isVisible()).toBe(true);
    expect(view.get(".conversation-pet").attributes("data-pet-id")).toBe(
      "character-neon-chime",
    );
    expect(vi.getTimerCount()).toBe(1);
  });

  it("快速切回同一角色时，旧图片的迟到事件不会覆盖新实例", async () => {
    const view = await ready({ petId: "character-dusk-star" });
    const firstImage = view.get("img");
    await view.setProps({ petId: "character-neon-chime" });
    await view.setProps({ petId: "character-dusk-star" });
    expect(pet().isVisible()).toBe(false);
    await firstImage.trigger("load");
    expect(pet().isVisible()).toBe(false);
    await firstImage.trigger("error");
    expect(view.emitted("unavailable")).toBeUndefined();
    await view.get("img").trigger("load");
    expect(pet().isVisible()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("图片就绪后才显示，初始静止，稀疏走动不创建持续 JS 动画帧", async () => {
    const view = show();
    expect(pet().isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await view.get("img").trigger("load");
    expect(pet().isVisible()).toBe(true);
    expect(point()).toEqual({ x: 190, y: 308 });
    expect(pet().attributes("data-state")).toBe("sit");
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(3999);
    expect(pet().attributes("data-state")).toBe("sit");
    await vi.advanceTimersByTimeAsync(1);
    expect(pet().attributes("data-state")).toBe("walk");
    expect(point()).toEqual({ x: 142, y: 308 });
    expect(view.get(".pet-sprite").classes()).toContain("is-walking");
    await vi.advanceTimersByTimeAsync(2000);
    expect(pet().attributes("data-state")).toBe("sit");
    expect(vi.getTimerCount()).toBe(1);
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });

  it("拖动合并到一帧、松手立即夹紧，拖动产生的点击不触发互动", async () => {
    await ready();
    const handle = pet().element;
    const capture = vi.fn();
    const release = vi.fn();
    Object.assign(handle, {
      setPointerCapture: capture,
      hasPointerCapture: () => true,
      releasePointerCapture: release,
    });
    expect(pointer("pointerdown", 300, 400).defaultPrevented).toBe(true);
    await nextTick();
    expect(pet().attributes("data-state")).toBe("drag");
    expect(capture).toHaveBeenCalledWith(1);
    expect(vi.getTimerCount()).toBe(0);

    pointer("pointermove", -1000, -1000);
    pointer("pointermove", -2000, -2000);
    expect(frames.size).toBe(1);
    await renderDragFrame();
    expect(point()).toEqual({ x: 8, y: 8 });
    pointer("pointermove", 2000, 2000);
    pointer("pointerup", 2000, 2000);
    await nextTick();
    expect(frames.size).toBe(0);
    expect(point()).toEqual({ x: 198, y: 308 });
    expect(release).toHaveBeenCalledWith(1);
    expect(pet().classes()).not.toContain("is-dragging");
    await click();
    expect(pet().attributes("data-state")).toBe("sit");
    expect(wrapper?.find(".pet-reaction").exists()).toBe(false);

    await click();
    expect(pet().attributes("data-state")).toBe("react");
    expect(wrapper?.find(".pet-reaction").exists()).toBe(true);
    await vi.advanceTimersByTimeAsync(1100);
    expect(pet().attributes("data-state")).toBe("sit");
  });

  it("轻点与键盘操作可互动移动，多余指针不会接管正在进行的拖动", async () => {
    await ready({ paused: true });
    pointer("pointerdown", 300, 400);
    pointer("pointermove", 100, 100, 2);
    expect(frames.size).toBe(0);
    pointer("pointerup", 300, 400);
    await click();
    expect(pet().attributes("data-state")).toBe("react");
    await pet().trigger("keydown", { key: "ArrowLeft" });
    expect(point()).toEqual({ x: 166, y: 308 });
    await pet().trigger("keydown", { key: "ArrowDown" });
    expect(point()).toEqual({ x: 166, y: 308 });
    await pet().trigger("keydown", { key: "Home" });
    expect(point()).toEqual({ x: 190, y: 308 });
  });

  it("滚动暂停时静态显示，弹窗挂起时隐藏，解除后只恢复一个空闲计时器", async () => {
    const view = await ready();
    await view.setProps({ paused: true });
    expect(pet().isVisible()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(30000);
    expect(pet().attributes("data-state")).toBe("sit");
    await view.setProps({ paused: false, suspended: true });
    expect(pet().isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await view.setProps({ suspended: false });
    expect(pet().isVisible()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("视窗缩小时重算位置，键盘挤压消息区过小时自动隐藏并停止", async () => {
    await ready();
    width = 320;
    height = 200;
    resize?.();
    await nextTick();
    expect(pet().isVisible()).toBe(true);
    expect(pet().element.style.getPropertyValue("--pet-size")).toBe("160px");
    expect(point()).toEqual({ x: 144, y: 32 });
    height = 100;
    resize?.();
    await nextTick();
    expect(pet().isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    height = 250;
    resize?.();
    await nextTick();
    expect(pet().isVisible()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("消息区暂时压到零后保留用户位置，恢复时不会跳到左上角", async () => {
    await ready();
    await pet().trigger("keydown", { key: "ArrowLeft" });
    await pet().trigger("keydown", { key: "ArrowUp" });
    const previous = point();
    expect(previous).toEqual({ x: 166, y: 284 });
    width = 0;
    height = 0;
    resize?.();
    await nextTick();
    expect(pet().isVisible()).toBe(false);
    expect(point()).toEqual(previous);
    expect(vi.getTimerCount()).toBe(0);
    width = 390;
    height = 500;
    resize?.();
    await nextTick();
    expect(pet().isVisible()).toBe(true);
    expect(point()).toEqual(previous);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("默认缩放贴右下，手动拖动后保留并夹紧位置，Home 恢复贴底模式", async () => {
    await ready();
    width = 768;
    height = 600;
    resize?.();
    await nextTick();
    expect(point()).toEqual({ x: 552, y: 392 });

    pointer("pointerdown", 700, 550);
    pointer("pointermove", 600, 450);
    pointer("pointerup", 600, 450);
    await nextTick();
    const moved = point();
    expect(moved).toEqual({ x: 452, y: 292 });
    width = 900;
    height = 650;
    resize?.();
    await nextTick();
    expect(point()).toEqual(moved);

    width = 320;
    height = 250;
    resize?.();
    await nextTick();
    expect(point()).toEqual({ x: 152, y: 82 });
    await pet().trigger("keydown", { key: "Home" });
    expect(point()).toEqual({ x: 144, y: 82 });
    width = 390;
    height = 500;
    resize?.();
    await nextTick();
    expect(point()).toEqual({ x: 190, y: 308 });
  });

  it("首次加载和挂起恢复只在实际可见性改变后通知父级", async () => {
    const view = show();
    await nextTick();
    expect(view.emitted("visibility")).toBeUndefined();
    await view.get("img").trigger("load");
    expect(view.emitted("visibility")).toEqual([[true]]);
    await view.setProps({ paused: true });
    expect(view.emitted("visibility")).toEqual([[true]]);
    await view.setProps({ suspended: true });
    expect(pet().isVisible()).toBe(false);
    expect(view.emitted("visibility")).toEqual([[true], [false]]);
    await view.setProps({ suspended: false });
    expect(pet().isVisible()).toBe(true);
    expect(view.emitted("visibility")).toEqual([[true], [false], [true]]);
  });

  it("页面隐藏和进入后台时立即停止，恢复可见后重新等待而不补跑动作", async () => {
    await ready();
    await vi.advanceTimersByTimeAsync(4000);
    expect(pet().attributes("data-state")).toBe("walk");
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    await nextTick();
    expect(pet().isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60000);
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    await nextTick();
    expect(pet().isVisible()).toBe(true);
    expect(pet().attributes("data-state")).toBe("sit");
    expect(vi.getTimerCount()).toBe(1);
    window.dispatchEvent(new Event("pagehide"));
    await nextTick();
    expect(pet().isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event("pageshow"));
    await nextTick();
    expect(pet().isVisible()).toBe(true);
  });

  it("遵循减少动态效果偏好，只静态显示并在偏好变化后安全恢复", async () => {
    motion.matches = true;
    await ready();
    expect(pet().isVisible()).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(60000);
    expect(pet().attributes("data-state")).toBe("sit");
    motion.matches = false;
    motionChanged?.();
    await nextTick();
    expect(vi.getTimerCount()).toBe(1);
    motion.matches = true;
    motionChanged?.();
    await nextTick();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("图像失败时停止并通知父级，卸载清理观察器、事件、动画帧和计时器", async () => {
    const documentRemove = vi.spyOn(document, "removeEventListener");
    const windowRemove = vi.spyOn(window, "removeEventListener");
    const view = await ready();
    pointer("pointerdown", 300, 400);
    pointer("pointermove", 100, 100);
    expect(frames.size).toBe(1);
    await view.get("img").trigger("error");
    expect(view.emitted("unavailable")).toHaveLength(1);
    expect(pet().isVisible()).toBe(false);
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
    wrapper = undefined;
    expect(disconnect).toHaveBeenCalledOnce();
    expect(motion.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(documentRemove).toHaveBeenCalledWith(
      "visibilitychange",
      expect.any(Function),
    );
    for (const event of ["pagehide", "pageshow", "resize"])
      expect(windowRemove).toHaveBeenCalledWith(event, expect.any(Function));
    resize?.();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("原生后台事件立即暂停，迟到的前台初始状态不会覆盖更新的事件", async () => {
    native.enabled = true;
    const initial = deferred<{ isActive: boolean }>();
    native.getState.mockReturnValue(initial.promise);
    const view = await ready();
    expect(native.register).toHaveBeenCalledWith(
      "appStateChange",
      expect.any(Function),
    );
    native.changed?.({ isActive: false });
    await nextTick();
    expect(pet().isVisible()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    initial.resolve({ isActive: true });
    await flushPromises();
    expect(pet().isVisible()).toBe(false);
    native.changed?.({ isActive: true });
    await nextTick();
    expect(pet().isVisible()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    wrapper = undefined;
    expect(native.remove).toHaveBeenCalledOnce();
    native.changed?.({ isActive: true });
    await nextTick();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("卸载早于原生异步监听注册完成时，迟到的监听仍被移除", async () => {
    native.enabled = true;
    const registration = deferred<{ remove: () => Promise<void> }>();
    native.register.mockReturnValue(registration.promise);
    const view = await ready();
    view.unmount();
    wrapper = undefined;
    registration.resolve({ remove: native.remove });
    await flushPromises();
    expect(native.remove).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    expect(frames.size).toBe(0);
  });
});

describe("minimal character animations", () => {
  it.each(CONVERSATION_PETS.filter((pet) => pet.id.startsWith("character-")))(
    "$name keeps a single base sheet through chat activity and messages",
    async (selected) => {
      const view = await ready({ petId: selected.id, activity: "thinking" });
      expect(pet().attributes("data-state")).toBe("sit");
      for (const activity of ["typing", "thinking", "idle"] as const) {
        await view.setProps({ activity });
        expect(pet().attributes("data-state")).toBe("sit");
        expect(view.findAll("img")).toHaveLength(1);
        expect(vi.getTimerCount()).toBe(1);
      }
      for (const [sequence, kind] of (
        ["sent", "received", "error"] as const
      ).entries()) {
        await view.setProps({ signal: { kind, sequence } });
        expect(pet().attributes("data-state")).toBe("sit");
        expect(view.get("img").attributes("src")).toBe(selected.spriteUrl);
        expect(view.findAll("img")).toHaveLength(1);
      }
      await vi.advanceTimersByTimeAsync(4000);
      expect(pet().attributes("data-state")).toBe("walk");
      expect(view.get(".pet-sprite").classes().includes("is-walking")).toBe(
        selected.layout === "atlas",
      );
      expect(requestAnimationFrame).not.toHaveBeenCalled();
    },
  );

  it("repeated clicks and a long press keep the original simple reactions", async () => {
    const view = await ready({ petId: "character-dusk-star" });
    for (let count = 1; count <= 4; count++) {
      await click(count);
      expect(pet().attributes("data-state")).toBe("react");
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(view.get(".pet-reaction").text()).toBe(String.fromCodePoint(0x2665));
    await vi.advanceTimersByTimeAsync(1100);
    expect(pet().attributes("data-state")).toBe("sit");
    pointer("pointerdown", 300, 400);
    await vi.advanceTimersByTimeAsync(2000);
    expect(pet().attributes("data-state")).toBe("drag");
    expect(vi.getTimerCount()).toBe(0);
    pointer("pointerup", 300, 400);
    await click();
    expect(pet().attributes("data-state")).toBe("react");
    expect(view.findAll("img")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1100);
    expect(pet().attributes("data-state")).toBe("sit");
    expect(vi.getTimerCount()).toBe(1);
  });

  it("incoming messages do not interrupt a click reaction or drag", async () => {
    const view = await ready({ petId: "character-dusk-star" });
    await click();
    await view.setProps({
      activity: "thinking",
      signal: { kind: "received", sequence: 1 },
    });
    expect(pet().attributes("data-state")).toBe("react");
    await vi.advanceTimersByTimeAsync(1100);
    expect(pet().attributes("data-state")).toBe("sit");
    pointer("pointerdown", 300, 400);
    pointer("pointermove", 250, 350);
    await renderDragFrame();
    const dragged = point();
    await view.setProps({
      activity: "typing",
      signal: { kind: "error", sequence: 2 },
    });
    expect(pet().attributes("data-state")).toBe("drag");
    expect(point()).toEqual(dragged);
    pointer("pointerup", 250, 350);
    await click();
    expect(pet().attributes("data-state")).toBe("sit");
    expect(view.findAll("img")).toHaveLength(1);
  });

  it("reduced motion keeps characters still through chat activity", async () => {
    motion.matches = true;
    const view = await ready({
      petId: "character-dusk-star",
      activity: "typing",
    });
    await view.setProps({
      activity: "thinking",
      signal: { kind: "received", sequence: 1 },
    });
    await vi.advanceTimersByTimeAsync(60000);
    expect(pet().attributes("data-state")).toBe("sit");
    expect(view.findAll("img")).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    await click();
    expect(pet().attributes("data-state")).toBe("react");
    await vi.advanceTimersByTimeAsync(1100);
    expect(pet().attributes("data-state")).toBe("sit");
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("公共动作图集使用内置的走路、点击及拖动状态，暂停后不再计时", async () => {
  const view = await ready({
    customPet: {
      name: "公共动作宠物",
      image: "data:image/png;base64,iVBORw0KGgo=",
      source: "shared",
      catalogId: "uploaded-atlas",
      layout: "atlas",
    },
  });
  expect(view.get(".pet-sprite").classes()).not.toContain("is-single");
  await vi.advanceTimersByTimeAsync(4000);
  expect(pet().attributes("data-state")).toBe("walk");
  expect(view.get(".pet-sprite").classes()).toContain("is-walking");
  await click();
  expect(pet().attributes("data-state")).toBe("react");
  pointer("pointerdown", 80, 100);
  await nextTick();
  expect(pet().attributes("data-state")).toBe("drag");
  pointer("pointerup", 80, 100);
  await nextTick();
  await view.setProps({ paused: true });
  expect(pet().attributes("data-state")).toBe("sit");
  expect(vi.getTimerCount()).toBe(0);
});

it("自定义快照完整显示为单张图片，切回内置恢复图集，过期图片事件不影响新选择", async () => {
  const image = "data:image/png;base64,iVBORw0KGgo=";
  const view = await ready({
    customPet: { name: "小云", image, layout: "single" },
  });
  expect(view.get(".pet-sprite").classes()).toContain("is-single");
  expect(view.get("img").attributes("src")).toBe(image);
  expect(view.get("img").attributes("style")).toBeUndefined();
  await vi.advanceTimersByTimeAsync(10000);
  expect(view.get(".pet-sprite").classes()).not.toContain("is-walking");
  const old = view.get("img").element;
  await view.setProps({ customPet: undefined, petId: "character-dusk-star" });
  old.dispatchEvent(new Event("error"));
  await view.get("img").trigger("load");
  expect(view.get(".pet-sprite").classes()).not.toContain("is-single");
  expect(view.get("img").attributes("src")).toBe(
    getConversationPet("character-dusk-star").spriteUrl,
  );
  expect(view.emitted("unavailable")).toBeUndefined();
});
