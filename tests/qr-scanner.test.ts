import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises, mount, type VueWrapper } from "@vue/test-utils";
import QrScannerDialog from "../src/components/QrScannerDialog.vue";
import {
  createQrScanner,
  decodeQrPixels,
  type QrScanner,
} from "../src/core/platform/qr-scanner";
import { scannerFixture, scannerFixtureRaw } from "./fixtures/qr-scanner";

const native = vi.hoisted(() => ({
  enabled: false,
  register: vi.fn(),
  getState: vi.fn(),
  remove: vi.fn(),
  changed: undefined as ((state: { isActive: boolean }) => void) | undefined,
}));
vi.mock("@capacitor/core", async (original) => {
  const actual = await original<typeof import("@capacitor/core")>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, isNativePlatform: () => native.enabled },
  };
});
vi.mock("@capacitor/app", () => ({
  App: { addListener: native.register, getState: native.getState },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function camera() {
  const video = Object.assign(new EventTarget(), {
    stop: vi.fn(),
    readyState: "live",
    kind: "video",
  });
  const extra = Object.assign(new EventTarget(), {
    stop: vi.fn(),
    readyState: "live",
    kind: "audio",
  });
  const stream = Object.assign(new EventTarget(), {
    getTracks: () => [video, extra],
    getVideoTracks: () => [video],
  }) as unknown as MediaStream;
  return { stream, video, extra };
}

let getUserMedia: ReturnType<typeof vi.fn>;
let currentCamera: ReturnType<typeof camera>;
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let hidden: boolean;
let wrapper: VueWrapper | undefined;
const controllers: QrScanner[] = [];

beforeEach(() => {
  native.enabled = false;
  native.changed = undefined;
  native.remove.mockReset().mockResolvedValue(undefined);
  native.getState.mockReset().mockResolvedValue({ isActive: true });
  native.register.mockReset().mockImplementation(async (_event, callback) => {
    native.changed = callback;
    return { remove: native.remove };
  });
  currentCamera = camera();
  getUserMedia = vi.fn().mockResolvedValue(currentCamera.stream);
  vi.stubGlobal("navigator", {
    userAgent: navigator.userAgent,
    mediaDevices: { getUserMedia },
  });
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  frames = new Map();
  nextFrame = 0;
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => {
    frames.set(++nextFrame, callback);
    return nextFrame;
  });
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
    frames.delete(id);
  });
});

afterEach(async () => {
  wrapper?.unmount();
  wrapper = undefined;
  for (const controller of controllers) controller.dispose();
  controllers.length = 0;
  await flushPromises();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function controller(video = document.createElement("video")) {
  const onScan = vi.fn(),
    onError = vi.fn(),
    onStateChange = vi.fn();
  const scanner = createQrScanner({ video, onScan, onError, onStateChange });
  controllers.push(scanner);
  return { scanner, video, onScan, onError, onStateChange };
}

function preview(video: HTMLVideoElement, width: number, height: number) {
  Object.defineProperties(video, {
    videoWidth: { value: width, configurable: true },
    videoHeight: { value: height, configurable: true },
    readyState: { value: 2, configurable: true },
  });
}

function next(timestamp = 1000) {
  const [id, callback] = frames.entries().next().value!;
  frames.delete(id);
  callback(timestamp);
  return callback;
}

function pixels(data = scannerFixture()) {
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage,
    getImageData: () => data,
  } as unknown as CanvasRenderingContext2D);
  return { ...data, drawImage };
}

function show(props = { open: true, preview: false }) {
  wrapper = mount(QrScannerDialog, { attachTo: document.body, props });
  return wrapper;
}

function button(label: string) {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>("button"),
  ].find((item) => item.textContent?.includes(label));
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}

describe("本地二维码解码", () => {
  it.each([false, true])("用真实 jsQR 解码固定像素（反色：%s）", (inverted) => {
    const { data, width, height } = scannerFixture(inverted);
    expect(decodeQrPixels(data, width, height)).toBe(scannerFixtureRaw);
  });

  it("空白画面与越界尺寸不生成扫码结果", () => {
    expect(
      decodeQrPixels(new Uint8ClampedArray(20 * 20 * 4).fill(255), 20, 20),
    ).toBeNull();
    expect(decodeQrPixels(new Uint8ClampedArray(4), 9600, 9600)).toBeNull();
    expect(decodeQrPixels(new Uint8ClampedArray(4), 1.5, 1)).toBeNull();
    expect(decodeQrPixels(new Uint8ClampedArray(4), 2, 2)).toBeNull();
  });
});

