import { db } from "../../data/db";
import Dexie from "dexie";
import type { GeneratedImage, Message } from "../../data/models";
import { AppError } from "../error";
import {
  checkedGeneratedImage,
  MAX_TOOL_IMAGES,
  MAX_TOOL_IMAGE_BYTES,
} from "../agent/media";
import { isMediaRetained, prepareImageAttachment } from "./attachments";

/** Buffer bounded payloads; decode each distinct bitmap once after streaming. */
export function generatedMediaSession(
  signal: AbortSignal,
  current: () => boolean,
) {
  const mediaTable = db.media;
  const messagesTable = db.messages;
  const stickersTable = db.stickers;
  const images = new Map<string, GeneratedImage>();
  const prepared = new Set<string>();
  let bytes = 0;
  let committed = false;
  let attached = false;
  const check = () => {
    if (signal.aborted || !current()) throw new AppError("CANCELLED");
  };
  return {
    get hasImages() {
      return images.size > 0;
    },
    add(values: readonly GeneratedImage[]) {
      check();
      for (const value of values) {
        if (
          !value ||
          typeof value.mimeType !== "string" ||
          typeof value.data !== "string"
        )
          continue;
        const key = `${value.mimeType}:${value.data}`;
        const existing = images.get(key);
        if (existing) {
          if (value.kind === "sticker") existing.kind = "sticker";
          continue;
        }
        if (images.size >= MAX_TOOL_IMAGES) break;
        const image = checkedGeneratedImage(value);
        if (!image) continue;
        const size = (image.data.length / 4) * 3;
        if (bytes + size > MAX_TOOL_IMAGE_BYTES) continue;
        bytes += size;
        images.set(key, image);
      }
    },
    async attach(message: Message) {
      check();
      const attachments = [...(message.attachments ?? [])];
      for (const image of images.values()) {
        if (attachments.length >= MAX_TOOL_IMAGES) break;
        check();
        try {
          const bytes = Uint8Array.from(atob(image.data), (char) =>
            char.charCodeAt(0),
          );
          const file = new File(
            [bytes],
            image.name || (image.kind === "sticker" ? "AI 表情" : "AI 图片"),
            { type: image.mimeType },
          );
          const attachment = await prepareImageAttachment(
            file,
            image.kind ?? "image",
            { signal, current },
          );
          prepared.add(attachment.id);
          check();
          if (!attachments.some((item) => item.id === attachment.id))
            attachments.push(attachment);
        } catch (cause) {
          check();
          // One unsupported image must not discard the rest of a useful reply.
          if (cause instanceof AppError && cause.code === "DATA_REPLACING")
            throw cause;
        }
      }
      check();
      if (attachments.length) message.attachments = attachments;
      attached = true;
    },
    commit() {
      if (current() && attached) committed = true;
    },
    async cleanup() {
      if (committed || !prepared.size) return;
      if (!mediaTable.db.isOpen()) {
        if (!(await Dexie.exists(mediaTable.db.name))) return;
        await mediaTable.db.open().catch(() => undefined);
        if (!mediaTable.db.isOpen()) return;
      }
      // Capture original tables: switching accounts must never redirect cleanup.
      await mediaTable.db
        .transaction(
          "rw",
          mediaTable,
          messagesTable,
          stickersTable,
          async () => {
            const referenced = new Set(
              (
                await messagesTable
                  .filter(
                    (message) =>
                      message.attachments?.some((item) =>
                        prepared.has(item.id),
                      ) === true,
                  )
                  .toArray()
              ).flatMap(
                (message) => message.attachments?.map((item) => item.id) ?? [],
              ),
            );
            for (const id of prepared)
              if (
                !referenced.has(id) &&
                !isMediaRetained(id) &&
                !(await stickersTable.where("mediaId").equals(id).count())
              )
                await mediaTable.delete(id);
          },
        )
        .catch(() => undefined);
    },
  };
}
