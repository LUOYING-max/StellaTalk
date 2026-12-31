import { prepareCover } from "../media/cover";
import type { MomentMedia } from "./types";

export const MAX_MOMENT_IMAGES = 3;
export const MAX_MOMENT_IMAGE_LENGTH = 300 * 1024;
export const MAX_MOMENT_MEDIA_LENGTH = 1024 * 1024;

/** Return only the newly selected images; include existing media in all limits. */
export async function prepareMomentImages(
  files: readonly File[],
  options: { existing?: readonly MomentMedia[]; signal?: AbortSignal } = {},
): Promise<MomentMedia[]> {
  const existing = options.existing ?? [];
  if (existing.length + files.length > MAX_MOMENT_IMAGES)
    throw new Error(`每条动态最多添加 ${MAX_MOMENT_IMAGES} 张图片。`);
  let total = existing.reduce((length, media) => length + media.url.length, 0);
  if (total > MAX_MOMENT_MEDIA_LENGTH)
    throw new Error("图片总大小过大，请移除部分图片后重试。");
  const images: MomentMedia[] = [];
  for (const file of files) {
    options.signal?.throwIfAborted();
    let url: string;
    try {
      url = await prepareCover(file, { maxLength: MAX_MOMENT_IMAGE_LENGTH });
    } catch (cause) {
      throw new Error(
        cause instanceof Error
          ? cause.message.replaceAll("封面", "图片")
          : "图片处理失败，请重新选择。",
      );
    }
    options.signal?.throwIfAborted();
    total += url.length;
    if (url.length > MAX_MOMENT_IMAGE_LENGTH || total > MAX_MOMENT_MEDIA_LENGTH)
      throw new Error("图片总大小过大，请选择更小的图片。");
    images.push({
      type: "image",
      url,
      mimeType: url.slice(5, url.indexOf(";")),
      alt: "分享的图片",
    });
  }
  options.signal?.throwIfAborted();
  return images;
}
