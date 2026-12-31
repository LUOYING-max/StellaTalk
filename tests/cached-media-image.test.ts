import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import CachedMediaImage from "../src/components/CachedMediaImage.vue";
import { authState } from "../src/core/auth/session";
import type { AvailablePersonaMedia } from "../src/core/media/builtin-packs";

const mocks = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("../src/core/auth/session", async () => {
  const vue = await import("vue");
  return {
    authState: vue.reactive({
      user: { id: "cached-preview-a" },
      accessToken: "token-a",
    }),
  };
});
vi.mock("../src/core/media/builtin-packs", () => ({
  loadBuiltinPersonaMediaImage: mocks.load,
}));

const item: AvailablePersonaMedia = {
  id: "builtin:character-neon-chime:one",
  kind: "image",
  name: "海边",
  url: "/media-packs/character-neon-chime/images/one.png",
  builtinPackId: "character-neon-chime",
  createdAt: 0,
};
const png = "data:image/png;base64,cached-preview";
const observers: TestObserver[] = [];
class TestObserver {
  disconnect = vi.fn();
  observe = vi.fn();
  constructor(
    private callback: IntersectionObserverCallback,
    readonly options?: IntersectionObserverInit,
  ) {
    observers.push(this);
  }
  intersect(visible = true) {
    this.callback(
      [{ isIntersecting: visible } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  vi.clearAllMocks();
  observers.length = 0;
  vi.stubGlobal("IntersectionObserver", TestObserver);
  const auth = authState as unknown as {
    user: { id: string };
    accessToken: string;
  };
  auth.user = { id: "cached-preview-a" };
  auth.accessToken = "token-a";
  mocks.load.mockResolvedValue({ ...item, url: png });
});
afterEach(() => vi.unstubAllGlobals());

describe("素材缩略图按需读取", () => {
  it("进入视区前不下载，仅加载进入视区的图片，重复交叉不重复读取", async () => {
    const first = mount(CachedMediaImage, { props: { item } });
    const second = mount(CachedMediaImage, {
      props: { item: { ...item, id: `${item.id}-two` } },
    });
    expect(mocks.load).not.toHaveBeenCalled();
    expect(first.attributes("src")).toBeUndefined();
    expect(observers[0]!.options).toEqual({ rootMargin: "120px" });
    observers[0]!.intersect(false);
    expect(mocks.load).not.toHaveBeenCalled();
    observers[0]!.intersect();
    await flushPromises();
    expect(mocks.load).toHaveBeenCalledOnce();
    expect(first.attributes("src")).toBe(png);
    expect(first.attributes("data-cache-state")).toBe("ready");
    expect(second.attributes("src")).toBeUndefined();
    observers[0]!.intersect();
    expect(mocks.load).toHaveBeenCalledOnce();
    first.unmount();
    second.unmount();
  });

  it("图片变更取消旧下载，迟到结果不会覆盖新图片", async () => {
    const old = deferred<AvailablePersonaMedia>();
    mocks.load.mockReturnValueOnce(old.promise);
    const view = mount(CachedMediaImage, { props: { item } });
    observers[0]!.intersect();
    const oldSignal = mocks.load.mock.calls[0]![1] as AbortSignal;
    const next = { ...item, id: `${item.id}-next`, url: `${item.url}?v=2` };
    await view.setProps({ item: next });
    expect(oldSignal.aborted).toBe(true);
    expect(view.attributes("src")).toBeUndefined();
    old.resolve({ ...item, url: "data:image/png;base64,old" });
    await flushPromises();
    expect(view.attributes("src")).toBeUndefined();
    observers[1]!.intersect();
    await flushPromises();
    expect(view.attributes("src")).toBe(png);
    view.unmount();
  });

  it("切换账号或令牌中止旧请求，重新可见才为当前账号读取", async () => {
    const old = deferred<AvailablePersonaMedia>();
    mocks.load.mockReturnValueOnce(old.promise);
    const view = mount(CachedMediaImage, { props: { item } });
    observers[0]!.intersect();
    const oldSignal = mocks.load.mock.calls[0]![1] as AbortSignal;
    const auth = authState as unknown as {
      user: { id: string };
      accessToken: string;
    };
    auth.user = { id: "cached-preview-b" };
    auth.accessToken = "token-b";
    await flushPromises();
    expect(oldSignal.aborted).toBe(true);
    old.resolve({ ...item, url: "data:image/png;base64,account-a" });
    await flushPromises();
    expect(view.attributes("src")).toBeUndefined();
    expect(mocks.load).toHaveBeenCalledOnce();
    observers[1]!.intersect();
    await flushPromises();
    expect(view.attributes("src")).toBe(png);
    view.unmount();
  });

  it("卸载取消在途下载，无交叉观察器时仍可显示素材", async () => {
    const old = deferred<AvailablePersonaMedia>();
    mocks.load.mockReturnValueOnce(old.promise);
    const view = mount(CachedMediaImage, { props: { item } });
    observers[0]!.intersect();
    const signal = mocks.load.mock.calls[0]![1] as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
    expect(observers[0]!.disconnect).toHaveBeenCalled();
    old.resolve({ ...item, url: png });
    await flushPromises();
    vi.stubGlobal("IntersectionObserver", undefined);
    const fallback = mount(CachedMediaImage, { props: { item } });
    await flushPromises();
    expect(fallback.attributes("src")).toBe(png);
    fallback.unmount();
  });
});
