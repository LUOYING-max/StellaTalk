import { db, activeAccountId, type StellaDatabase } from "../../data/db";
import { uid, type MediaRecord } from "../../data/models";
import { repository } from "../../data/repositories";
import { authState } from "../auth/session";
import { mediaHeaderMatches } from "./attachments";
import { resolveBuiltinMediaRoot } from "./builtin-origin";

export interface StickerPackItem {
  id: string;
  name: string;
  url: string;
  mimeType: string;
  byteSize: number;
  width: number;
  height: number;
  sha256: string;
  tags: string[];
}
export interface StickerPack {
  id: string;
  name: string;
  description: string;
  revision: number;
  updatedAt: string;
  coverUrl: string;
  itemCount: number;
  byteSize: number;
  items: StickerPackItem[];
}
export interface DownloadedSticker {
  id: string;
  name: string;
  record: MediaRecord;
}
export interface InstalledStickerPack {
  id: string;
  name: string;
  revision: number;
  installedAt: number;
  itemCount: number;
  mediaId: string;
  totalItems?: number;
}
const root = resolveBuiltinMediaRoot(
  import.meta.env.VITE_MEDIA_PACK_BASE_URL,
  import.meta.env.VITE_API_BASE_URL,
);
const prefix = "/media-packs/sticker-packs/";
const safeId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,99}$/.test(value);
const text = (value: unknown, max: number, empty = false): value is string =>
  typeof value === "string" && (empty || !!value.trim()) && value.length <= max;
const integer = (value: unknown, max: number): value is number =>
  Number.isSafeInteger(value) &&
  (value as number) > 0 &&
  (value as number) <= max;
const types: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

export function validateStickerPackCatalog(value: unknown): StickerPack[] {
  const document = value as { version?: unknown; packs?: StickerPack[] } | null;
  if (
    document?.version !== 1 ||
    !Array.isArray(document.packs) ||
    document.packs.length > 100
  )
    throw new Error("表情包目录格式无效。");
  const packIds = new Set<string>();
  for (const pack of document.packs) {
    if (
      !pack ||
      !safeId(pack.id) ||
      packIds.has(pack.id) ||
      !text(pack.name, 100) ||
      !text(pack.description, 1000, true) ||
      !integer(pack.revision, Number.MAX_SAFE_INTEGER) ||
      !text(pack.updatedAt, 50) ||
      !Number.isFinite(Date.parse(pack.updatedAt)) ||
      !Array.isArray(pack.items) ||
      !integer(pack.itemCount, 200) ||
      pack.itemCount !== pack.items.length ||
      !integer(pack.byteSize, 30 * 1024 * 1024)
    )
      throw new Error("表情包信息无效。");
    packIds.add(pack.id);
    const ids = new Set<string>();
    for (const item of pack.items) {
      if (
        !item ||
        !safeId(item.id) ||
        ids.has(item.id) ||
        !text(item.name, 100) ||
        !Object.hasOwn(types, item.mimeType) ||
        !/^[a-f0-9]{64}$/.test(item.sha256) ||
        item.url !==
          `${prefix}${pack.id}/items/${item.sha256}.${types[item.mimeType]}` ||
        !integer(item.byteSize, 512 * 1024) ||
        !integer(item.width, 2048) ||
        !integer(item.height, 2048) ||
        !Array.isArray(item.tags) ||
        item.tags.length > 20 ||
        !item.tags.every((tag) => text(tag, 40))
      )
        throw new Error("表情包图片信息无效。");
      ids.add(item.id);
    }
    if (
      pack.byteSize !==
        pack.items.reduce((sum, item) => sum + item.byteSize, 0) ||
      !pack.items.some((item) => item.url === pack.coverUrl)
    )
      throw new Error("表情包大小或封面无效。");
  }
  return document.packs;
}
export function stickerPackUrl(path: string): string {
  return root + path;
}

