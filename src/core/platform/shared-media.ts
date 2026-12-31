import {
  Capacitor,
  registerPlugin,
  type PluginListenerHandle,
} from "@capacitor/core";

export interface SharedImage {
  /** Raw base64, without a data URL prefix. The native side has already closed the content URI. */
  base64: string;
  mimeType: "image/jpeg" | "image/png" | "image/gif" | "image/webp";
  name: string;
}
export interface SharedImageBatch {
  images: SharedImage[];
  errors: string[];
}
interface SharedImagesPlugin {
  consumeSharedImages(): Promise<unknown>;
  addListener(
    event: "sharedImagesReceived",
    listener: () => void,
  ): Promise<PluginListenerHandle>;
}

const SharedImages = registerPlugin<SharedImagesPlugin>("SharedImages");
export const MAX_SHARED_IMAGES = 9;
export const MAX_SHARED_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_SHARED_BATCH_BYTES = 30 * 1024 * 1024;
const TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

export function isSharedMediaSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";
}

function sizeOf(base64: string): number {
  if (
    !base64.length ||
    base64.length % 4 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)
  )
    return 0;
  return (
    (base64.length / 4) * 3 -
    (base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0)
  );
}

/** Consume is atomic in native code, so a startup poll and notification never duplicate media. */
export async function consumeSharedImages(): Promise<SharedImageBatch> {
  if (!isSharedMediaSupported()) return { images: [], errors: [] };
  const result = await SharedImages.consumeSharedImages();
  if (!result || typeof result !== "object")
    throw new Error("无法读取系统分享的图片。");
  const payload = result as { images?: unknown; errors?: unknown };
  if (!Array.isArray(payload.images) || !Array.isArray(payload.errors))
    throw new Error("无法读取系统分享的图片。");
  const images: SharedImage[] = [];
  const errors = payload.errors
    .filter((value): value is string => typeof value === "string")
    .slice(0, 20)
    .map((value) => value.slice(0, 300));
  let total = 0;
  for (const raw of payload.images.slice(0, MAX_SHARED_IMAGES)) {
    if (!raw || typeof raw !== "object") {
      errors.push("已跳过无效的共享图片。");
      continue;
    }
    const image = raw as Partial<SharedImage>;
    if (
      typeof image.base64 !== "string" ||
      image.base64.length > Math.ceil(MAX_SHARED_IMAGE_BYTES / 3) * 4 ||
      typeof image.mimeType !== "string" ||
      !TYPES.has(image.mimeType) ||
      typeof image.name !== "string"
    ) {
      errors.push("已跳过格式或大小不支持的共享图片。");
      continue;
    }
    const size = sizeOf(image.base64);
    if (
      !size ||
      size > MAX_SHARED_IMAGE_BYTES ||
      total + size > MAX_SHARED_BATCH_BYTES
    ) {
      errors.push("已跳过大小超出限制的共享图片。");
      continue;
    }
    images.push({
      base64: image.base64,
      mimeType: image.mimeType as SharedImage["mimeType"],
      name:
        Array.from(image.name, (character) =>
          character.charCodeAt(0) < 32 ||
          character === "/" ||
          character === "\\"
            ? "_"
            : character,
        )
          .join("")
          .slice(0, 255) || "共享图片",
    });
    total += size;
  }
  if (payload.images.length > MAX_SHARED_IMAGES)
    errors.push("一次最多导入 9 张图片，超出的图片已跳过。");
  return { images, errors: errors.slice(0, 20) };
}

export function sharedImageToFile(image: SharedImage): File {
  const size = sizeOf(image.base64);
  if (!TYPES.has(image.mimeType) || !size || size > MAX_SHARED_IMAGE_BYTES)
    throw new Error("共享图片格式或大小不支持。");
  const data = atob(image.base64);
  const bytes = Uint8Array.from(data, (character) => character.charCodeAt(0));
  return new File([bytes], image.name, { type: image.mimeType });
}

/** Listen before the initial consume: this covers both cold starts and later onNewIntent deliveries. */
export async function installSharedMedia(
  onBatch: (batch: SharedImageBatch) => void,
): Promise<() => void> {
  if (!isSharedMediaSupported()) return () => undefined;
  let stopped = false;
  let requested = false;
  let draining: Promise<void> | undefined;
  function drain(): Promise<void> {
    requested = true;
    if (draining) return draining;
    draining = (async () => {
      while (requested && !stopped) {
        requested = false;
        try {
          const batch = await consumeSharedImages();
          if (!stopped && (batch.images.length || batch.errors.length))
            onBatch(batch);
        } catch {
          if (!stopped)
            onBatch({
              images: [],
              errors: ["无法读取系统分享的图片，请重新分享。"],
            });
        }
      }
    })().finally(() => {
      draining = undefined;
      if (!stopped && requested) void drain();
    });
    return draining;
  }
  const listener = await SharedImages.addListener(
    "sharedImagesReceived",
    () => {
      void drain();
    },
  );
  await drain();
  return () => {
    stopped = true;
    requested = false;
    void listener.remove().catch(() => undefined);
  };
}
