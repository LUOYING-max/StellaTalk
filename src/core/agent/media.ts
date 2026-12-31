import type { GeneratedImage } from "../../data/models";
import { mediaHeaderMatches, mediaSizeLimit } from "../media/attachments";
import { fetchMcpImage, type McpCallResult } from "./mcp";
import { AppError } from "../error";

export const MAX_TOOL_IMAGES = 4;
export const MAX_TOOL_IMAGE_BYTES = 8 * 1024 * 1024;
type Kind = "image" | "sticker";
interface Candidate {
  url?: string;
  fallbackUrl?: string;
  image?: GeneratedImage;
  kind: Kind;
}
let activeDownloads = 0;
const downloadQueue: (() => void)[] = [];

/** Share the server's two download slots across simultaneous AI replies. */
function mediaSlot(
  signal: AbortSignal,
  check: () => void,
): Promise<() => void> {
  check();
  return new Promise((resolve, reject) => {
    const start = () => {
      signal.removeEventListener("abort", cancel);
      try {
        check();
      } catch (cause) {
        reject(cause);
        return;
      }
      activeDownloads++;
      let released = false;
      resolve(() => {
        if (released) return;
        released = true;
        activeDownloads--;
        while (activeDownloads < 2 && downloadQueue.length)
          downloadQueue.shift()!();
      });
    };
    const cancel = () => {
      const index = downloadQueue.indexOf(start);
      if (index !== -1) downloadQueue.splice(index, 1);
      signal.removeEventListener("abort", cancel);
      reject(signal.reason ?? new AppError("CANCELLED"));
    };
    if (activeDownloads < 2) start();
    else {
      downloadQueue.push(start);
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
    }
  });
}
const mimeTypes = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
]);
const binaryKeys = new Set(["data", "blob", "base64", "b64_json"]);
const imageKeys = new Set([
  "imageUrl",
  "image_url",
  "stickerUrl",
  "sticker_url",
]);
const containers = new Set([
  "images",
  "stickers",
  "resources",
  "resource",
  "image",
  "data",
  "results",
]);
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));

export function checkedGeneratedImage(
  value: GeneratedImage,
): GeneratedImage | undefined {
  if (
    !value ||
    typeof value.mimeType !== "string" ||
    typeof value.data !== "string"
  )
    return;
  const mimeType = value.mimeType.toLowerCase();
  const limit = mediaSizeLimit(mimeType);
  const data = value.data;
  if (
    !mimeTypes.has(mimeType) ||
    !data.length ||
    data.length > Math.ceil(limit / 3) * 4 ||
    data.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
  )
    return;
  try {
    const header = Uint8Array.from(atob(data.slice(0, 32)), (char) =>
      char.charCodeAt(0),
    );
    if (!mediaHeaderMatches(mimeType, header)) return;
  } catch {
    return;
  }
  return {
    mimeType,
    data,
    ...(typeof value.name === "string"
      ? { name: value.name.slice(0, 160) }
      : {}),
    ...(value.kind === "sticker" ? { kind: "sticker" as const } : {}),
  };
}

function safeImageUrl(raw: unknown): string | undefined {
  if (
    typeof raw !== "string" ||
    raw.length > 2048 ||
    raw !== raw.trim() ||
    [...raw].some(
      (char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127,
    )
  )
    return;
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      (url.port && url.port !== "443") ||
      host === "localhost" ||
      /\.(?:localhost|local|internal)$/.test(host) ||
      host.startsWith("[") ||
      /^\d+(?:\.\d+){3}$/.test(host)
    )
      return;
    return url.href;
  } catch {
    return;
  }
}

/** No binary payload is ever fed back into model history or execution cards. */
function textOnly(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[内容已省略]";
  if (typeof value === "string") {
    if (
      value.trimStart().startsWith("{") ||
      value.trimStart().startsWith("[")
    ) {
      try {
        return JSON.stringify(textOnly(JSON.parse(value), depth + 1));
      } catch {
        /* Plain text. */
      }
    }
    return value
      .replace(
        /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi,
        "[图片数据已省略]",
      )
      .replace(/[A-Za-z0-9+/]{512,}={0,2}/g, "[二进制数据已省略]")
      .slice(0, 24_000);
  }
  if (Array.isArray(value))
    return value.slice(0, 64).map((item) => textOnly(item, depth + 1));
  if (!object(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 64)
      .map(([key, item]) => [
        key,
        binaryKeys.has(key) && typeof item === "string"
          ? "[媒体数据已省略]"
          : textOnly(item, depth + 1),
      ]),
  );
}

