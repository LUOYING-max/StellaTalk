import { resolveBuiltinMediaRoot } from "../media/builtin-origin";
import { prepareCover } from "../media/cover";
import { isConversationPetId, setBuiltinPetNames } from "./catalog";
import { isPetAtlasSize, preparePetAtlas } from "./atlas";
import {
  MAX_CUSTOM_PET_IMAGE_LENGTH,
  type CustomConversationPet,
} from "./custom";

export interface SharedPet {
  id: string;
  name: string;
  imageUrl: string;
  width: number;
  height: number;
  updatedAt: string;
  layout?: "single" | "atlas";
}
const root = resolveBuiltinMediaRoot(
  import.meta.env.VITE_MEDIA_PACK_BASE_URL,
  import.meta.env.VITE_API_BASE_URL,
);
const catalogPath = "/media-packs/pets/manifest.json?includeAtlas=true";

function builtinNames(value: unknown): Record<string, string> {
  const builtins = (value as { builtins?: unknown } | undefined)?.builtins;
  if (builtins === undefined) return {};
  if (!Array.isArray(builtins) || builtins.length > 100)
    throw new Error("内置宠物目录格式无效。");
  const names: Record<string, string> = {};
  const ids = new Set<string>();
  for (const pet of builtins) {
    if (
      !pet ||
      typeof pet.id !== "string" ||
      ids.has(pet.id) ||
      typeof pet.name !== "string" ||
      !pet.name.trim() ||
      pet.name.length > 60 ||
      pet.layout !== "atlas"
    )
      throw new Error("内置宠物目录条目无效。");
    ids.add(pet.id);
    if (isConversationPetId(pet.id)) names[pet.id] = pet.name;
  }
  return names;
}

export function validateSharedPetCatalog(value: unknown): SharedPet[] {
  const data = value as { version?: number; items?: SharedPet[] } | undefined;
  if (
    data?.version !== 1 ||
    !Array.isArray(data.items) ||
    data.items.length > 500
  )
    throw new Error("宠物目录格式无效。");
  builtinNames(value);
  const ids = new Set<string>();
  for (const pet of data.items) {
    if (
      !pet ||
      typeof pet.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,120}$/.test(pet.id) ||
      ids.has(pet.id) ||
      typeof pet.name !== "string" ||
      !pet.name.trim() ||
      pet.name.length > 60 ||
      typeof pet.imageUrl !== "string" ||
      !new RegExp(
        `^/media-packs/pets/${pet.id}/image(?:[?]v=[a-fA-F0-9]{8,64})?$`,
      ).test(pet.imageUrl) ||
      !Number.isSafeInteger(pet.width) ||
      pet.width < 1 ||
      pet.width > 2048 ||
      !Number.isSafeInteger(pet.height) ||
      pet.height < 1 ||
      pet.height > 2048 ||
      (pet.layout !== undefined && !["single", "atlas"].includes(pet.layout)) ||
      (pet.layout === "atlas" && !isPetAtlasSize(pet.width, pet.height)) ||
      typeof pet.updatedAt !== "string" ||
      !Number.isFinite(Date.parse(pet.updatedAt))
    )
      throw new Error("宠物目录条目无效。");
    ids.add(pet.id);
  }
  return data.items;
}
export function sharedPetImageUrl(pet: SharedPet): string {
  return `${root}${pet.imageUrl}`;
}
export async function loadSharedPetCatalog(
  signal?: AbortSignal,
): Promise<SharedPet[]> {
  const response = await fetch(`${root}${catalogPath}`, {
    signal,
    cache: "no-cache",
    credentials: "omit",
  });
  if (!response.ok)
    throw new Error("公共宠物目录暂时不可用，仍可选择内置或自定义宠物。");
  const text = await response.text();
  if (text.length > 512 * 1024) throw new Error("宠物目录过大。");
  const document: unknown = JSON.parse(text);
  const items = validateSharedPetCatalog(document);
  setBuiltinPetNames(builtinNames(document));
  return items;
}
export async function snapshotSharedPet(
  pet: SharedPet,
  signal?: AbortSignal,
): Promise<CustomConversationPet> {
  // Revalidate a single item before requesting its server-controlled image path.
  validateSharedPetCatalog({ version: 1, items: [pet] });
  signal?.throwIfAborted();
  const response = await fetch(sharedPetImageUrl(pet), {
    signal,
    credentials: "omit",
  });
  if (!response.ok) throw new Error("宠物图片暂时无法下载，请重试。");
  if (Number(response.headers.get("content-length")) > 2 * 1024 * 1024)
    throw new Error("宠物图片过大。");
  const blob = await response.blob();
  signal?.throwIfAborted();
  if (!blob.size || blob.size > 2 * 1024 * 1024)
    throw new Error("宠物图片大小无效或过大。");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  signal?.throwIfAborted();
  const ascii = (start: number, length: number) =>
    String.fromCharCode(...bytes.slice(start, start + length));
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every(
    (value, index) => bytes[index] === value,
  );
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const webp = ascii(0, 4) === "RIFF" && ascii(8, 4) === "WEBP";
  if (!png && !jpeg && !webp)
    throw new Error("公共宠物仅支持静态 PNG、JPEG 或 WebP 图片。");
  const view = new DataView(bytes.buffer);
  for (
    let offset = png ? 8 : 12;
    (png || webp) && offset + 8 <= bytes.length;
  ) {
    const size = view.getUint32(offset + (png ? 0 : 4), webp);
    const type = ascii(offset + (png ? 4 : 0), 4);
    if (type === "acTL" || type === "ANIM" || type === "ANMF")
      throw new Error("公共宠物仅支持静态图片。");
    offset += 8 + size + (png ? 4 : size % 2);
  }
  // Decode locally before normalization so a stale/malformed manifest cannot
  // silently turn an oversized bitmap into a valid shared pet snapshot.
  await new Promise<void>((resolve, reject) => {
    const source = URL.createObjectURL(blob);
    const bitmap = new Image();
    const finish = (cause?: Error) => {
      bitmap.onload = bitmap.onerror = null;
      signal?.removeEventListener("abort", abort);
      URL.revokeObjectURL(source);
      if (cause) {
        bitmap.src = "";
        reject(cause);
      } else resolve();
    };
    const abort = () => finish(new Error("宠物选择已取消。"));
    bitmap.onload = () => {
      if (
        bitmap.naturalWidth < 1 ||
        bitmap.naturalHeight < 1 ||
        bitmap.naturalWidth > 2048 ||
        bitmap.naturalHeight > 2048 ||
        bitmap.naturalWidth !== pet.width ||
        bitmap.naturalHeight !== pet.height
      )
        finish(new Error("宠物图片尺寸与目录不一致，请刷新后重试。"));
      else finish();
    };
    bitmap.onerror = () => finish(new Error("无法识别宠物图片，请重试。"));
    signal?.addEventListener("abort", abort, { once: true });
    bitmap.src = source;
  });
  const file = new File([bytes], "pet", { type: blob.type });
  const image =
    pet.layout === "atlas"
      ? await preparePetAtlas(file, MAX_CUSTOM_PET_IMAGE_LENGTH)
      : await prepareCover(file, {
          maxLength: MAX_CUSTOM_PET_IMAGE_LENGTH,
          inputTypes: ["image/png", "image/jpeg", "image/webp"],
        });
  signal?.throwIfAborted();
  return {
    name: pet.name,
    image,
    source: "shared",
    catalogId: pet.id,
    layout: pet.layout || "single",
  };
}