describe("相机会话生命周期", () => {
  it("只在显式开始时请求后置摄像头且从不请求音频", async () => {
    const { scanner } = controller();
    expect(getUserMedia).not.toHaveBeenCalled();
    await scanner.start();
    expect(getUserMedia).toHaveBeenCalledWith({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
    });
    await scanner.start();
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it("取消授权等待后，迟到的流立即关闭全部 tracks", async () => {
    const pending = deferred<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);
    const { scanner, video, onError, onScan } = controller();
    const started = scanner.start();
    scanner.stop();
    pending.resolve(currentCamera.stream);
    await started;
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(currentCamera.extra.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
    expect(frames.size).toBe(0);
    expect(onError).not.toHaveBeenCalled();
    expect(onScan).not.toHaveBeenCalled();
  });

  it("取消后重新开始不被前一次迟到的流覆盖或释放", async () => {
    const first = camera(),
      second = camera(),
      pending = deferred<MediaStream>();
    getUserMedia
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(second.stream);
    const { scanner, video } = controller();
    const started = scanner.start();
    scanner.stop();
    await scanner.start();
    pending.resolve(first.stream);
    await started;
    expect(first.video.stop).toHaveBeenCalledOnce();
    expect(first.extra.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBe(second.stream);
    expect(second.video.stop).not.toHaveBeenCalled();
    expect(frames.size).toBe(1);
  });

  it("播放尚未完成时卸载会释放流且不会启动扫描循环", async () => {
    const playing = deferred<void>();
    vi.mocked(HTMLMediaElement.prototype.play).mockReturnValue(playing.promise);
    const { scanner } = controller();
    const started = scanner.start();
    await flushPromises();
    scanner.dispose();
    playing.resolve();
    await started;
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(currentCamera.extra.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    await scanner.start();
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it.each([
    ["NotAllowedError", "denied"],
    ["NotFoundError", "missing"],
    ["NotReadableError", "busy"],
  ])("处理 %s 并提供手动输入提示", async (name, code) => {
    getUserMedia.mockRejectedValue(
      new DOMException("private device detail", name),
    );
    const { scanner, onError } = controller();
    await scanner.start();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code }));
    expect(onError.mock.calls[0]![0].message).not.toContain(
      "private device detail",
    );
    expect(frames.size).toBe(0);
  });

  it("无相机 API 时可读地失败", async () => {
    vi.stubGlobal("navigator", {});
    const { scanner, onError } = controller();
    await scanner.start();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "unsupported" }),
    );
  });

  it.each([
    "hidden",
    "pagehide",
    "track-ended",
    "stream-inactive",
    "video-ended",
  ])("%s 立即停止所有 tracks 和解码帧", async (event) => {
    const { scanner, video, onError } = controller();
    await scanner.start();
    if (event === "hidden") {
      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
    }
    if (event === "pagehide") window.dispatchEvent(new Event("pagehide"));
    if (event === "track-ended")
      currentCamera.video.dispatchEvent(new Event("ended"));
    if (event === "stream-inactive")
      currentCamera.stream.dispatchEvent(new Event("inactive"));
    if (event === "video-ended") video.dispatchEvent(new Event("ended"));
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(currentCamera.extra.stop).toHaveBeenCalledOnce();
    expect(video.srcObject).toBeNull();
    expect(frames.size).toBe(0);
    expect(onError).toHaveBeenCalledOnce();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it("后台取消等待授权，返回前台也不会自动再申请相机", async () => {
    const pending = deferred<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);
    const { scanner, onError } = controller();
    const started = scanner.start();
    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    pending.resolve(currentCamera.stream);
    await started;
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "paused" }),
    );
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });

  it("原生 appStateChange 也会关闭相机，即使 document.hidden 未更新", async () => {
    native.enabled = true;
    const { scanner } = controller();
    await scanner.start();
    native.changed?.({ isActive: false });
    await flushPromises();
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(currentCamera.extra.stop).toHaveBeenCalledOnce();
    expect(native.remove).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    native.changed?.({ isActive: true });
    expect(getUserMedia).toHaveBeenCalledOnce();
  });

  it("原生监听迟到注册后也会移除，卸载不泄漏回调", async () => {
    native.enabled = true;
    const registration = deferred<{ remove: typeof native.remove }>();
    native.register.mockReturnValue(registration.promise);
    const { scanner } = controller();
    await scanner.start();
    scanner.dispose();
    registration.resolve({ remove: native.remove });
    await flushPromises();
    expect(native.remove).toHaveBeenCalledOnce();
    expect(native.getState).not.toHaveBeenCalled();
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
  });

  it("原生查询已在后台时关闭后续获准的摄像头", async () => {
    native.enabled = true;
    native.getState.mockResolvedValue({ isActive: false });
    const pending = deferred<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);
    const { scanner, onError } = controller();
    const started = scanner.start();
    await flushPromises();
    pending.resolve(currentCamera.stream);
    await started;
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "paused" }),
    );
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(native.remove).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });

  it("真实像素只触发一次结果，识别后立即释放相机", async () => {
    const image = pixels();
    const { scanner, video, onScan } = controller();
    preview(video, image.width, image.height);
    await scanner.start();
    const staleFrame = next();
    staleFrame(1200);
    expect(onScan).toHaveBeenCalledExactlyOnceWith(scannerFixtureRaw);
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(currentCamera.extra.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
    expect(video.srcObject).toBeNull();
  });

  it("大画面按比例限为 960px，解码最多每 125ms 一次", async () => {
    const image = pixels({
      data: new Uint8ClampedArray(960 * 720 * 4).fill(255),
      width: 960,
      height: 720,
    });
    const { scanner, video } = controller();
    preview(video, 4000, 3000);
    await scanner.start();
    next(1000);
    next(1050);
    next(1125);
    expect(image.drawImage).toHaveBeenCalledTimes(2);
    expect(image.drawImage).toHaveBeenCalledWith(video, 0, 0, 960, 720);
  });

  it("画面不可读取时释放相机并结束循环", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    const { scanner, video, onError } = controller();
    preview(video, 100, 100);
    await scanner.start();
    next();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({ code: "unavailable" }),
    );
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });
});

