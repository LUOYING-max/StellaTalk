import { prepareCover } from "../media/cover";
import { MAX_CUSTOM_PET_IMAGE_LENGTH } from "./custom";

export function isPetAtlasSize(width: number, height: number): boolean {
  return (
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width >= 4 &&
    width <= 2048 &&
    height >= 2 &&
    height <= 1024 &&
    width % 4 === 0 &&
    height % 2 === 0 &&
    width === height * 2
  );
}

/** Keep all eight cells; a sprite sheet must never be cropped to a cover. */
export async function preparePetAtlas(
  file: File,
  maxLength = MAX_CUSTOM_PET_IMAGE_LENGTH,
): Promise<string> {
  if (!file.size || file.size > 10 * 1024 * 1024)
    throw new Error("宠物图集不能为空，且不能超过 10 MB。");
  const source = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reader.onabort = () =>
      reject(new Error("宠物图集读取失败。"));
    reader.readAsDataURL(file);
  });
  const payload = source.slice(source.indexOf(",") + 1);
  const bytes = atob(payload.slice(0, 64));
  const mime = bytes.startsWith("\x89PNG\r\n\x1a\n")
    ? "image/png"
    : bytes.startsWith("\xff\xd8\xff")
      ? "image/jpeg"
      : bytes.startsWith("RIFF") && bytes.slice(8, 12) === "WEBP"
        ? "image/webp"
        : "";
  if (!mime) throw new Error("宠物图集仅支持 PNG、JPEG 或 WebP。");
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    const finish = (cause?: Error) => {
      clearTimeout(timeout);
      image.onload = image.onerror = null;
      image.src = "";
      if (cause) reject(cause);
      else resolve();
    };
    const timeout = setTimeout(
      () => finish(new Error("宠物图集读取超时。")),
      15_000,
    );
    image.onload = () =>
      finish(
        isPetAtlasSize(image.naturalWidth, image.naturalHeight)
          ? undefined
          : new Error(
              "动作图集需为 4 列 × 2 行，整图比例 2:1，最大 2048 × 1024 像素。",
            ),
      );
    image.onerror = () =>
      finish(new Error("无法识别宠物图集，请重新选择图片。"));
    image.src = `data:${mime};base64,${payload}`;
  });
  return prepareCover(file, {
    maxLength,
    inputTypes: ["image/png", "image/jpeg", "image/webp"],
  });
}
