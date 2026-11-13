const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_COVER_LENGTH = 2 * 1024 * 1024;
// Leave room for the avatar, prompt and memory in a 2 MiB vault request.
export const MAX_PERSONA_COVER_LENGTH = 512 * 1024;
const INPUT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

function headerMatches(mime: string, bytes: string) {
  if (mime === "image/png")
    return [137, 80, 78, 71, 13, 10, 26, 10].every(
      (value, index) => bytes.charCodeAt(index) === value,
    );
  if (mime === "image/jpeg")
    return [255, 216, 255].every(
      (value, index) => bytes.charCodeAt(index) === value,
    );
  if (mime === "image/gif") return /^GIF8[79]a/.test(bytes);
  return (
    mime === "image/webp" &&
    bytes.slice(0, 4) === "RIFF" &&
    bytes.slice(8, 12) === "WEBP"
  );
}

/** 封面只保存受控的内嵌静态位图，拒绝网络地址、磁盘路径和 SVG。 */
export function isCoverImage(value: unknown): boolean {
  if (typeof value !== "string" || value.length > MAX_COVER_LENGTH)
    return false;
  const match =
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(
      value,
    );
  if (!match || match[2]!.length % 4 !== 0) return false;
  try {
    const bytes = atob(match[2]!);
    return btoa(bytes) === match[2] && headerMatches(match[1]!, bytes);
  } catch {
    return false;
  }
}

export function validateCover(value: unknown): value is string {
  return value === "" || isCoverImage(value);
}

export function validatePersonaCover(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_PERSONA_COVER_LENGTH &&
    validateCover(value)
  );
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("封面读取失败，请重新选择图片。"));
    reader.onerror = reader.onabort = () =>
      reject(new Error("封面读取失败，请重新选择图片。"));
    reader.readAsDataURL(file);
  });
}

function decodeImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("无法识别封面图片，请选择完整的位图文件。"));
    image.src = source;
  });
}

/** 保留完整画面比例并压缩，GIF 在载入后提取首帧，不保存动画或临时路径。 */
export async function prepareCover(
  file: File,
  options: { maxLength?: number } = {},
): Promise<string> {
  const maxLength = options.maxLength ?? MAX_COVER_LENGTH;
  if (
    !Number.isSafeInteger(maxLength) ||
    maxLength < 1 ||
    maxLength > MAX_COVER_LENGTH
  )
    throw new Error("封面大小限制无效。");
  if (!INPUT_TYPES.includes(file.type))
    throw new Error("封面仅支持 JPEG、PNG、WebP 或 GIF 图片。");
  if (!file.size || file.size > MAX_INPUT_BYTES)
    throw new Error("封面文件不能为空，且不能超过 10 MB。");
  const source = await readFile(file);
  try {
    if (!headerMatches(file.type, atob(source.slice(source.indexOf(",") + 1))))
      throw new Error("invalid image");
  } catch {
    throw new Error("封面文件内容与图片格式不符，请重新选择图片。");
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
    throw new Error("封面图片尺寸无效或过大，请先缩小图片。");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!context) throw new Error("当前浏览器无法处理封面图片。");
  try {
    for (const limit of [1600, 1200, 800, 600, 400]) {
      const scale = Math.min(1, limit / width, limit / height);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.88, 0.72, 0.52]) {
        const result = canvas.toDataURL("image/webp", quality);
        if (result.length <= maxLength && isCoverImage(result)) return result;
        // 不支持 WebP 的浏览器会返回 PNG，继续缩小即可。
        if (result.startsWith("data:image/png;")) break;
      }
    }
  } catch {
    throw new Error("封面处理失败，请重新选择图片。");
  }
  throw new Error("封面压缩后仍然过大，请选择更小的图片。");
}
