import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { webcrypto } from "node:crypto";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { db, StellaDatabase } from "../src/data/db";
import { repository } from "../src/data/repositories";
import {
  parseBackup,
  validateRecord,
} from "../src/data/repositories/validation";
import type { Message, MessageAttachment, Persona } from "../src/data/models";
import { seedTestPersonas } from "./fixtures/personas";
import {
  MAX_GIF_BYTES,
  MAX_IMAGE_BYTES,
  blobDataUrl,
  mediaDataUrl,
  mediaVisionDataUrl,
  prepareImageAttachment,
  readBlobBytes,
  retainAttachmentMedia,
  releaseAttachmentMedia,
} from "../src/core/media/attachments";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const GIF = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const bytes = (value: string) =>
  Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const imageFile = (type = "image/png", data = PNG) =>
  new File([bytes(data)], "图片.png", { type });
const message = (
  id: string,
  attachments: MessageAttachment[],
  conversationId = "chat",
): Message => ({
  id,
  conversationId,
  senderType: "user",
  content: "",
  attachments,
  status: "sent",
  createdAt: 100,
});
function imageSize(width = 1, height = 1, failed = false) {
  vi.stubGlobal(
    "Image",
    class {
      naturalWidth = width;
      naturalHeight = height;
      onload?: () => void;
      onerror?: () => void;
      set src(_value: string) {
        queueMicrotask(() => (failed ? this.onerror?.() : this.onload?.()));
      }
    },
  );
}
beforeEach(async () => {
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("File", NodeFile);
  vi.stubGlobal("crypto", webcrypto);
  releaseAttachmentMedia("draft");
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
  await repository.createConversation({
    id: "chat",
    kind: "private",
    personaId: "persona-stella",
    title: "聊天",
    createdAt: 1,
    lastMessageAt: 1,
  });
});
afterEach(() => {
  releaseAttachmentMedia("draft");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(async () => {
  await db.delete();
});

describe("图片和表情媒体库", () => {
  it("sticker mutations stay in their captured database", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "sticker",
      name: "开心",
    });
    const scoped = new StellaDatabase("sticker-mutation-scope-test");
    await scoped.delete();
    await scoped.open();
    try {
      await scoped.media.put((await db.media.get(attachment.id))!);
      const options = { database: scoped, current: () => true };
      const sticker = await repository.addSticker(attachment, "开心", options);
      expect(await db.stickers.count()).toBe(0);
      await repository.touchSticker(sticker.id, options);
      expect((await scoped.stickers.get(sticker.id))!.lastUsedAt).toEqual(
        expect.any(Number),
      );
      await repository.removeSticker(sticker.id, options);
      expect(await scoped.stickers.count()).toBe(0);
      expect(await scoped.media.count()).toBe(0);
      expect(await db.media.count()).toBe(1);
    } finally {
      await scoped.delete();
    }
  });

  it.each(["add", "touch", "remove"] as const)(
    "rolls back a %s sticker mutation when its operation becomes stale",
    async (operation) => {
      const attachment = await repository.saveMedia(imageFile(), {
        kind: "sticker",
        name: "开心",
      });
      const database = db.media.db as StellaDatabase;
      const sticker =
        operation === "add"
          ? undefined
          : await repository.addSticker(attachment, "开心");
      let current = true;
      const invalidate = () => {
        current = false;
      };
      const hook =
        operation === "add"
          ? "creating"
          : operation === "touch"
            ? "updating"
            : "deleting";
      database.stickers.hook(hook).subscribe(invalidate);
      try {
        const options = { database, current: () => current };
        const action =
          operation === "add"
            ? repository.addSticker(attachment, "开心", options)
            : operation === "touch"
              ? repository.touchSticker(sticker!.id, options)
              : repository.removeSticker(sticker!.id, options);
        await expect(action).rejects.toMatchObject({ code: "CANCELLED" });
        expect(await database.stickers.count()).toBe(
          operation === "add" ? 0 : 1,
        );
        expect(await database.media.count()).toBe(1);
        if (sticker)
          expect(
            (await database.stickers.get(sticker.id))!.lastUsedAt,
          ).toBeUndefined();
      } finally {
        database.stickers.hook(hook).unsubscribe(invalidate);
      }
    },
  );

  it("独立保存 Blob，按内容去重，添加表情也保持唯一且记录最近使用", async () => {
    const first = await repository.saveMedia(imageFile(), {
      kind: "image",
      name: "第一张",
      width: 1,
      height: 1,
    });
    const second = await repository.saveMedia(imageFile(), {
      kind: "sticker",
      name: "同一张",
    });
    expect(second.id).toBe(first.id);
    expect(second.name).toBe("同一张");
    expect(await db.media.count()).toBe(1);
    const sticker = await repository.addSticker(second, "开心");
    expect((await repository.addSticker(first)).id).toBe(sticker.id);
    await repository.touchSticker(sticker.id);
    expect((await repository.stickers())[0]).toMatchObject({
      name: "开心",
      lastUsedAt: expect.any(Number),
    });
    expect(await mediaDataUrl(first.id)).toBe(`data:image/png;base64,${PNG}`);
    expect((await repository.getMedia(first.id))!.blob).toBeInstanceOf(Blob);
  });

  it("消息只保存附件元数据，图片预览有标识，坏引用或错误类型不会部分写入", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "image",
      name: "猫",
    });
    await repository.saveMessage(message("image", [attachment]));
    const saved = (await repository.messages("chat"))[0]!;
    expect(saved.content).toBe("");
    expect(saved.attachments).toEqual([attachment]);
    expect(JSON.stringify(saved)).not.toContain("base64");
    expect(await repository.conversationPreviews(["chat"])).toEqual({
      chat: "[图片]",
    });
    await expect(
      repository.saveMessages([
        message("valid", [attachment]),
        message("invalid", [{ ...attachment, id: "missing" }]),
      ]),
    ).rejects.toThrow("附件");
    expect(await db.messages.get("valid")).toBeUndefined();
    await expect(
      repository.saveMessage(
        message("wrong", [{ ...attachment, kind: "audio" }]),
      ),
    ).rejects.toThrow();
  });

  it("消息与表情共用文件，只有最后一个引用删除后才释放媒体", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "sticker",
      name: "开心",
    });
    const sticker = await repository.addSticker(attachment);
    await repository.createConversation({
      id: "other",
      kind: "private",
      personaId: "persona-researcher",
      title: "另一个",
      createdAt: 1,
      lastMessageAt: 1,
    });
    await repository.saveMessages([
      message("first", [attachment]),
      message("other", [attachment], "other"),
    ]);
    await repository.deleteMessage("chat", "first");
    await repository.removeSticker(sticker.id);
    expect(await repository.getMedia(attachment.id)).toBeDefined();
    await repository.deleteConversation("other");
    expect(await repository.getMedia(attachment.id)).toBeUndefined();
  });

  it("会话删除保留已收藏的表情，移除收藏会清理不再引用的文件", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "image",
      name: "收藏",
    });
    const sticker = await repository.addSticker(attachment);
    await repository.saveMessage(message("first", [attachment]));
    await repository.deleteConversation("chat");
    expect(await repository.getMedia(attachment.id)).toBeDefined();
    await repository.removeSticker(sticker.id);
    expect(await repository.getMedia(attachment.id)).toBeUndefined();
  });

  it("本地草稿和关闭历史的消息可暂时保留媒体，释放后可安全清理", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "image",
      name: "草稿",
    });
    retainAttachmentMedia("draft", [attachment]);
    const sticker = await repository.addSticker(attachment);
    await repository.removeSticker(sticker.id);
    await repository.cleanupMedia([attachment.id]);
    expect(await repository.getMedia(attachment.id)).toBeDefined();
    releaseAttachmentMedia("draft");
    await repository.cleanupMedia([attachment.id]);
    expect(await repository.getMedia(attachment.id)).toBeUndefined();
  });

  it("批量将附件从旧消息移到新消息时不会提前删除共用资源", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "image",
      name: "转移",
    });
    await repository.saveMessage(message("old", [attachment]));
    await repository.saveMessages([
      message("old", []),
      message("new", [attachment]),
    ]);
    expect(await repository.getMedia(attachment.id)).toBeDefined();
    await repository.saveMessage(message("new", []));
    expect(await repository.getMedia(attachment.id)).toBeUndefined();
  });

  it("备份 v3 包含完整媒体和表情，恢复后可读取，排除连接密钥", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "sticker",
      name: "开心",
      width: 1,
      height: 1,
    });
    const sticker = await repository.addSticker(attachment);
    await repository.saveMessage(message("with-image", [attachment]));
    await db.credentials.put({
      id: "secret",
      ciphertext: "DO-NOT-EXPORT",
      salt: "salt",
      iv: "iv",
      algorithmVersion: 1,
      kdfParams: { iterations: 1, hash: "SHA-256" },
    });
    const backup = await repository.exportData();
    const document = JSON.parse(backup);
    expect(document.version).toBe(3);
    expect(document.data.media[0].data).toBe(PNG);
    expect(backup).not.toContain("DO-NOT-EXPORT");
    await repository.importData(backup);
    expect(await mediaDataUrl(attachment.id)).toBe(
      `data:image/png;base64,${PNG}`,
    );
    expect((await repository.stickers())[0]!.id).toBe(sticker.id);
    expect((await repository.messages("chat"))[0]!.attachments).toEqual([
      attachment,
    ]);
  });

  it("继续接受缺少新表和语音设置的 v2 备份，破损媒体备份拒绝且保留原数据", async () => {
    const old = JSON.parse(await repository.exportData());
    old.version = 2;
    delete old.data.media;
    delete old.data.stickers;
    await repository.importData(JSON.stringify(old));
    expect(await db.media.count()).toBe(0);
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "image",
      name: "保留",
    });
    const malformed = JSON.parse(await repository.exportData());
    malformed.data.media[0].data = btoa("<svg>bad</svg>");
    await expect(
      repository.importData(JSON.stringify(malformed)),
    ).rejects.toThrow("内容与格式不符");
    expect(await repository.getMedia(attachment.id)).toBeDefined();
    malformed.data.media = [];
    malformed.data.messages = [message("dangling", [attachment])];
    expect(() => parseBackup(JSON.stringify(malformed))).toThrow("附件引用");
    const damagedHash = JSON.parse(await repository.exportData());
    damagedHash.data.media[0].sha256 = "0".repeat(64);
    await expect(
      repository.importData(JSON.stringify(damagedHash)),
    ).rejects.toThrow("媒体校验失败");
    expect(await repository.getMedia(attachment.id)).toBeDefined();
  });

  it("允许独立语音配置并验证服务连接引用、音频格式和时长", async () => {
    const persona = (await db.personas.get("persona-stella"))!;
    expect(() =>
      validateRecord<Persona>("personas", {
        ...persona,
        voice: {
          enabled: true,
          connectionId: "missing",
          model: "tts",
          voice: "alloy",
          speed: 1,
        },
      }),
    ).not.toThrow();
    await expect(
      repository.savePersona({
        ...persona,
        voice: {
          enabled: true,
          connectionId: "missing",
          model: "tts",
          voice: "alloy",
          speed: 1,
        },
      }),
    ).rejects.toThrow("语音连接");
    expect(() =>
      validateRecord("personas", {
        ...persona,
        voice: {
          enabled: true,
          connectionId: "",
          model: "tts",
          voice: "alloy",
          speed: -1,
        },
      }),
    ).toThrow();
    const audio = await repository.saveMedia(
      new Blob(["ID3test"], { type: "audio/mpeg" }),
      { kind: "audio", name: "回复.mp3", durationMs: 1200 },
    );
    expect(audio.durationMs).toBe(1200);
    await expect(repository.addSticker(audio)).rejects.toThrow("图片");
    await expect(
      repository.saveMedia(new Blob(["<svg>"], { type: "image/svg+xml" }), {
        kind: "image",
      }),
    ).rejects.toThrow();
  });
});

