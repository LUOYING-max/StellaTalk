import { shallowRef } from "vue";
import {
  personalities,
  type PersonalityPreset,
} from "../../data/personalities";
import { isCustomTheme, type CustomTheme } from "../themes";
import { resolveBuiltinMediaRoot } from "../media/builtin-origin";

export type CatalogKind = "personalities" | "themes";
export const publishedPersonalities =
  shallowRef<PersonalityPreset[]>(personalities);
export const publishedThemes = shallowRef<CustomTheme[]>([]);
const root = resolveBuiltinMediaRoot(
  import.meta.env.VITE_MEDIA_PACK_BASE_URL,
  import.meta.env.VITE_API_BASE_URL,
);

export function isPersonalityPreset(
  value: unknown,
): value is PersonalityPreset {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  const text = (key: string, max: number) =>
    typeof item[key] === "string" &&
    !!(item[key] as string).trim() &&
    (item[key] as string).length <= max;
  return (
    text("id", 56) &&
    /^[a-z0-9][a-z0-9-]*$/.test(item.id as string) &&
    !["blank", "custom"].includes(item.id as string) &&
    text("name", 60) &&
    ["male", "female"].includes(item.audience as string) &&
    ["modern", "historical", "fantasy", "campus"].includes(
      item.category as string,
    ) &&
    text("genre", 40) &&
    text("avatar", 24) &&
    text("tagline", 160) &&
    text("description", 500) &&
    text("systemPrompt", 100_000) &&
    typeof item.temperature === "number" &&
    Number.isFinite(item.temperature) &&
    item.temperature >= 0 &&
    item.temperature <= 2
  );
}

export function validatePublishedCatalog(
  kind: CatalogKind,
  value: unknown,
): PersonalityPreset[] | CustomTheme[] {
  const data = value as { version?: number; items?: unknown[] } | null;
  if (
    data?.version !== 1 ||
    !Array.isArray(data.items) ||
    data.items.length > 100
  )
    throw new Error("公共内容目录格式无效。");
  const valid = kind === "themes" ? isCustomTheme : isPersonalityPreset;
  if (!data.items.every(valid)) throw new Error("公共内容条目格式无效。");
  const items = data.items as (PersonalityPreset | CustomTheme)[];
  if (new Set(items.map((item) => item.id)).size !== items.length)
    throw new Error("公共内容标识重复。");
  return items as PersonalityPreset[] | CustomTheme[];
}

export async function refreshPublishedCatalog(
  kind: CatalogKind,
  signal?: AbortSignal,
): Promise<void> {
  const response = await fetch(
    `${root}/media-packs/catalog/${kind}/manifest.json`,
    { signal, cache: "no-cache", credentials: "omit" },
  );
  if (!response.ok) throw new Error("公共内容暂时无法加载，请稍后重试。");
  if (Number(response.headers.get("content-length")) > 32 * 1024 * 1024)
    throw new Error("公共内容目录过大。");
  const text = await response.text();
  signal?.throwIfAborted();
  if (text.length > 32 * 1024 * 1024) throw new Error("公共内容目录过大。");
  const items = validatePublishedCatalog(kind, JSON.parse(text));
  if (kind === "personalities")
    publishedPersonalities.value = items as PersonalityPreset[];
  else publishedThemes.value = items as CustomTheme[];
}
