import { readFileSync } from "node:fs";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";

const source = `data:video/mp4;base64,${readFileSync("tests/fixtures/api-tutorial.mp4").toString("base64")}`;
const poster = "data:image/jpeg;base64,/9j/firstFrame";
let api: typeof import("../src/core/media/background-video-poster");
let decoders: HTMLVideoElement[];
let draw: ReturnType<typeof vi.fn>;
let encode: MockInstance<HTMLCanvasElement["toDataURL"]>;

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  decoders = [];
  draw = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(1);
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(2);
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(
    1920,
  );
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(
    1080,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: draw,
  } as unknown as CanvasRenderingContext2D);
  encode = vi
    .spyOn(HTMLCanvasElement.prototype, "toDataURL")
    .mockReturnValue(poster);
  const create = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation(((
    tag: string,
    options?: ElementCreationOptions,
  ) => {
    const element = create(tag, options);
    if (tag === "video") decoders.push(element as HTMLVideoElement);
    return element;
  }) as typeof document.createElement);
  api = await import("../src/core/media/background-video-poster");
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("背景视频第一帧封面", () => {
  it("不播放、不挂到页面，绘制初始帧并缩小到1280以内、复用结果", async () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play");
    const loading = api.loadBackgroundVideoPoster(source);
    expect(api.loadBackgroundVideoPoster(source)).toBe(loading);
    expect(decoders).toHaveLength(1);
    const decoder = decoders[0]!;
    expect(decoder.isConnected).toBe(false);
    expect(decoder.currentTime).toBe(0);
    expect(decoder.muted).toBe(true);
    expect(decoder.preload).toBe("auto");
    decoder.dispatchEvent(new Event("loadeddata"));
    expect(await loading).toBe(poster);
    expect(draw).toHaveBeenCalledWith(decoder, 0, 0, 1280, 720);
    expect(encode).toHaveBeenCalledWith("image/jpeg", 0.82);
    expect(play).not.toHaveBeenCalled();
    expect(decoder.getAttribute("src")).toBeNull();
    expect(decoder.onloadeddata).toBeNull();
    expect(api.cachedBackgroundVideoPoster(source)).toBe(poster);
    expect(await api.loadBackgroundVideoPoster(source)).toBe(poster);
    expect(decoders).toHaveLength(1);
  });

  it("拒绝远程地址、非视频和超10秒元数据，不生成错误封面", async () => {
    expect(
      await api.loadBackgroundVideoPoster("https://example.test/video.mp4"),
    ).toBeUndefined();
    expect(
      await api.loadBackgroundVideoPoster("data:image/png;base64,iVBORw0KGgo="),
    ).toBeUndefined();
    expect(decoders).toHaveLength(0);
    vi.spyOn(HTMLMediaElement.prototype, "duration", "get").mockReturnValue(
      10.01,
    );
    const loading = api.loadBackgroundVideoPoster(source);
    decoders[0]!.dispatchEvent(new Event("loadedmetadata"));
    expect(await loading).toBeUndefined();
    expect(draw).not.toHaveBeenCalled();
    expect(api.cachedBackgroundVideoPoster(source)).toBeUndefined();
  });

  it("仅在解码出帧后绘制，错误或超时释放解码器且允许以后重试", async () => {
    const ready = vi
      .spyOn(HTMLMediaElement.prototype, "readyState", "get")
      .mockReturnValue(1);
    const loading = api.loadBackgroundVideoPoster(source);
    decoders[0]!.dispatchEvent(new Event("loadedmetadata"));
    expect(draw).not.toHaveBeenCalled();
    ready.mockReturnValue(2);
    decoders[0]!.dispatchEvent(new Event("loadeddata"));
    expect(await loading).toBe(poster);
    const webm = `data:video/webm;base64,${readFileSync("tests/fixtures/background-loop.webm").toString("base64")}`;
    const failure = api.loadBackgroundVideoPoster(webm);
    decoders[1]!.dispatchEvent(new Event("error"));
    expect(await failure).toBeUndefined();
    const retry = api.loadBackgroundVideoPoster(webm);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await retry).toBeUndefined();
    expect(decoders[2]!.getAttribute("src")).toBeNull();
    expect(decoders[2]!.onerror).toBeNull();
  });

  it("canvas不可用时安全退回，不把空画布当成封面", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const loading = api.loadBackgroundVideoPoster(source);
    decoders[0]!.dispatchEvent(new Event("loadeddata"));
    expect(await loading).toBeUndefined();
    expect(api.cachedBackgroundVideoPoster(source)).toBeUndefined();
  });

  it("只保留最近8张首帧，淘汰后重新解码", async () => {
    const variants: string[] = [];
    for (let index = 0; index < 9; index++) {
      const bytes = Buffer.from(
        readFileSync("tests/fixtures/api-tutorial.mp4"),
      );
      bytes.writeUInt32BE(index + 1, bytes.indexOf("mvhd") + 8);
      const variant = `data:video/mp4;base64,${bytes.toString("base64")}`;
      variants.push(variant);
      const loading = api.loadBackgroundVideoPoster(variant);
      decoders[index]!.dispatchEvent(new Event("loadeddata"));
      expect(await loading).toBe(poster);
    }
    expect(api.cachedBackgroundVideoPoster(variants[0]!)).toBeUndefined();
    expect(api.cachedBackgroundVideoPoster(variants[8]!)).toBe(poster);
    const reloading = api.loadBackgroundVideoPoster(variants[0]!);
    expect(decoders).toHaveLength(10);
    decoders[9]!.dispatchEvent(new Event("loadeddata"));
    expect(await reloading).toBe(poster);
  });
});
