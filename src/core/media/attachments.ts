import { db } from "../../data/db";
import type { MessageAttachment } from "../../data/models";
import { inputImageType } from "./cover";

export const IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
] as const;
export const AUDIO_MIME_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/ogg",
  "audio/webm",
  "audio/mp4",
  "audio/aac",
] as const;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
export const MAX_GIF_BYTES = 5 * 1024 * 1024;
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const retainedMedia = new Map<string, Set<string>>();
export function retainAttachmentMedia(
  ownerId: string,
  attachments: readonly MessageAttachment[],
): void {
  retainedMedia.set(ownerId, new Set(attachments.map((item) => item.id)));
}
export function releaseAttachmentMedia(ownerId: string): void {
  retainedMedia.delete(ownerId);
}
export function isMediaRetained(id: string): boolean {
  return [...retainedMedia.values()].some((ids) => ids.has(id));
}

export function mediaSizeLimit(mimeType: string): number {
  return mimeType === "image/gif"
    ? MAX_GIF_BYTES
    : IMAGE_MIME_TYPES.includes(mimeType as (typeof IMAGE_MIME_TYPES)[number])
      ? MAX_IMAGE_BYTES
      : AUDIO_MIME_TYPES.includes(mimeType as (typeof AUDIO_MIME_TYPES)[number])
        ? MAX_AUDIO_BYTES
        : 0;
}

export function mediaHeaderMatches(mime: string, bytes: Uint8Array): boolean {
  const starts = (values: number[], offset = 0) =>
    values.every((value, index) => bytes[offset + index] === value);
  const word = (value: string, offset = 0) =>
    starts(
      [...value].map((char) => char.charCodeAt(0)),
      offset,
    );
  if (mime === "image/png") return starts([137, 80, 78, 71, 13, 10, 26, 10]);
  if (mime === "image/jpeg") return starts([255, 216, 255]);
  if (mime === "image/gif") return word("GIF87a") || word("GIF89a");
  if (mime === "image/webp") return word("RIFF") && word("WEBP", 8);
  if (mime === "audio/mpeg" || mime === "audio/mp3")
    return word("ID3") || (bytes[0] === 255 && ((bytes[1] ?? 0) & 224) === 224);
  if (mime === "audio/wav" || mime === "audio/x-wav")
    return word("RIFF") && word("WAVE", 8);
  if (mime === "audio/ogg") return word("OggS");
  if (mime === "audio/webm") return starts([26, 69, 223, 163]);
  if (mime === "audio/mp4") return word("ftyp", 4);
  if (mime === "audio/aac")
    return bytes[0] === 255 && ((bytes[1] ?? 0) & 246) === 240;
  return false;
}

export function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function")
    return blob.arrayBuffer().then((value) => new Uint8Array(value));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      reader.result instanceof ArrayBuffer
        ? resolve(new Uint8Array(reader.result))
        : reject(new Error("媒体文件读取失败。"));
    reader.onerror = reader.onabort = () =>
      reject(new Error("媒体文件读取失败。"));
    reader.readAsArrayBuffer(blob);
  });
}

export function bytesBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32768)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 32768));
  return btoa(binary);
}

export async function blobDataUrl(blob: Blob): Promise<string> {
  return `data:${blob.type};base64,${bytesBase64(await readBlobBytes(blob))}`;
}

export async function mediaDataUrl(id: string): Promise<string> {
  const record = await db.media.get(id);
  if (!record) throw new Error("附件文件不存在，请重新添加。");
  return blobDataUrl(record.blob);
}

/** Vision providers receive a still PNG while the original GIF remains animated in chat. */
export async function mediaVisionDataUrl(id: string): Promise<string> {
  const record = await db.media.get(id);
  if (!record || !IMAGE_MIME_TYPES.some((type) => type === record.mimeType))
    throw new Error("图片附件不存在，请重新添加。");
  const bytes = await readBlobBytes(record.blob);
  if (!mediaHeaderMatches(record.mimeType, bytes))
    throw new Error("图片文件内容与记录格式不符，请重新添加。");
  // Stored Blob.type can be empty after a platform round trip. The validated
  // media record and matching file header determine the model's input type.
  const source = `data:${record.mimeType};base64,${bytesBase64(bytes)}`;
  if (record.mimeType !== "image/gif") return source;
  const image = await decodeImage(source);
  if (!dimensionsValid(image.naturalWidth, image.naturalHeight))
    throw new Error("GIF 图片尺寸无效或过大。");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前环境无法将 GIF 转为模型可识别的图片。");
  for (const edge of [1600, 1200, 800, 400]) {
    const scale = Math.min(
      1,
      edge / image.naturalWidth,
      edge / image.naturalHeight,
    );
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const result = canvas.toDataURL("image/png");
    if (
      result.startsWith("data:image/png;base64,") &&
      result.length <= Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 22
    )
      return result;
  }
  throw new Error("GIF 首帧转换后仍超过 2 MB，请选择较小的表情。");
}

function decodeImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(
        new Error("无法识别这张图片，文件可能损坏或当前设备不支持其编码。"),
      );
    image.src = source;
  });
}

function dimensionsValid(width: number, height: number): boolean {
  return (
    Number.isInteger(width) &&
    Number.isInteger(height) &&
    width > 0 &&
    height > 0 &&
    width <= 16384 &&
    height <= 16384 &&
    width * height <= 40_000_000
  );
}

/** Decode local bitmaps before storing; GIF bytes remain intact to preserve animation. */
export async function prepareImageAttachment(
  file: Blob,
  kind: "image" | "sticker" = "image",
  options: { signal?: AbortSignal; current?: () => boolean } = {},
): Promise<MessageAttachment> {
  const check = () => {
    options.signal?.throwIfAborted();
    if (options.current && !options.current())
      throw new Error("图片处理已停止。");
  };
  check();
  if (!file.size || file.size > 20 * 1024 * 1024)
    throw new Error("图片不能为空或超过 20 MB。");
  const bytes = await readBlobBytes(file);
  check();
  const mimeType = inputImageType(
    String.fromCharCode(...bytes.subarray(0, 4096)),
  );
  if (!mimeType || mimeType === "image/svg+xml")
    throw new Error("文件内容与支持的位图格式不符，不支持 SVG 图片。");
  if (mimeType === "image/gif" && file.size > MAX_GIF_BYTES)
    throw new Error("GIF 表情不能为空或超过 5 MB。");
  // Bound formats with fixed dimension headers before asking the browser to decode.
  if (
    mimeType === "image/gif" &&
    bytes.length >= 10 &&
    !dimensionsValid(bytes[6]! | (bytes[7]! << 8), bytes[8]! | (bytes[9]! << 8))
  )
    throw new Error("图片尺寸无效或超过 4000 万像素，请先缩小图片。");
  if (mimeType === "image/png" && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (!dimensionsValid(view.getUint32(16), view.getUint32(20)))
      throw new Error("图片尺寸无效或超过 4000 万像素，请先缩小图片。");
  }
  const image = await decodeImage(
    `data:${mimeType};base64,${bytesBase64(bytes)}`,
  );
  check();
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!dimensionsValid(width, height))
    throw new Error("图片尺寸无效或超过 4000 万像素，请先缩小图片。");
  let output =
    file.type === mimeType ? file : file.slice(0, file.size, mimeType);
  let outputWidth = width;
  let outputHeight = height;
  let name =
    "name" in file && typeof file.name === "string"
      ? file.name.slice(0, 255)
      : kind === "sticker"
        ? "表情"
        : "图片";
  if (
    mimeType !== "image/gif" &&
    (!IMAGE_MIME_TYPES.some((type) => type === mimeType) ||
      Math.max(width, height) > 1600 ||
      file.size > MAX_IMAGE_BYTES)
  ) {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前环境无法压缩图片，请选择较小的图片。");
    let compressed: Blob | undefined;
    for (const edge of [1600, 1200, 800, 400]) {
      const scale = Math.min(1, edge / width, edge / height);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.88, 0.7, 0.5]) {
        const candidate = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, "image/webp", quality),
        );
        check();
        if (
          candidate &&
          candidate.size > 0 &&
          candidate.size <= MAX_IMAGE_BYTES &&
          mediaSizeLimit(candidate.type)
        ) {
          compressed = candidate;
          break;
        }
      }
      if (compressed) {
        outputWidth = canvas.width;
        outputHeight = canvas.height;
        break;
      }
    }
    if (!compressed)
      throw new Error("压缩后的图片仍超过 2 MB，请选择较小的图片。");
    output = compressed;
    name =
      name.replace(/\.[^.]+$/, "") +
      (output.type === "image/png" ? ".png" : ".webp");
  }
  const { repository } = await import("../../data/repositories");
  check();
  return repository.saveMedia(output, {
    kind,
    name: name || "图片",
    width: outputWidth,
    height: outputHeight,
    current: () =>
      !options.signal?.aborted && (!options.current || options.current()),
  });
}
