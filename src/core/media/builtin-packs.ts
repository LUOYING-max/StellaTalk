import type { Conversation, Persona, PersonaMedia } from "../../data/models";
import { CONVERSATION_PETS } from "../pet/catalog";
import { personaMediaPackId } from "./pack-selection";
import { mediaMatchesCharacter } from "./characters";
import { cachedBuiltinMedia, invalidateBuiltinImages } from "./local-cache";
export {
  CONVERSATION_PET_MEDIA_PACK_ID,
  personaMediaPackChoice,
  personaMediaPackId,
  samePersonaMediaPacks,
} from "./pack-selection";
import { resolveBuiltinMediaRoot } from "./builtin-origin";
import {
  blobDataUrl,
  IMAGE_MIME_TYPES,
  mediaHeaderMatches,
} from "./attachments";
import {
  isPersonaMediaLibrary,
  MAX_PERSONA_MEDIA_ITEM_LENGTH,
  preparePersonaMedia,
  selectPersonaMedia,
} from "./persona-library";

export const BUILTIN_MEDIA_CHARACTERS = CONVERSATION_PETS;
export interface BuiltinMediaItem {
  id: string;
  kind: PersonaMedia["kind"];
  name: string;
  url: string;
  category: string;
  tags: string[];
  createdAt?: number;
}
export interface BuiltinMediaPack {
  id: string;
  name: string;
  description?: string;
  items: BuiltinMediaItem[];
}
export interface BuiltinGroupMediaItem extends Omit<BuiltinMediaItem, "kind"> {
  kind: "image";
  participantIds: string[];
}
export interface BuiltinMediaManifest {
  version: 1;
  packs: BuiltinMediaPack[];
  groups?: BuiltinGroupMediaItem[];
}
export interface AvailablePersonaMedia extends Omit<PersonaMedia, "url"> {
  url: string;
  builtinPackId?: string;
  participantIds?: string[];
}

// Both website and native clients use the API's public catalog when configured.
// A dedicated media origin can still be set; an explicit empty value is same-origin.
const root = resolveBuiltinMediaRoot(
  import.meta.env.VITE_MEDIA_PACK_BASE_URL,
  import.meta.env.VITE_API_BASE_URL,
);

export function isBuiltinMediaPackId(value: unknown): value is string {
  return BUILTIN_MEDIA_CHARACTERS.some((pet) => pet.id === value);
}
const shortText = (value: unknown, max: number): value is string =>
  typeof value === "string" && !!value.trim() && value.length <= max;

function validBuiltinPath(
  path: unknown,
  packId: string,
  kind?: PersonaMedia["kind"],
): path is string {
  const prefix = "/media-packs/" + packId + "/";
  return (
    typeof path === "string" &&
    path.startsWith(prefix) &&
    (!kind ||
      path.startsWith(
        `${prefix}${kind === "image" ? "images" : "stickers"}/`,
      )) &&
    /^(?:images|stickers)\/[a-zA-Z0-9_-]+[.](?:webp|png|jpg|jpeg)(?:[?]v=[a-f0-9]{12})?$/.test(
      path.slice(prefix.length),
    )
  );
}

function validGroupParticipants(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= BUILTIN_MEDIA_CHARACTERS.length &&
    new Set(value).size === value.length &&
    value.every(isBuiltinMediaPackId)
  );
}

function validGroupPath(path: unknown, id: string): path is string {
  if (path === `/media-packs/groups/images/${id}.webp`) return true;
  if (typeof path !== "string") return false;
  const match =
    /^\/media-packs\/groups\/images\/override-([a-f0-9]{64})\.(?:png|jpg|webp)\?v=([a-f0-9]{12})$/.exec(
      path,
    );
  return !!match && match[1]!.startsWith(match[2]!);
}