/** Interpret only explicit media fields from MCP, never free prose or markdown links. */
export async function normalizeMcpMedia(
  result: McpCallResult,
  toolName: string,
  signal: AbortSignal,
  current: () => boolean = () => true,
): Promise<{ content: string; isError?: boolean; images?: GeneratedImage[] }> {
  const check = () => {
    signal.throwIfAborted();
    if (!current()) throw new AppError("CANCELLED");
  };
  check();
  const content = JSON.stringify(textOnly(result.content));
  if (result.isError) return { content, isError: true };
  const candidates: Candidate[] = [];
  const seen = new Map<string, Candidate>();
  let nodes = 0;
  let mediaAttempted = false;
  const add = (candidate: Candidate) => {
    const key =
      candidate.url || `${candidate.image?.mimeType}:${candidate.image?.data}`;
    const existing = seen.get(key);
    if (existing) {
      if (!existing.fallbackUrl && candidate.fallbackUrl)
        existing.fallbackUrl = candidate.fallbackUrl;
      return;
    }
    if (candidates.length < MAX_TOOL_IMAGES) {
      seen.set(key, candidate);
      candidates.push(candidate);
    }
  };
  const visit = (
    value: unknown,
    kind: Kind,
    depth = 0,
    imageContext = false,
  ): void => {
    if (++nodes > 160 || depth > 6 || candidates.length >= MAX_TOOL_IMAGES)
      return;
    if (Array.isArray(value)) {
      value
        .slice(0, 32)
        .forEach((item) => visit(item, kind, depth + 1, imageContext));
      return;
    }
    if (typeof value === "string" && imageContext) {
      const url = safeImageUrl(value);
      if (url) add({ url, kind });
      return;
    }
    if (!object(value)) return;
    if (value.type === "image" || value.type === "sticker")
      mediaAttempted = true;
    const ownKind = value.type === "sticker" ? "sticker" : kind;
    if (
      value.type === "text" &&
      typeof value.text === "string" &&
      value.text.length <= 2 * 1024 * 1024
    ) {
      try {
        visit(JSON.parse(value.text), ownKind, depth + 1);
      } catch {
        /* Free text is not an image grant. */
      }
    }
    const mimeType =
      typeof value.mimeType === "string" ? value.mimeType.toLowerCase() : "";
    if (mimeTypes.has(mimeType)) {
      mediaAttempted = true;
      const image = checkedGeneratedImage({
        mimeType,
        data:
          typeof value.data === "string"
            ? value.data
            : typeof value.blob === "string"
              ? value.blob
              : "",
        kind: ownKind,
        name: typeof value.name === "string" ? value.name : undefined,
      });
      if (image) add({ image, kind: ownKind });
    }
    const urlValue = value.url ?? value.uri;
    if (
      value.type === "image" ||
      value.type === "sticker" ||
      mimeTypes.has(mimeType) ||
      imageContext ||
      (typeof urlValue === "string" &&
        /\.(?:png|jpe?g|webp|gif)(?:\?|$)/i.test(urlValue))
    ) {
      const url = safeImageUrl(urlValue);
      if (url) add({ url, kind: ownKind });
    }
    for (const key of imageKeys) {
      const media = value[key];
      if (media !== undefined) mediaAttempted = true;
      const url = safeImageUrl(object(media) ? media.url : media);
      if (url)
        add({
          url,
          ...(["imageUrl", "image_url"].includes(key)
            ? {
                fallbackUrl: safeImageUrl(
                  value.thumbnailUrl ?? value.thumbnail_url,
                ),
              }
            : {}),
          kind: key.toLowerCase().includes("sticker") ? "sticker" : ownKind,
        });
    }
    for (const key of containers)
      if (value[key] && typeof value[key] === "object")
        visit(
          value[key],
          key === "stickers" ? "sticker" : ownKind,
          depth + 1,
          ["images", "stickers", "image"].includes(key),
        );
  };
  visit(
    result.content,
    /sticker|meme|emoji|表情/i.test(toolName) ? "sticker" : "image",
  );
  if (!candidates.length)
    return mediaAttempted
      ? {
          content: `${content}\n未取得可展示的图片或表情，请不要声称已发送。`,
          isError: true,
        }
      : { content };
  const resolved: (GeneratedImage | undefined)[] = new Array(candidates.length);
  let nextCandidate = 0;
  async function download(
    candidate: Candidate,
  ): Promise<GeneratedImage | undefined> {
    const release = await mediaSlot(signal, check);
    try {
      check();
      for (const url of new Set([candidate.url!, candidate.fallbackUrl])) {
        if (!url) continue;
        check();
        try {
          const image = checkedGeneratedImage({
            ...(await fetchMcpImage(url, signal)),
            kind: candidate.kind,
          });
          check();
          if (image) return image;
        } catch {
          check();
        }
      }
    } finally {
      release();
    }
  }
  async function resolveMedia() {
    while (nextCandidate < candidates.length) {
      check();
      const index = nextCandidate++;
      const candidate = candidates[index]!;
      try {
        const image = candidate.image || (await download(candidate));
        check();
        resolved[index] = image
          ? { ...image, kind: candidate.kind }
          : undefined;
      } catch {
        check();
      }
    }
  }
  // The safe media reader admits two concurrent downloads. Preserve source
  // order and fetch the rest in another batch instead of provoking busy errors.
  await Promise.all(
    Array.from({ length: Math.min(2, candidates.length) }, () =>
      resolveMedia(),
    ),
  );
  check();
  let bytes = 0;
  const images: GeneratedImage[] = [];
  const payloads = new Set<string>();
  for (const image of resolved) {
    if (!image || payloads.has(`${image.mimeType}:${image.data}`)) continue;
    const size =
      (image.data.length / 4) * 3 -
      (image.data.endsWith("==") ? 2 : image.data.endsWith("=") ? 1 : 0);
    if (bytes + size > MAX_TOOL_IMAGE_BYTES) continue;
    bytes += size;
    payloads.add(`${image.mimeType}:${image.data}`);
    images.push(image);
  }
  return {
    content: `${content}\n${images.length ? `已准备 ${images.length} 张图片或表情，将随回复展示。` : "图片或表情无法加载，请如实说明，不要声称已发送图片。"}`,
    ...(images.length ? { images } : { isError: true }),
  };
}
