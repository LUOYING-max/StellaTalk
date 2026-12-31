import { mount, flushPromises, type VueWrapper } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BackgroundMedia from "../src/components/BackgroundMedia.vue";
import { readFileSync } from "node:fs";

const posterApi = vi.hoisted(() => ({
  cached: vi.fn<() => string | undefined>(),
  load: vi.fn<() => Promise<string | undefined>>(),
}));
vi.mock("../src/core/media/background-video-poster", () => ({
  cachedBackgroundVideoPoster: posterApi.cached,
  loadBackgroundVideoPoster: posterApi.load,
}));

const video = `data:video/mp4;base64,${readFileSync("tests/fixtures/api-tutorial.mp4").toString("base64")}`;
const webm = `data:video/webm;base64,${readFileSync("tests/fixtures/background-loop.webm").toString("base64")}`;
const firstFrame = "data:image/jpeg;base64,/9j/firstFrame";
let view: VueWrapper | undefined;
let hidden = false;
let visible!: IntersectionObserverCallback;
let play: ReturnType<typeof vi.spyOn>;
let pause: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  posterApi.cached.mockReset().mockReturnValue(undefined);
  posterApi.load.mockReset().mockResolvedValue(undefined);
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(1);
  pause = vi
    .spyOn(HTMLMediaElement.prototype, "pause")
    .mockImplementation(() => {});
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: IntersectionObserverCallback) {
        visible = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  view?.unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe("背景视频播放生命周期", () => {
  it("静音循环且仅在可见范围播放，后台/前台切换暂停恢复", async () => {
    view = mount(BackgroundMedia, { props: { src: video, alt: "背景预览" } });
    expect(view.get("video").attributes()).toMatchObject({
      loop: "",
      playsinline: "",
      preload: "metadata",
    });
    expect(view.get<HTMLVideoElement>("video").element.muted).toBe(true);
    expect(play).not.toHaveBeenCalled();
    await view.get("video").trigger("loadedmetadata");
    visible(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(play).toHaveBeenCalled();
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(pause).toHaveBeenCalled();
    const calls = play.mock.calls.length;
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(play.mock.calls.length).toBeGreaterThan(calls);
    visible(
      [{ isIntersecting: false } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(pause.mock.calls.length).toBeGreaterThan(1);
  });
  it("静态图不创建视频，切换为视频后也安装可视区检测并在卸载暂停", async () => {
    view = mount(BackgroundMedia, {
      props: { src: "data:image/png;base64,iVBORw0KGgo=", alt: "原图" },
    });
    expect(view.find("video").exists()).toBe(false);
    await view.setProps({ src: video });
    await flushPromises();
    await view.get("video").trigger("loadedmetadata");
    visible(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(play).toHaveBeenCalled();
    await view.setProps({ paused: true });
    await flushPromises();
    expect(pause).toHaveBeenCalled();
    view.unmount();
    view = undefined;
    expect(pause.mock.calls.length).toBeGreaterThan(1);
  });
  it("播放器元数据超过10秒时停止且移除视频地址", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(
      10.01,
    );
    view = mount(BackgroundMedia, { props: { src: video } });
    visible(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await view.get("video").trigger("loadedmetadata");
    expect(play).not.toHaveBeenCalled();
    expect(view.get("video").attributes("src")).toBeUndefined();
    expect(view.emitted("error")).toHaveLength(1);
  });

  it("首帧解码前隐藏播放器，播放被拒绝后保留首帧图层", async () => {
    let finish!: (poster: string) => void;
    posterApi.load.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    play.mockRejectedValue(
      new DOMException("Autoplay denied", "NotAllowedError"),
    );
    view = mount(BackgroundMedia, {
      props: { src: video },
      attrs: { class: "cover" },
    });
    await flushPromises();
    const player = view.get<HTMLVideoElement>("video");
    expect(view.classes()).toContain("cover");
    expect(player.classes()).not.toContain("is-presenting");
    expect(player.element.controls).toBe(false);
    expect(view.find(".background-video-poster").exists()).toBe(false);
    visible(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await player.trigger("loadedmetadata");
    finish(firstFrame);
    await flushPromises();
    expect(player.attributes("poster")).toBe(firstFrame);
    expect(view.get(".background-video-poster").attributes("src")).toBe(
      firstFrame,
    );
    expect(player.classes()).not.toContain("is-presenting");
    expect(view.emitted("error")).toBeUndefined();
  });

  it("真实视频帧提交后才移除图层，暂停后立即恢复首帧", async () => {
    posterApi.cached.mockReturnValue(firstFrame);
    posterApi.load.mockResolvedValue(firstFrame);
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockReturnValue(
      false,
    );
    view = mount(BackgroundMedia, { props: { src: video } });
    await flushPromises();
    const player = view.get<HTMLVideoElement>("video");
    let frame!: VideoFrameRequestCallback;
    const cancel = vi.fn();
    player.element.requestVideoFrameCallback = vi.fn((callback) => {
      frame = callback;
      return 1;
    });
    player.element.cancelVideoFrameCallback = cancel;
    visible(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await player.trigger("loadedmetadata");
    await player.trigger("playing");
    expect(player.classes()).not.toContain("is-presenting");
    expect(view.find(".background-video-poster").exists()).toBe(true);
    frame(0, {} as VideoFrameCallbackMetadata);
    await flushPromises();
    expect(player.classes()).toContain("is-presenting");
    expect(view.find(".background-video-poster").exists()).toBe(false);
    await player.trigger("pause");
    expect(player.classes()).not.toContain("is-presenting");
    expect(view.find(".background-video-poster").exists()).toBe(true);
  });

  it("切换视频或卸载后忽略旧的首帧解码与播放回调", async () => {
    let finishOld!: (poster: string) => void;
    let finishNew!: (poster: string) => void;
    posterApi.load
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishOld = resolve;
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          finishNew = resolve;
        }),
      );
    view = mount(BackgroundMedia, { props: { src: video } });
    await flushPromises();
    visible(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await view.setProps({ src: webm });
    await flushPromises();
    finishOld(firstFrame);
    await flushPromises();
    expect(view.find(".background-video-poster").exists()).toBe(false);
    expect(view.get("video").attributes("poster")).toBeUndefined();
    const next = "data:image/jpeg;base64,/9j/nextFrame";
    finishNew(next);
    await flushPromises();
    expect(view.get(".background-video-poster").attributes("src")).toBe(next);
    await view.setProps({ src: video });
    view.unmount();
    view = undefined;
    await flushPromises();
  });
});
