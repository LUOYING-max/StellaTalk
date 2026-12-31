const MAX_INPUT_BYTES = 10 * 1024 * 1024;
const MAX_COVER_LENGTH = 2 * 1024 * 1024;
// Leave room for the avatar, prompt and memory in a 2 MiB vault request.
export const MAX_PERSONA_COVER_LENGTH = 512 * 1024;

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

/** Gallery providers may return an incorrect MIME type or filename extension. */
export function inputImageType(bytes: string): string | undefined {
  for (const mime of ["image/jpeg", "image/png", "image/webp", "image/gif"])
    if (headerMatches(mime, bytes)) return mime;
  if (bytes.startsWith("BM")) return "image/bmp";
  const code = (index: number) => bytes.charCodeAt(index);
  if (
    code(0) === 0 &&
    code(1) === 0 &&
    [1, 2].includes(code(2)) &&
    code(3) === 0
  )
    return "image/x-icon";
  if (
    (bytes.startsWith("II") && code(2) === 42 && code(3) === 0) ||
    (bytes.startsWith("MM") && code(2) === 0 && code(3) === 42)
  )
    return "image/tiff";
  if (bytes.slice(4, 8) === "ftyp") {
    const brands = bytes.slice(8, 80);
    if (/avif|avis/.test(brands)) return "image/avif";
    if (/heic|heix|hevc|hevx/.test(brands)) return "image/heic";
    if (/mif1|msf1/.test(brands)) return "image/heif";
  }
  if (
    /^(?:\s|\xef\xbb\xbf)*</.test(bytes) &&
    /<svg(?:\s|\/?>)/i.test(bytes.slice(0, 4096))
  )
    return "image/svg+xml";
  return undefined;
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
      reject(
        new Error(
          "当前设备无法读取这张图片，请选择其他图片或先转换为 JPEG、PNG 或 WebP。",
        ),
      );
    image.src = source;
  });
}

/** 导入设备可解码的图片，保留比例并压缩为受控静态位图，不保存原文件或临时路径。 */
export async function prepareCover(
  file: File,
  options: { maxLength?: number; inputTypes?: readonly string[] } = {},
): Promise<string> {
  const maxLength = options.maxLength ?? MAX_COVER_LENGTH;
  if (
    !Number.isSafeInteger(maxLength) ||
    maxLength < 1 ||
    maxLength > MAX_COVER_LENGTH
  )
    throw new Error("封面大小限制无效。");
  if (!file.size || file.size > MAX_INPUT_BYTES)
    throw new Error("封面文件不能为空，且不能超过 10 MB。");
  const source = await readFile(file);
  let payload: string;
  let inputType: string | undefined;
  try {
    payload = source.slice(source.indexOf(",") + 1);
    inputType = inputImageType(atob(payload));
  } catch {
    throw new Error("封面读取失败，请重新选择图片。");
  }
  if (
    options.inputTypes &&
    (!inputType || !options.inputTypes.includes(inputType))
  )
    throw new Error("文件内容与允许的图片格式不符，请重新选择图片。");
  // The unrestricted cover importer can use additional device codecs. Other
  // consumers may require a recognized header through inputTypes above.
  const declaredType = file.type.trim().toLowerCase().split(";")[0] ?? "";
  const mime =
    inputType ??
    (/^image\/[a-z0-9.+-]+$/.test(declaredType)
      ? declaredType
      : "image/unknown");
  const image = await decodeImage(`data:${mime};base64,${payload}`);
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
