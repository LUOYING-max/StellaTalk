import { MAX_PERSONA_COVER_LENGTH, prepareCover } from "./cover";
import {
  checkBackgroundDuration,
  MAX_BACKGROUND_SECONDS,
} from "./background-duration";

export const MAX_BACKGROUND_LENGTH = 2 * 1024 * 1024;
export const BACKGROUND_ACCEPT =
  "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,.apng,.mp4,.webm";
type BackgroundMime =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "image/gif"
  | "video/mp4"
  | "video/webm";
function signature(bytes: string): BackgroundMime | undefined {
  if (bytes.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (bytes.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (bytes.length >= 16 && /^GIF8[79]a/.test(bytes)) return "image/gif";
  if (bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP")
    return "image/webp";
  if (
    bytes.length >= 16 &&
    bytes.slice(4, 8) === "ftyp" &&
    /^(?:isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash)/.test(bytes.slice(8, 12))
  )
    return "video/mp4";
  if (
    bytes.length >= 16 &&
    bytes.startsWith("\x1a\x45\xdf\xa3") &&
    bytes.slice(0, 1024).includes("webm")
  )
    return "video/webm";
  return undefined;
}
export function backgroundMime(value: unknown): BackgroundMime | undefined {
  if (typeof value !== "string" || value.length > MAX_BACKGROUND_LENGTH) return;
  const match =
    /^data:(image\/(?:jpeg|png|webp|gif)|video\/(?:mp4|webm));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      value,
    );
  if (!match || match[2]!.length % 4) return;
  try {
    const bytes = atob(match[2]!);
    if (btoa(bytes) === match[2] && signature(bytes) === match[1]) {
      checkBackgroundDuration(bytes, match[1]!);
      return match[1] as BackgroundMime;
    }
  } catch {
    /* Invalid input is never used as a URL. */
  }
}
export const isBackgroundMedia = (value: unknown): value is string =>
  !!backgroundMime(value);
export const isVideoBackground = (value: unknown): value is string =>
  backgroundMime(value)?.startsWith("video/") === true;
export const validateBackground = (value: unknown): value is string =>
  value === "" || isBackgroundMedia(value);
export const validatePersonaBackground = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= MAX_PERSONA_COVER_LENGTH &&
  validateBackground(value);
function read(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("背景读取失败。"));
    reader.onerror = reader.onabort = () => reject(new Error("背景读取失败。"));
    reader.readAsDataURL(file);
  });
}
export async function isDynamicBackground(file: File): Promise<boolean> {
  if (!file.size || file.size > 10 * 1024 * 1024)
    throw new Error("背景文件不能为空，且不能超过 10 MB。");
  const source = await read(file);
  const value = atob(source.slice(source.indexOf(",") + 1));
  const mime = signature(value);
  if (!mime)
    throw new Error(
      "请选择 JPEG、PNG、GIF、WebP、MP4 或 WebM；其他视频请先导出为 MP4（H.264）或 WebM。",
    );
  return checkBackgroundDuration(value, mime) !== undefined;
}
function decode(source: string, video: boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const element = video ? document.createElement("video") : new Image();
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      element.onload = element.onerror = null;
      if (element instanceof HTMLVideoElement) {
        element.onloadedmetadata = null;
        element.removeAttribute("src");
        element.load();
      }
      if (error) reject(error);
      else resolve();
    };
    const timeout = setTimeout(
      () => finish(new Error("背景载入超时，请重试。")),
      15_000,
    );
    const loaded = () => {
      const width =
        element instanceof HTMLVideoElement
          ? element.videoWidth
          : element.naturalWidth;
      const height =
        element instanceof HTMLVideoElement
          ? element.videoHeight
          : element.naturalHeight;
      if (
        !width ||
        !height ||
        width > 4096 ||
        height > 4096 ||
        width * height > 16_000_000
      )
        return finish(new Error("背景尺寸需在 4096×4096 以内。"));
      if (
        element instanceof HTMLVideoElement &&
        (!Number.isFinite(element.duration) ||
          element.duration <= 0 ||
          element.duration > MAX_BACKGROUND_SECONDS)
      )
        return finish(new Error("动态背景不能超过 10 秒。"));
      finish();
    };
    element.onerror = () =>
      finish(
        new Error(
          "当前设备无法播放此素材，请使用 GIF、动态 WebP、H.264 MP4 或 WebM。",
        ),
      );
    if (element instanceof HTMLVideoElement) {
      element.preload = "metadata";
      element.muted = true;
      element.onloadedmetadata = loaded;
    } else element.onload = loaded;
    element.src = source;
  });
}
/** Keep animated bytes intact; static covers keep their existing compression path. */
export async function prepareBackground(
  file: File,
  options: { maxLength?: number } = {},
): Promise<string> {
  const maxLength = options.maxLength ?? MAX_BACKGROUND_LENGTH;
  if (
    !Number.isSafeInteger(maxLength) ||
    maxLength < 1 ||
    maxLength > MAX_BACKGROUND_LENGTH
  )
    throw new Error("背景大小限制无效。");
  if (!(await isDynamicBackground(file)))
    return prepareCover(file, { maxLength });
  const source = await read(file);
  const bytes = atob(source.slice(source.indexOf(",") + 1));
  const mime = signature(bytes);
  const normalized = `data:${mime};base64,${btoa(bytes)}`;
  if (normalized.length > maxLength)
    throw new Error(
      `动态背景不能超过 ${Math.floor(((maxLength - 64) * 3) / 4 / 1024)} KiB。`,
    );
  if (!isBackgroundMedia(normalized)) throw new Error("动态背景格式无效。");
  await decode(normalized, mime!.startsWith("video/"));
  return normalized;
}