async function boundedBytes(
  response: Response,
  max: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(response.headers.get("content-length")) > max)
    throw new Error("表情包文件超过大小限制。");
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > max) throw new Error("表情包文件超过大小限制。");
    return new Uint8Array(buffer);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.length;
      if (size > max) throw new Error("表情包文件超过大小限制。");
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
export async function loadStickerPackCatalog(
  signal?: AbortSignal,
): Promise<StickerPack[]> {
  const response = await fetch(`${root}${prefix}manifest.json`, {
    signal,
    cache: "no-cache",
    credentials: "omit",
  });
  if (!response.ok)
    throw new Error("暂时无法读取表情包库，已下载的表情仍可使用。");
  const bytes = await boundedBytes(response, 8 * 1024 * 1024);
  signal?.throwIfAborted();
  return validateStickerPackCatalog(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
  );
}
async function verifyDimensions(
  blob: Blob,
  item: StickerPackItem,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(blob);
    const finish = (cause?: Error) => {
      clearTimeout(timer);
      image.onload = image.onerror = null;
      signal?.removeEventListener("abort", abort);
      URL.revokeObjectURL(url);
      image.src = "";
      if (cause) reject(cause);
      else resolve();
    };
    const abort = () => finish(new Error("已取消下载。"));
    const timer = setTimeout(
      () => finish(new Error("表情图片读取超时。")),
      15000,
    );
    image.onload = () =>
      finish(
        image.naturalWidth === item.width && image.naturalHeight === item.height
          ? undefined
          : new Error("表情图片尺寸与目录不一致。"),
      );
    image.onerror = () => finish(new Error("无法识别表情图片。"));
    signal?.addEventListener("abort", abort, { once: true });
    image.src = url;
  });
}

export async function installedStickerPacks(
  database: StellaDatabase = db.media.db as StellaDatabase,
): Promise<InstalledStickerPack[]> {
  const packs = new Map<string, InstalledStickerPack>();
  for (const sticker of await database.stickers.toArray()) {
    if (!sticker.packId) continue;
    const pack = packs.get(sticker.packId);
    if (pack) pack.itemCount++;
    else
      packs.set(sticker.packId, {
        id: sticker.packId,
        name: sticker.packName!,
        revision: sticker.packRevision!,
        installedAt: sticker.packInstalledAt!,
        itemCount: 1,
        mediaId: sticker.mediaId,
        totalItems: sticker.packItemCount,
      });
  }
  return [...packs.values()].sort(
    (a, b) => b.installedAt - a.installedAt || a.id.localeCompare(b.id),
  );
}

export async function downloadStickerPack(
  pack: StickerPack,
  options: {
    signal?: AbortSignal;
    current?: () => boolean;
    onProgress?: (completed: number, total: number) => void;
  } = {},
): Promise<void> {
  validateStickerPackCatalog({ version: 1, packs: [pack] });
  const database = db.media.db as StellaDatabase;
  const account = activeAccountId(),
    token = authState.accessToken;
  const current = () =>
    !options.signal?.aborted &&
    options.current?.() !== false &&
    database === db.media.db &&
    account === activeAccountId() &&
    token === authState.accessToken;
  const check = () => {
    options.signal?.throwIfAborted();
    if (!current()) throw new Error("账号或会话已切换，已取消下载。");
  };
  check();
  check();
  const items: DownloadedSticker[] = [];
  for (const item of pack.items) {
    check();
    const response = await fetch(stickerPackUrl(item.url), {
      signal: options.signal,
      credentials: "omit",
    });
    if (!response.ok)
      throw new Error("表情下载失败，请重试；原有表情包仍保留。");
    const bytes = await boundedBytes(response, item.byteSize);
    check();
    if (
      bytes.length !== item.byteSize ||
      !mediaHeaderMatches(item.mimeType, bytes)
    )
      throw new Error("表情文件大小或格式与目录不一致。");
    const hash = [
      ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    ]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    check();
    if (hash !== item.sha256)
      throw new Error("表情文件校验失败，请刷新表情包库后重试。");
    const blob = new Blob([bytes], { type: item.mimeType });
    await verifyDimensions(blob, item, options.signal);
    check();
    items.push({
      id: item.id,
      name: item.name,
      record: {
        id: uid(),
        blob,
        mimeType: item.mimeType,
        size: blob.size,
        name: item.name,
        width: item.width,
        height: item.height,
        sha256: hash,
        createdAt: Date.now(),
      },
    });
    options.onProgress?.(items.length, pack.items.length);
  }
  check();
  await repository.installStickerPack(pack, items, { database, current });
  check();
}