describe("扫码弹窗", () => {
  it("打开弹窗不自动使用相机，用户点击后开始", async () => {
    const view = show();
    await flushPromises();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    button("开启相机").click();
    await flushPromises();
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(view.text()).not.toContain(scannerFixtureRaw);
  });

  it("预览模式保留手动输入且不请求相机", async () => {
    const view = show({ open: true, preview: true });
    await flushPromises();
    expect(button("开启相机").disabled).toBe(true);
    button("手动输入").click();
    expect(view.emitted("manual")).toHaveLength(1);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it.each(["取消", "手动输入", "关闭弹窗", "prop-close", "unmount"])(
    "%s 关闭正在运行的相机",
    async (method) => {
      const view = show();
      await flushPromises();
      button("开启相机").click();
      await flushPromises();
      if (method === "关闭弹窗")
        document
          .querySelector<HTMLButtonElement>('[aria-label="关闭弹窗"]')!
          .click();
      else if (method === "prop-close") await view.setProps({ open: false });
      else if (method === "unmount") {
        view.unmount();
        wrapper = undefined;
      } else button(method).click();
      expect(currentCamera.video.stop).toHaveBeenCalledOnce();
      expect(currentCamera.extra.stop).toHaveBeenCalledOnce();
      expect(frames.size).toBe(0);
      if (method === "取消" || method === "关闭弹窗")
        expect(view.emitted("close")).toHaveLength(1);
      if (method === "手动输入") expect(view.emitted("manual")).toHaveLength(1);
    },
  );

  it("关闭时授权仍未完成，迟到的相机不会留在后台", async () => {
    const pending = deferred<MediaStream>();
    getUserMedia.mockReturnValue(pending.promise);
    show();
    await flushPromises();
    button("开启相机").click();
    await flushPromises();
    button("取消").click();
    pending.resolve(currentCamera.stream);
    await flushPromises();
    expect(currentCamera.video.stop).toHaveBeenCalledOnce();
    expect(currentCamera.extra.stop).toHaveBeenCalledOnce();
    expect(frames.size).toBe(0);
  });

  it("扫码发送原始结果一次且不写日志或 storage", async () => {
    const image = pixels();
    const log = vi.spyOn(console, "log"),
      info = vi.spyOn(console, "info"),
      storage = vi.spyOn(Storage.prototype, "setItem");
    const view = show();
    await flushPromises();
    preview(document.querySelector("video")!, image.width, image.height);
    button("开启相机").click();
    await flushPromises();
    const stale = next();
    stale(1400);
    await flushPromises();
    expect(view.emitted("scan")).toEqual([[scannerFixtureRaw]]);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(log).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(storage).not.toHaveBeenCalled();
  });
});
