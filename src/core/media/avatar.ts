import { avatarCropRect, type AvatarCrop } from "./avatar-crop";

/** 头像仅保留内嵌位图或原有文字，不接受远程地址、磁盘路径或 SVG。 */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
const MAX_AVATAR_LENGTH = 200 * 1024;
const MAX_OUTPUT_LENGTH = 180 * 1024;
const MAX_INPUT_BYTES = 5 * 1024 * 1024;

function imageHeaderMatches(mime: string, bytes: string): boolean {
  const byte = (index: number) => bytes.charCodeAt(index);
  if (mime === "image/png")
    return [137, 80, 78, 71, 13, 10, 26, 10].every(
      (value, index) => byte(index) === value,
    );
  if (mime === "image/jpeg")
    return byte(0) === 255 && byte(1) === 216 && byte(2) === 255;
  return (
    mime === "image/webp" &&
    bytes.slice(0, 4) === "RIFF" &&
    bytes.slice(8, 12) === "WEBP"
  );
}

export function isAvatarImage(value: unknown): boolean {
  if (typeof value !== "string" || value.length > MAX_AVATAR_LENGTH)
    return false;
  const match =
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      value,
    );
  if (!match || match[2]!.length % 4 !== 0) return false;
  try {
    const bytes = atob(match[2]!);
    return btoa(bytes) === match[2] && imageHeaderMatches(match[1]!, bytes);
  } catch {
    return false;
  }
}

export function validateAvatar(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (isAvatarImage(value)) return true;
  // 文字沿用旧版 1000 字符上限；任何 URL、数据协议或文件路径均不作为文字放行。
  const text = value.trim();
  return (
    value.length <= 1000 &&
    !/^[a-z][a-z0-9+.-]*:/i.test(text) &&
    !/[\\/]/.test(text)
  );
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("头像文件读取失败，请重新选择图片。"));
    reader.onerror = reader.onabort = () =>
      reject(new Error("头像文件读取失败，请重新选择图片。"));
    reader.readAsDataURL(file);
  });
}

function decodeImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("无法识别头像图片，请选择完整的位图文件。"));
    image.src = source;
  });
}

/** 按真实文件头本地解码，确认裁剪后重编码；不请求网络或保存临时路径。 */
export async function prepareAvatar(
  file: File,
  selectCrop?: (image: HTMLImageElement) => Promise<AvatarCrop>,
): Promise<string> {
  if (!file.size || file.size > MAX_INPUT_BYTES)
    throw new Error("头像文件不能为空，且不能超过 5 MB。");
  const original = await readFile(file);
  let source: string;
  try {
    const payload = original.slice(original.indexOf(",") + 1);
    const bytes = atob(payload);
    const mime = IMAGE_TYPES.find((type) => imageHeaderMatches(type, bytes));
    if (!mime) throw new Error("unsupported image");
    // Some pickers and shared files omit or mislabel MIME. Trust the bitmap
    // signature, then require successful decoding and normalize the output.
    source = `data:${mime};base64,${payload}`;
  } catch {
    throw new Error(
      "无法识别头像文件内容，仅支持完整的 JPEG、PNG 或 WebP 图片。",
    );
  }
  const image = await decodeImage(source);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (
    !width ||
    !height ||
    width > 16384 ||
    height > 16384 ||
    width * height > 40_000_000
  )
    throw new Error("头像图片尺寸无效或过大，请先缩小图片。");
  const crop = selectCrop ? await selectCrop(image) : undefined;
  const area = avatarCropRect(width, height, crop);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法处理头像图片。");
  try {
    for (const size of [256, 128]) {
      canvas.width = canvas.height = size;
      context.drawImage(
        image,
        area.x,
        area.y,
        area.side,
        area.side,
        0,
        0,
        size,
        size,
      );
      for (const quality of [0.86, 0.65, 0.4]) {
        const result = canvas.toDataURL("image/webp", quality);
        if (result.length <= MAX_OUTPUT_LENGTH && isAvatarImage(result))
          return result;
        // 不支持 WebP 的浏览器会返回 PNG，继续缩小无需反复改变质量。
        if (result.startsWith("data:image/png;")) break;
      }
    }
  } catch {
    throw new Error("头像处理失败，请重新选择图片。");
  }
  throw new Error("头像压缩后仍然过大，请选择更小的图片。");
}
