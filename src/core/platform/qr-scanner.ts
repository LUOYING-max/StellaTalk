import jsQR from "jsqr";
import { App } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";

export type QrScannerState =
  "idle" | "requesting" | "scanning" | "scanned" | "error";

export interface QrScannerError {
  code:
    | "unsupported"
    | "denied"
    | "missing"
    | "busy"
    | "ended"
    | "paused"
    | "unavailable";
  message: string;
}

interface QrScannerOptions {
  video: HTMLVideoElement;
  onScan: (raw: string) => void;
  onError: (error: QrScannerError) => void;
  onStateChange?: (state: QrScannerState) => void;
}

export interface QrScanner {
  /** Call only from a deliberate user action. Opening a dialog does not start a camera. */
  start(): Promise<void>;
  stop(): void;
  dispose(): void;
}

const MAX_FRAME_SIDE = 960;
const FRAME_INTERVAL_MS = 125;

/** Runs entirely on local pixels, including WebViews without BarcodeDetector. */
export function decodeQrPixels(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_FRAME_SIDE ||
    height > MAX_FRAME_SIDE ||
    data.length !== width * height * 4
  )
    return null;
  return (
    jsQR(data, width, height, { inversionAttempts: "attemptBoth" })?.data ??
    null
  );
}

function cameraError(error: unknown): QrScannerError {
  const name =
    error && typeof error === "object" && "name" in error ? error.name : "";
  if (
    name === "NotAllowedError" ||
    name === "PermissionDeniedError" ||
    name === "SecurityError"
  )
    return {
      code: "denied",
      message: "未获得相机权限，请允许使用相机后重试，或手动输入。",
    };
  if (name === "NotFoundError" || name === "DevicesNotFoundError")
    return {
      code: "missing",
      message: "没有找到可用摄像头，可以手动输入连接信息。",
    };
  if (name === "NotReadableError" || name === "TrackStartError")
    return {
      code: "busy",
      message: "摄像头暂时无法使用，请关闭其他占用相机的应用后重试。",
    };
  return {
    code: "unavailable",
    message: "无法开启摄像头，请重试或手动输入连接信息。",
  };
}

function releaseStream(stream: MediaStream) {
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // One failed track must not prevent the other tracks from being released.
    }
  }
}

/** Owns one camera session. Every asynchronous continuation checks its generation. */
export function createQrScanner(options: QrScannerOptions): QrScanner {
  const video = options.video;
  let state: QrScannerState = "idle";
  let generation = 0;
  let disposed = false;
  let stream: MediaStream | undefined;
  let animation: number | undefined;
  let canvas: HTMLCanvasElement | undefined;
  let nativeListener: PluginListenerHandle | undefined;
  let lastFrameAt = -Infinity;
  const trackListeners: Array<{
    track: MediaStreamTrack;
    listener: () => void;
  }> = [];

  function setState(value: QrScannerState) {
    state = value;
    options.onStateChange?.(value);
  }

  function detach() {
    generation++;
    if (animation !== undefined) window.cancelAnimationFrame(animation);
    animation = undefined;
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", onPageHide);
    const listener = nativeListener;
    nativeListener = undefined;
    if (listener) void listener.remove().catch(() => {});
    video.removeEventListener("ended", onEnded);
    for (const { track, listener } of trackListeners)
      track.removeEventListener("ended", listener);
    trackListeners.length = 0;
    const owned = stream;
    stream = undefined;
    if (owned) {
      owned.removeEventListener("inactive", onEnded);
      releaseStream(owned);
    }
    video.pause();
    video.srcObject = null;
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = undefined;
    }
  }

  function fail(error: QrScannerError) {
    if (disposed || (state !== "requesting" && state !== "scanning")) return;
    detach();
    setState("error");
    options.onError(error);
  }

  function onVisibility() {
    if (document.hidden) onPageHide();
  }

  function onPageHide() {
    fail({ code: "paused", message: "扫描已暂停，返回后请重新开启相机。" });
  }

  function onEnded() {
    fail({ code: "ended", message: "相机已停止，请重新开启相机或手动输入。" });
  }

  function watchNativeState(run: number) {
    if (!Capacitor.isNativePlatform()) return;
    void (async () => {
      try {
        const listener = await App.addListener(
          "appStateChange",
          ({ isActive }) => {
            if (generation === run && !isActive) onPageHide();
          },
        );
        if (disposed || generation !== run) {
          await listener.remove();
          return;
        }
        nativeListener = listener;
        // Catch a background transition that happened before listener registration.
        const current = await App.getState();
        if (generation === run && !current.isActive) onPageHide();
      } catch {
        // Browser visibility/pagehide handling remains available if a bridge fails.
      }
    })();
  }

  function schedule(run: number) {
    animation = window.requestAnimationFrame((timestamp) =>
      frame(run, timestamp),
    );
  }

  function frame(run: number, timestamp: number) {
    animation = undefined;
    if (disposed || generation !== run || state !== "scanning") return;
    try {
      if (
        timestamp - lastFrameAt >= FRAME_INTERVAL_MS &&
        video.readyState >= 2 &&
        video.videoWidth > 0 &&
        video.videoHeight > 0
      ) {
        lastFrameAt = timestamp;
        const ratio = Math.min(
          1,
          MAX_FRAME_SIDE / Math.max(video.videoWidth, video.videoHeight),
        );
        const width = Math.max(1, Math.round(video.videoWidth * ratio));
        const height = Math.max(1, Math.round(video.videoHeight * ratio));
        canvas ??= document.createElement("canvas");
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (!context) throw new Error("camera frame unavailable");
        context.drawImage(video, 0, 0, width, height);
        const raw = decodeQrPixels(
          context.getImageData(0, 0, width, height).data,
          width,
          height,
        );
        if (raw) {
          detach();
          setState("scanned");
          options.onScan(raw);
          return;
        }
      }
      schedule(run);
    } catch {
      fail({
        code: "unavailable",
        message: "无法读取相机画面，请重试或手动输入连接信息。",
      });
    }
  }

  return {
    async start() {
      if (disposed || state === "requesting" || state === "scanning") return;
      detach();
      const run = generation;
      lastFrameAt = -Infinity;
      setState("requesting");
      if (!navigator.mediaDevices?.getUserMedia) {
        fail({
          code: "unsupported",
          message:
            "当前环境无法使用相机，请使用 HTTPS 访问或手动输入连接信息。",
        });
        return;
      }
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("pagehide", onPageHide);
      watchNativeState(run);
      if (document.hidden) {
        onPageHide();
        return;
      }
      try {
        const acquired = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (disposed || run !== generation) {
          releaseStream(acquired);
          return;
        }
        stream = acquired;
        const tracks = acquired.getVideoTracks();
        if (
          !tracks.length ||
          tracks.some((track) => track.readyState === "ended")
        ) {
          onEnded();
          return;
        }
        for (const track of acquired.getTracks()) {
          const listener = () => onEnded();
          track.addEventListener("ended", listener);
          trackListeners.push({ track, listener });
        }
        acquired.addEventListener("inactive", onEnded);
        video.addEventListener("ended", onEnded);
        video.muted = true;
        video.playsInline = true;
        video.srcObject = acquired;
        await video.play();
        if (disposed || run !== generation) return;
        setState("scanning");
        schedule(run);
      } catch (error) {
        if (!disposed && run === generation) fail(cameraError(error));
      }
    },
    stop() {
      detach();
      if (!disposed) setState("idle");
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      detach();
    },
  };
}