describe("图片准备与 GIF 保真", () => {
  it.each([
    "image/jpeg",
    "image/webp",
    "image/gif",
    "",
    "application/octet-stream",
    "image/jpg",
  ])("按真实PNG文件头修正声明类型 %j，聊天图片和表情均可导入", async (type) => {
    imageSize();
    for (const kind of ["image", "sticker"] as const) {
      const attachment = await prepareImageAttachment(
        new File([bytes(PNG)], "1000050526.jpg", { type }),
        kind,
      );
      expect(attachment).toMatchObject({ kind, mimeType: "image/png" });
      expect(await mediaDataUrl(attachment.id)).toBe(
        `data:image/png;base64,${PNG}`,
      );
    }
  });

  it.each(["image/jpeg", "", "application/octet-stream"])(
    "GIF误标为 %j 时保留动画原始字节",
    async (type) => {
      imageSize();
      const canvas = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
      const attachment = await prepareImageAttachment(
        new File([bytes(GIF)], "animation.jpg", { type }),
        "sticker",
      );
      expect(attachment.mimeType).toBe("image/gif");
      expect(await mediaDataUrl(attachment.id)).toBe(
        `data:image/gif;base64,${GIF}`,
      );
      expect(canvas).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["BMP", Uint8Array.from([66, 77, ...new Array<number>(40).fill(0)])],
    [
      "AVIF",
      Uint8Array.from([
        0,
        0,
        0,
        24,
        102,
        116,
        121,
        112,
        97,
        118,
        105,
        102,
        ...new Array<number>(12).fill(0),
      ]),
    ],
  ])("可解码的%s转换到受支持的WebP后存储", async (_format, data) => {
    imageSize(16, 16);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (callback) =>
        callback(new Blob(["RIFF0000WEBPpayload"], { type: "image/webp" })),
    );
    const attachment = await prepareImageAttachment(
      new File([data], "converted.jpg", { type: "application/octet-stream" }),
    );
    expect(attachment).toMatchObject({
      kind: "image",
      mimeType: "image/webp",
      width: 16,
      height: 16,
    });
    expect((await repository.getMedia(attachment.id))!.blob.type).toBe(
      "image/webp",
    );
  });

  it.each(["", "application/octet-stream"])(
    "本地 Blob 类型为 %j 时按媒体记录和真实字节生成视觉输入",
    async (type) => {
      const attachment = await repository.saveMedia(imageFile(), {
        kind: "image",
      });
      await db.media.update(attachment.id, {
        blob: new Blob([bytes(PNG)], { type }),
      });
      expect(await mediaVisionDataUrl(attachment.id)).toBe(
        `data:image/png;base64,${PNG}`,
      );
      expect((await repository.getMedia(attachment.id))?.blob.type).toBe(type);
    },
  );

  it("媒体记录的类型与实际文件头不符时拒绝视觉输入", async () => {
    const attachment = await repository.saveMedia(imageFile(), {
      kind: "image",
    });
    await db.media.update(attachment.id, {
      mimeType: "image/jpeg",
      blob: new Blob([bytes(PNG)]),
    });
    await expect(mediaVisionDataUrl(attachment.id)).rejects.toThrow("格式不符");
  });

  it("小图本地解码后直接存储，不发起网络请求", async () => {
    imageSize();
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const attachment = await prepareImageAttachment(imageFile());
    expect(attachment).toMatchObject({
      kind: "image",
      mimeType: "image/png",
      width: 1,
      height: 1,
    });
    expect(await mediaDataUrl(attachment.id)).toBe(
      `data:image/png;base64,${PNG}`,
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("GIF 保留原始字节和动画，模型读取时才转换首帧", async () => {
    imageSize();
    const canvas = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue({
        drawImage: vi.fn(),
      } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
      `data:image/png;base64,${PNG}`,
    );
    const attachment = await prepareImageAttachment(
      new File([bytes(GIF)], "动图.gif", { type: "image/gif" }),
      "sticker",
    );
    expect(canvas).not.toHaveBeenCalled();
    expect(attachment.mimeType).toBe("image/gif");
    expect(
      await blobDataUrl((await repository.getMedia(attachment.id))!.blob),
    ).toBe(`data:image/gif;base64,${GIF}`);
    expect(await mediaVisionDataUrl(attachment.id)).toBe(
      `data:image/png;base64,${PNG}`,
    );
    expect(await mediaDataUrl(attachment.id)).toBe(
      `data:image/gif;base64,${GIF}`,
    );
  });
  it("大图缩小至 1600 像素并压缩，保存压缩后的尺寸和字节", async () => {
    imageSize(3200, 1600);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      (callback) =>
        callback(new Blob(["RIFF0000WEBPpayload"], { type: "image/webp" })),
    );
    const attachment = await prepareImageAttachment(imageFile());
    expect(attachment).toMatchObject({
      mimeType: "image/webp",
      width: 1600,
      height: 800,
    });
    expect(drawImage.mock.calls[0]!.slice(1)).toEqual([0, 0, 1600, 800]);
    expect(attachment.size).toBeLessThanOrEqual(MAX_IMAGE_BYTES);
    expect(
      (await readBlobBytes((await repository.getMedia(attachment.id))!.blob))
        .length,
    ).toBe(attachment.size);
  });
  it("GIF 的模型首帧也受 2 MB 限制，不产生无界模型请求", async () => {
    imageSize();
    const attachment = await prepareImageAttachment(
      new File([bytes(GIF)], "动图.gif", { type: "image/gif" }),
      "sticker",
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
      "data:image/png;base64," +
        "A".repeat(Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4),
    );
    await expect(mediaVisionDataUrl(attachment.id)).rejects.toThrow("2 MB");
    expect(await mediaDataUrl(attachment.id)).toBe(
      `data:image/gif;base64,${GIF}`,
    );
  });
  it("拒绝 SVG、伪装格式、损坏图片、过大 GIF 和像素炸弹", async () => {
    await expect(
      prepareImageAttachment(
        new File(["<svg/>"], "a.svg", { type: "image/svg+xml" }),
      ),
    ).rejects.toThrow("SVG");
    await expect(
      prepareImageAttachment(
        new File(["<svg/>"], "a.png", { type: "image/png" }),
      ),
    ).rejects.toThrow("格式不符");
    await expect(
      prepareImageAttachment(
        new File(
          [bytes(GIF), new Uint8Array(MAX_GIF_BYTES + 1 - bytes(GIF).length)],
          "a.gif",
          {
            type: "image/gif",
          },
        ),
      ),
    ).rejects.toThrow("5 MB");
    imageSize(20000, 20000);
    await expect(prepareImageAttachment(imageFile())).rejects.toThrow("尺寸");
    imageSize(1, 1, true);
    await expect(prepareImageAttachment(imageFile())).rejects.toThrow(
      "无法识别",
    );
    expect(await db.media.count()).toBe(0);
  });
});