/** Public catalogs may only point at files inside that character's pack. */
export function validateBuiltinMediaManifest(
  value: unknown,
): BuiltinMediaManifest {
  if (!value || typeof value !== "object")
    throw new Error("内置素材目录格式无效。");
  const data = value as BuiltinMediaManifest;
  if (
    data.version !== 1 ||
    !Array.isArray(data.packs) ||
    data.packs.length > BUILTIN_MEDIA_CHARACTERS.length ||
    (data.groups !== undefined &&
      (!Array.isArray(data.groups) || data.groups.length > 400))
  )
    throw new Error("内置素材目录版本无效。");
  const packIds = new Set<string>();
  for (const pack of data.packs) {
    if (
      !pack ||
      !isBuiltinMediaPackId(pack.id) ||
      packIds.has(pack.id) ||
      !shortText(pack.name, 100) ||
      !Array.isArray(pack.items) ||
      pack.items.length > 400
    )
      throw new Error("内置角色素材目录无效。");
    packIds.add(pack.id);
    const itemIds = new Set<string>();
    for (const item of pack.items) {
      if (
        !item ||
        !shortText(item.id, 100) ||
        !/^[a-zA-Z0-9_-]+$/.test(item.id) ||
        itemIds.has(item.id) ||
        !["image", "sticker"].includes(item.kind) ||
        !shortText(item.name, 100) ||
        !shortText(item.category, 40) ||
        !Array.isArray(item.tags) ||
        item.tags.length > 24 ||
        new Set(item.tags).size !== item.tags.length ||
        item.tags.some((tag) => !shortText(tag, 40)) ||
        !validBuiltinPath(item.url, pack.id, item.kind) ||
        (item.createdAt !== undefined &&
          (!Number.isSafeInteger(item.createdAt) || item.createdAt < 0))
      )
        throw new Error("内置素材条目无效。");
      itemIds.add(item.id);
    }
  }
  const groupIds = new Set<string>();
  for (const item of data.groups ?? []) {
    if (
      !item ||
      !shortText(item.id, 100) ||
      !/^[a-zA-Z0-9_-]+$/.test(item.id) ||
      groupIds.has(item.id) ||
      item.kind !== "image" ||
      !shortText(item.name, 100) ||
      !shortText(item.category, 40) ||
      !Array.isArray(item.tags) ||
      item.tags.length > 24 ||
      new Set(item.tags).size !== item.tags.length ||
      item.tags.some((tag) => !shortText(tag, 40)) ||
      !validGroupParticipants(item.participantIds) ||
      !validGroupPath(item.url, item.id) ||
      (item.createdAt !== undefined &&
        (!Number.isSafeInteger(item.createdAt) || item.createdAt < 0))
    )
      throw new Error("内置集体素材条目无效。");
    groupIds.add(item.id);
  }
  return data;
}

export function builtinMediaUrl(path: string): string {
  return `${root}${path}`;
}

export async function loadBuiltinMediaManifest(
  signal?: AbortSignal,
  options: { force?: boolean } = {},
): Promise<BuiltinMediaManifest> {
  const value = await cachedBuiltinMedia(
    `catalog:${root}`,
    "catalog",
    validateBuiltinMediaManifest,
    async (sharedSignal) => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      sharedSignal.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(abort, 12_000);
      try {
        const response = await fetch(
          builtinMediaUrl("/media-packs/manifest.json"),
          {
            signal: controller.signal,
            credentials: "omit",
            redirect: "error",
            cache: "no-cache",
            headers: { Accept: "application/json" },
          },
        );
        if (!response.ok) throw new Error("内置素材暂时无法读取，请稍后重试。");
        const raw = await response.text();
        if (raw.length > 2 * 1024 * 1024) throw new Error("内置素材目录过大。");
        return validateBuiltinMediaManifest(JSON.parse(raw));
      } finally {
        clearTimeout(timer);
        sharedSignal.removeEventListener("abort", abort);
      }
    },
    { signal, force: options.force },
  );
  if (options.force) await invalidateBuiltinImages(`image:${root}:`);
  return value;
}

/** Metadata only: selecting a pack never downloads its entire image collection. */
export async function availablePersonaMedia(
  persona: Persona,
  signal?: AbortSignal,
  conversation?: Pick<Conversation, "kind" | "personaId" | "chatPetId">,
): Promise<AvailablePersonaMedia[]> {
  const stored = persona.mediaLibrary ?? [];
  if (!isPersonaMediaLibrary(stored)) throw new Error("伙伴素材格式无效。");
  const selected = {
    image: personaMediaPackId(persona, "image", conversation),
    sticker: personaMediaPackId(persona, "sticker", conversation),
  };
  const local = stored.filter(
    (item) =>
      mediaMatchesCharacter(item, selected[item.kind]),
  );
  if (!Object.values(selected).some(isBuiltinMediaPackId)) return local;
  let manifest: BuiltinMediaManifest;
  try {
    manifest = await loadBuiltinMediaManifest(signal);
  } catch {
    signal?.throwIfAborted();
    return local;
  }
  return [
    ...local,
    ...manifest.packs.flatMap((pack) =>
      pack.items
        .filter(
          (item) =>
            selected[item.kind] === pack.id,
        )
        .map((item) => ({
          ...item,
          id: "builtin:" + pack.id + ":" + item.id,
          url: builtinMediaUrl(item.url),
          createdAt: item.createdAt ?? 0,
          builtinPackId: pack.id,
        })),
    ),
    ...(manifest.groups ?? [])
      .filter(
        (item) =>
          item.participantIds.includes(selected.image ?? ""),
      )
      .map((item) => ({
        ...item,
        participantIds: [...item.participantIds],
        id: `builtin:${selected.image}:groups:${item.id}`,
        url: builtinMediaUrl(item.url),
        createdAt: item.createdAt ?? 0,
        builtinPackId: `${selected.image}:groups`,
      })),
  ];
}

