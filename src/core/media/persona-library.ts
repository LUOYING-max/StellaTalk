import type { GeneratedImage, PersonaMedia } from "../../data/models";
import { blobDataUrl, IMAGE_MIME_TYPES, mediaHeaderMatches } from "./attachments";
import { prepareCover } from "./cover";
import { isMediaCharacterId } from "./characters";

// Each local library has its own allowance; images never consume sticker slots.
export const MAX_PERSONA_MEDIA_ITEMS = 200;
export const MAX_STORED_PERSONA_MEDIA_ITEMS = MAX_PERSONA_MEDIA_ITEMS * 2;
export const MAX_PERSONA_MEDIA_ITEM_LENGTH = 192 * 1024;
export const MAX_PERSONA_MEDIA_LIBRARY_LENGTH = MAX_STORED_PERSONA_MEDIA_ITEMS * MAX_PERSONA_MEDIA_ITEM_LENGTH;
const dataPattern =
  /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/;

export function isPersonaMediaLibrary(value: unknown): value is PersonaMedia[] {
  return validMediaLibrary(value);
}
export function isStoredPersonaMediaLibrary(value: unknown): value is PersonaMedia[] {
  return validMediaLibrary(value);
}
function validMediaLibrary(value: unknown): value is PersonaMedia[] {
  if (!Array.isArray(value) || value.length > MAX_STORED_PERSONA_MEDIA_ITEMS) return false;
  const ids = new Set<string>();
  const counts = { image: 0, sticker: 0 };
  let total = 0;
  return value.every((item) => {
    if (
      !item || typeof item !== "object" ||
      Object.keys(item).some((key) => !["id", "kind", "name", "url", "createdAt", "tags", "category", "characterId"].includes(key)) ||
      typeof item.id !== "string" || !item.id.trim() || item.id.length > 200 || ids.has(item.id) ||
      !["image", "sticker"].includes(item.kind) ||
      typeof item.name !== "string" || !item.name.trim() || item.name.length > 100 ||
      typeof item.url !== "string" || item.url.length > MAX_PERSONA_MEDIA_ITEM_LENGTH ||
      !Number.isSafeInteger(item.createdAt) || item.createdAt < 0 ||
      (item.characterId !== undefined && !isMediaCharacterId(item.characterId)) ||
      (item.category !== undefined && (typeof item.category !== "string" || !item.category.trim() || item.category.length > 50)) ||
      (item.tags !== undefined && (!Array.isArray(item.tags) || item.tags.length > 24 ||
        new Set(item.tags).size !== item.tags.length || item.tags.some((tag: unknown) =>
          typeof tag !== "string" || !tag.trim() || tag.length > 40)))
    ) return false;
    if (++counts[item.kind as PersonaMedia["kind"]] > MAX_PERSONA_MEDIA_ITEMS) return false;
    ids.add(item.id);
    total += item.url.length;
    if (total > MAX_PERSONA_MEDIA_LIBRARY_LENGTH) return false;
    const match = dataPattern.exec(item.url);
    if (!match) return false;
    try {
      const binary = atob(match[2]!);
      return btoa(binary) === match[2] && mediaHeaderMatches(
        match[1]!, Uint8Array.from(binary.slice(0, 24), (char) => char.charCodeAt(0)),
      );
    } catch { return false; }
  });
}

export async function preparePersonaMedia(
  file: File, kind: PersonaMedia["kind"],
): Promise<PersonaMedia> {
  let url: string;
  if (kind === "sticker" && file.type === "image/gif") {
    if (!file.size || file.size > Math.floor((MAX_PERSONA_MEDIA_ITEM_LENGTH - 32) * 3 / 4))
      throw new Error("GIF 表情请控制在 140 KB 左右，动图会保留原始动画。");
    url = await blobDataUrl(file);
    await new Promise<void>((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        if (image.naturalWidth > 0 && image.naturalHeight > 0 &&
          image.naturalWidth <= 16384 && image.naturalHeight <= 16384 &&
          image.naturalWidth * image.naturalHeight <= 40_000_000) resolve();
        else reject(new Error("表情尺寸无效或过大。"));
      };
      image.onerror = () => reject(new Error("无法读取这张 GIF 表情。"));
      image.src = url;
    });
  } else {
    url = await prepareCover(file, {
      maxLength: MAX_PERSONA_MEDIA_ITEM_LENGTH, inputTypes: IMAGE_MIME_TYPES,
    });
  }
  const item: PersonaMedia = {
    id: crypto.randomUUID(), kind, url,
    name: file.name.replace(/\.[^.]+$/, "").trim().slice(0, 100) || (kind === "sticker" ? "表情" : "图片"),
    createdAt: Date.now(),
  };
  if (!isPersonaMediaLibrary([item])) throw new Error("素材图片格式无效或超过大小限制。");
  return item;
}

export function personaMediaImage(item: PersonaMedia): GeneratedImage {
  if (!isPersonaMediaLibrary([item])) throw new Error("素材已失效，请重新上传。");
  const match = dataPattern.exec(item.url)!;
  return { mimeType: match[1]!, data: match[2]!, name: item.name, kind: item.kind };
}

function normalizedMediaSearchText(content: string): string {
  return content.toLocaleLowerCase()
    .replace(/(?:没有|并非)不(?:开心|高兴|快乐)/gu, "开心")
    .replace(/(?:开心|高兴|快乐)(?:不起来|不了)/gu, "难过 低落")
    .replace(/(?:不|没)(?:有|太|很|怎么|那么|觉得|算)?(?:开心|高兴|快乐)/gu, "难过 低落")
    .replace(/\b(?:unhappy|not\s+happy)\b/gu, "sad upset");
}

export function selectPersonaMedia(
  library: readonly PersonaMedia[], content: string, kind?: PersonaMedia["kind"],
): PersonaMedia | undefined {
  const candidates = library.filter((item) => !kind || item.kind === kind);
  const text = normalizedMediaSearchText(content);
  const score = (item: PersonaMedia) => {
    const name = normalizedMediaSearchText([item.name, item.category, ...(item.tags ?? [])].filter(Boolean).join(" "));
    const terms = new Set(name.match(/[a-z0-9]{2,}|[\p{Script=Han}]{2}/gu) ?? []);
    for (let index = 0; index + 1 < name.length; index++) {
      const term = name.slice(index, index + 2);
      if (/^[\p{Script=Han}]{2}$/u.test(term)) terms.add(term);
    }
    return [...terms].filter((term) => text.includes(term)).length;
  };
  return candidates.map((item, index) => ({ item, index, score: score(item) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index)[0]?.item;
}
