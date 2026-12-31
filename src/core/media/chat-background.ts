import { prepareCover } from "./cover";
import { isBackgroundMedia } from "./background";

export const CHAT_BACKGROUND_WIDTH = 900;
export const CHAT_BACKGROUND_HEIGHT = 1200;

export function isChatBackground(value: unknown): value is string {
  return isBackgroundMedia(value);
}

export async function loadChatBackground(
  file: File,
): Promise<HTMLImageElement> {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    throw new Error("聊天背景仅支持 JPEG、PNG 或 WebP 图片。");
  const source = await prepareCover(file, {
    inputTypes: ["image/jpeg", "image/png", "image/webp"],
  });
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("无法读取聊天背景，请重新选择图片。"));
    image.src = source;
  });
}

export function drawChatBackground(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  crop: { zoom: number; x: number; y: number },
) {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前设备无法裁剪图片。");
  const clamp = (value: number, minimum: number, maximum: number) =>
    Math.min(
      maximum,
      Math.max(minimum, Number.isFinite(value) ? value : minimum),
    );
  const zoom = clamp(crop.zoom, 1, 3);
  const scale =
    Math.max(
      CHAT_BACKGROUND_WIDTH / image.naturalWidth,
      CHAT_BACKGROUND_HEIGHT / image.naturalHeight,
    ) * zoom;
  const width = CHAT_BACKGROUND_WIDTH / scale;
  const height = CHAT_BACKGROUND_HEIGHT / scale;
  const x = (image.naturalWidth - width) * clamp(crop.x, 0, 1);
  const y = (image.naturalHeight - height) * clamp(crop.y, 0, 1);
  canvas.width = CHAT_BACKGROUND_WIDTH;
  canvas.height = CHAT_BACKGROUND_HEIGHT;
  context.drawImage(
    image,
    x,
    y,
    width,
    height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
}

export function exportChatBackground(canvas: HTMLCanvasElement): string {
  for (const quality of [0.86, 0.7, 0.5]) {
    const result = canvas.toDataURL("image/jpeg", quality);
    if (isChatBackground(result)) return result;
  }
  throw new Error("背景图片过大，请重新选择较简单的画面。");
}