/** Shared scenes require a real collective request, never just a personal topic. */
export function eligiblePersonaMedia(
  library: readonly AvailablePersonaMedia[],
  content: string,
): AvailablePersonaMedia[] {
  const collective =
    /大家|伙伴们|朋友们|同伴们|群友|聚会|聚餐|团建|合照|合影|集体|一群|一起(?:开黑|聚餐|聚会|合照|合影|庆祝|露营|出游|打游戏|玩游戏)|\b(?:everyone|gathering|party|hangout)\b|\b(?:group|team)\s+(?:photo|outing|gaming)|\ball of us\b/iu.test(
      content,
    );
  return library.filter(
    (item) => !item.builtinPackId?.endsWith(":groups") || collective,
  );
}

/** Equal relevance preserves local-first order; recent images rotate when possible. */
export function selectAvailablePersonaMedia(
  library: readonly AvailablePersonaMedia[],
  content: string,
  kind?: PersonaMedia["kind"],
  recentIds: readonly string[] = [],
): AvailablePersonaMedia | undefined {
  const eligible = eligiblePersonaMedia(library, content);
  const fresh = eligible.filter((item) => !recentIds.includes(item.id));
  const selected =
    selectPersonaMedia(fresh, content, kind) ??
    selectPersonaMedia(eligible, content, kind);
  return selected ? library.find((item) => item.id === selected.id) : undefined;
}

/** Fetch only selected media, then validate bytes before passing to chat or posts. */
export async function materializePersonaMedia(
  item: AvailablePersonaMedia,
  signal?: AbortSignal,
): Promise<PersonaMedia> {
  signal?.throwIfAborted();
  if (!item.builtinPackId) {
    if (!isPersonaMediaLibrary([item]))
      throw new Error("素材已失效，请重新导入。");
    return item;
  }
  return loadBuiltinPersonaMediaImage(item, signal);
}

/** Preview and AI tools share the same validated, account-local image bytes. */
export async function loadBuiltinPersonaMediaImage(
  item: AvailablePersonaMedia,
  signal?: AbortSignal,
): Promise<PersonaMedia> {
  signal?.throwIfAborted();
  if (!item.builtinPackId) throw new Error("内置角色无效。");
  const group = item.builtinPackId.endsWith(":groups");
  const packId = group ? item.builtinPackId.slice(0, -7) : item.builtinPackId;
  if (!isBuiltinMediaPackId(packId)) throw new Error("内置角色无效。");
  const groupPrefix = `builtin:${item.builtinPackId}:`;
  const groupId = item.id.slice(groupPrefix.length);
  const validPath = group
    ? item.kind === "image" &&
      validGroupParticipants(item.participantIds) &&
      item.participantIds.includes(packId) &&
      item.id.startsWith(groupPrefix) &&
      /^[a-zA-Z0-9_-]+$/.test(groupId) &&
      item.url.startsWith(`${root}/media-packs/groups/images/`) &&
      validGroupPath(item.url.slice(root.length), groupId)
    : item.url.startsWith(`${root}/media-packs/${packId}/`) &&
      validBuiltinPath(item.url.slice(root.length), packId, item.kind);
  if (!validPath) throw new Error("内置素材地址无效。");
  const validateImage = (value: unknown): string => {
    if (
      typeof value !== "string" ||
      !isPersonaMediaLibrary([
        {
          id: item.id,
          kind: item.kind,
          name: item.name,
          createdAt: item.createdAt ?? 0,
          url: value,
        },
      ])
    )
      throw new Error("内置素材不是有效图片。");
    return value;
  };
  const url = await cachedBuiltinMedia(
    `image:${root}:${item.url}`,
    "image",
    validateImage,
    async (downloadSignal) => {
      const response = await fetch(item.url, {
        signal: downloadSignal,
        credentials: "omit",
        redirect: "error",
        cache: "no-cache",
      });
      if (!response.ok)
        throw new Error("这张内置素材暂时无法下载，请稍后重试。");
      if (Number(response.headers.get("content-length")) > 2 * 1024 * 1024)
        throw new Error("内置素材文件过大。");
      const blob = await response.blob();
      downloadSignal.throwIfAborted();
      const mimeType = blob.type.split(";")[0]!;
      if (
        !blob.size ||
        blob.size > 2 * 1024 * 1024 ||
        !IMAGE_MIME_TYPES.includes(
          mimeType as (typeof IMAGE_MIME_TYPES)[number],
        ) ||
        !mediaHeaderMatches(
          mimeType,
          new Uint8Array(await blob.slice(0, 24).arrayBuffer()),
        )
      )
        throw new Error("内置素材不是有效图片。");
      let url = await blobDataUrl(blob);
      if (url.length > MAX_PERSONA_MEDIA_ITEM_LENGTH)
        url = (
          await preparePersonaMedia(
            new File([blob], item.name, { type: mimeType }),
            item.kind,
          )
        ).url;
      downloadSignal.throwIfAborted();
      return url;
    },
    { signal },
  );
  const result: PersonaMedia = {
    id: item.id,
    kind: item.kind,
    name: item.name,
    createdAt: item.createdAt ?? 0,
    url,
    ...(item.tags ? { tags: [...item.tags] } : {}),
    ...(item.category ? { category: item.category } : {}),
  };
  if (!isPersonaMediaLibrary([result])) throw new Error("内置素材格式无效。");
  return result;
}
