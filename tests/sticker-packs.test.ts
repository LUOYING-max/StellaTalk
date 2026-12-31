import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, StellaDatabase } from "../src/data/db";
import { repository } from "../src/data/repositories";
import { authState } from "../src/core/auth/session";
import {
  downloadStickerPack,
  installedStickerPacks,
  loadStickerPackCatalog,
  validateStickerPackCatalog,
  type StickerPack,
  type DownloadedSticker,
} from "../src/core/media/sticker-packs";
import {
  parseBackup,
  validateRecord,
} from "../src/data/repositories/validation";
import {
  retainAttachmentMedia,
  releaseAttachmentMedia,
} from "../src/core/media/attachments";
vi.mock("../src/core/auth/session", async (original) => {
  const { reactive } = await import("vue");
  return {
    ...(await original<object>()),
    authState: reactive({ accessToken: "", user: null, status: "anonymous" }),
  };
});
const bytes = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  ),
);
let hash: string;
function pack(id = "first", revision = 1): StickerPack {
  const item = {
    id: "item-one",
    name: "开心",
    url: `/media-packs/sticker-packs/${id}/items/${hash}.png`,
    mimeType: "image/png",
    byteSize: bytes.length,
    width: 1,
    height: 1,
    sha256: hash,
    tags: [],
  };
  return {
    id,
    name: id,
    description: "日常",
    revision,
    updatedAt: "2026-11-19T12:00:00Z",
    coverUrl: item.url,
    itemCount: 1,
    byteSize: bytes.length,
    items: [item],
  };
}
function prepared(id = "media-one"): DownloadedSticker[] {
  return [
    {
      id: "item-one",
      name: "开心",
      record: {
        id,
        blob: new Blob([bytes], { type: "image/png" }),
        mimeType: "image/png",
        size: bytes.length,
        name: "开心",
        width: 1,
        height: 1,
        sha256: hash,
        createdAt: 1,
      },
    },
  ];
}
beforeEach(async () => {
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("crypto", webcrypto);
  hash = Buffer.from(await webcrypto.subtle.digest("SHA-256", bytes)).toString(
    "hex",
  );
  (authState as { accessToken: string }).accessToken = "";
  localStorage.clear();
  await db.delete();
  await db.open();
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = 1;
      naturalHeight = 1;
      onload?: () => void;
      onerror?: () => void;
      set src(value: string) {
        if (value) queueMicrotask(() => this.onload?.());
      }
    },
  );
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
});
afterEach(async () => {
  releaseAttachmentMedia("pack-draft");
  await db.delete();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("下载表情包目录和安装", () => {
  it("validates immutable same-origin paths, totals and ownership IDs", () => {
    expect(
      validateStickerPackCatalog({ version: 1, packs: [pack()] }),
    ).toHaveLength(1);
    for (const mutate of [
      (p: StickerPack) => (p.items[0]!.url = "https://other.test/image.png"),
      (p: StickerPack) => (p.coverUrl = "/other.png"),
      (p: StickerPack) => p.byteSize++,
      (p: StickerPack) => p.itemCount++,
      (p: StickerPack) => (p.items[0]!.width = 9000),
      (p: StickerPack) => (p.id = "../bad"),
    ]) {
      const value = pack();
      mutate(value);
      expect(() =>
        validateStickerPackCatalog({ version: 1, packs: [value] }),
      ).toThrow();
    }
    expect(() =>
      validateStickerPackCatalog({ version: 1, packs: [pack(), pack()] }),
    ).toThrow();
  });
  it("downloads, verifies and installs usable offline members", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(
        new Response(bytes, { headers: { "content-type": "image/png" } }),
      );
    vi.stubGlobal("fetch", fetcher);
    const progress = vi.fn();
    await downloadStickerPack(pack(), { onProgress: progress });
    expect(progress).toHaveBeenLastCalledWith(1, 1);
    expect(await installedStickerPacks()).toEqual([
      expect.objectContaining({ id: "first", revision: 1, itemCount: 1 }),
    ]);
    expect(await db.media.count()).toBe(1);
    expect((await repository.stickers())[0]).toMatchObject({
      packId: "first",
      packItemId: "item-one",
    });
    expect(fetcher.mock.calls[0]![1]).toMatchObject({ credentials: "omit" });
  });
  it("fails atomically on corrupt downloads while preserving an installed revision", async () => {
    await repository.installStickerPack(pack(), prepared());
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(new Uint8Array(bytes.length))),
    );
    await expect(downloadStickerPack(pack("first", 2))).rejects.toThrow(
      /格式|校验/,
    );
    expect((await installedStickerPacks())[0]!.revision).toBe(1);
    expect(await db.stickers.count()).toBe(1);
  });
  it("rejects wrong hashes and oversized stream responses", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => new Response(bytes)),
    );
    const incorrect = pack();
    incorrect.items[0]!.sha256 = "a".repeat(64);
    incorrect.items[0]!.url = `/media-packs/sticker-packs/first/items/${"a".repeat(64)}.png`;
    incorrect.coverUrl = incorrect.items[0]!.url;
    await expect(downloadStickerPack(incorrect)).rejects.toThrow("校验失败");
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockImplementation(
          () => new Response(new Uint8Array(bytes.length + 1)),
        ),
    );
    await expect(downloadStickerPack(pack())).rejects.toThrow("大小限制");
    expect(await db.media.count()).toBe(0);
  });
  it("cancels a stale account download before committing any local rows", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(() => {
        (authState as { accessToken: string }).accessToken = "changed";
        return Promise.resolve(new Response(bytes));
      }),
    );
    await expect(downloadStickerPack(pack())).rejects.toThrow(
      "账号或会话已切换",
    );
    expect(await db.media.count()).toBe(0);
  });
  it("abort leaves no partial records", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      downloadStickerPack(pack(), { signal: controller.signal }),
    ).rejects.toThrow();
    expect(await db.stickers.count()).toBe(0);
  });
  it("retains distinct ownership for two packs and a manually imported duplicate", async () => {
    await repository.installStickerPack(pack(), prepared());
    await repository.installStickerPack(pack("second"), prepared("other-id"));
    const media = (await db.media.toArray())[0]!;
    const manual = await repository.addSticker({
      id: media.id,
      name: "手动",
      kind: "sticker",
      size: media.size,
      mimeType: media.mimeType,
      width: 1,
      height: 1,
    });
    expect(manual.packId).toBeUndefined();
    expect(await db.stickers.count()).toBe(3);
    expect(await db.media.count()).toBe(1);
    await repository.removeStickerPack("first");
    expect(await db.stickers.count()).toBe(2);
    expect(await db.media.count()).toBe(1);
    await repository.removeStickerPack("second");
    expect(await db.stickers.count()).toBe(1);
    expect(await db.media.count()).toBe(1);
    await repository.removeSticker(manual.id);
    expect(await db.media.count()).toBe(0);
  });
  it("keeps sent message files and active drafts when deleting a pack", async () => {
    await repository.installStickerPack(pack(), prepared());
    const member = (await db.stickers.toArray())[0]!,
      media = (await db.media.toArray())[0]!;
    const attachment = {
      id: media.id,
      name: "已发送",
      kind: "sticker" as const,
      mimeType: media.mimeType,
      size: media.size,
      width: 1,
      height: 1,
    };
    await db.messages.put({
      id: "sent",
      conversationId: "chat",
      senderType: "user",
      content: "",
      status: "sent",
      createdAt: 1,
      attachments: [attachment],
    });
    await repository.removeSticker(member.id);
    expect(await db.media.count()).toBe(1);
    await db.messages.clear();
    await repository.installStickerPack(pack(), prepared());
    retainAttachmentMedia("pack-draft", [attachment]);
    await repository.removeStickerPack("first");
    expect(await db.media.count()).toBe(1);
    releaseAttachmentMedia("pack-draft");
    await repository.cleanupMedia([media.id]);
    expect(await db.media.count()).toBe(0);
  });
  it("rolls back a failed update and refuses older revisions", async () => {
    await repository.installStickerPack(pack("first", 2), prepared());
    await expect(
      repository.installStickerPack(pack(), prepared("old")),
    ).rejects.toThrow("较新");
    const database = db.media.db as StellaDatabase;
    const fail = () => {
      throw new Error("quota");
    };
    database.stickers.hook("creating", fail);
    try {
      await expect(
        repository.installStickerPack(pack("first", 3), prepared("new")),
      ).rejects.toThrow("quota");
    } finally {
      database.stickers.hook("creating").unsubscribe(fail);
    }
    expect((await installedStickerPacks())[0]!.revision).toBe(2);
    expect(await db.media.count()).toBe(1);
  });
  it("removes a single downloaded member and keeps remaining pack membership for repair", async () => {
    const items = prepared();
    items.push({
      ...prepared("second-media")[0]!,
      id: "item-two",
      name: "第二张",
    });
    await repository.installStickerPack(pack(), items);
    const members = await repository.stickers();
    await repository.removeSticker(members[0]!.id);
    expect(await installedStickerPacks()).toEqual([
      expect.objectContaining({ id: "first", itemCount: 1, totalItems: 2 }),
    ]);
    expect(await db.media.count()).toBe(1);
    await repository.installStickerPack(pack(), items);
    expect((await installedStickerPacks())[0]).toMatchObject({
      itemCount: 2,
      totalItems: 2,
    });
  });
  it("rolls back installation and deletion when their scope turns stale within a transaction", async () => {
    const database = db.media.db as StellaDatabase;
    let current = true;
    const invalidate = () => {
      current = false;
    };
    database.stickers.hook("creating", invalidate);
    try {
      await expect(
        repository.installStickerPack(pack(), prepared(), {
          current: () => current,
        }),
      ).rejects.toThrow();
    } finally {
      database.stickers.hook("creating").unsubscribe(invalidate);
    }
    expect(await db.stickers.count()).toBe(0);
    expect(await db.media.count()).toBe(0);
    await repository.installStickerPack(pack(), prepared());
    current = true;
    database.stickers.hook("deleting", invalidate);
    try {
      await expect(
        repository.removeStickerPack("first", { current: () => current }),
      ).rejects.toThrow();
    } finally {
      database.stickers.hook("deleting").unsubscribe(invalidate);
    }
    expect(await db.stickers.count()).toBe(1);
    expect(await db.media.count()).toBe(1);
  });
  it("keeps pack membership in full backups and validates incomplete membership", async () => {
    await repository.initialize();
    await repository.installStickerPack(pack(), prepared());
    const backup = await repository.exportData();
    expect(parseBackup(backup).stickers[0]).toMatchObject({
      packId: "first",
      packName: "first",
      packRevision: 1,
    });
    await repository.removeStickerPack("first");
    await repository.importData(backup);
    expect((await installedStickerPacks())[0]!.id).toBe("first");
    const member = (await db.stickers.toArray())[0]!;
    delete member.packItemId;
    expect(() => validateRecord("stickers", member)).toThrow("不完整");
  });
  it("local removal remains available when the public catalog fails", async () => {
    await repository.installStickerPack(pack(), prepared());
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await expect(loadStickerPackCatalog()).rejects.toThrow("offline");
    expect(await installedStickerPacks()).toHaveLength(1);
    await repository.removeStickerPack("first");
    expect(await installedStickerPacks()).toHaveLength(0);
  });
});
