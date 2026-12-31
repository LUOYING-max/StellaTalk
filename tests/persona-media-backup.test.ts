import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Blob as NodeBlob } from "node:buffer";
import { db } from "../src/data/db";
import { repository } from "../src/data/repositories";
import {
  MAX_BACKUP_BYTES,
  parseBackup,
} from "../src/data/repositories/validation";
import { MAX_STORED_PERSONA_MEDIA_ITEMS } from "../src/core/media/persona-library";
import { readBlobBytes } from "../src/core/media/attachments";
import {
  CONVERSATION_PET_MEDIA_PACK_ID,
  personaMediaPackChoice,
  personaMediaPackId,
} from "../src/core/media/pack-selection";
import { seedTestPersonas } from "./fixtures/personas";
import type { Persona, PersonaMedia } from "../src/data/models";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const GIF = "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const item = (index: number, url: string): PersonaMedia => ({
  id: `library-${index}`,
  kind: index % 2 ? "sticker" : "image",
  name: index % 2 ? `晚安表情${index}` : `日常图片${index}`,
  url,
  createdAt: 1,
});
beforeEach(async () => {
  vi.stubGlobal("Blob", NodeBlob);
  localStorage.clear();
  await db.delete();
  await db.open();
  await repository.initialize();
  await seedTestPersonas();
});
afterEach(async () => {
  await db.delete();
  vi.unstubAllGlobals();
});

describe("图片及表情随完整备份恢复", () => {
  it("自定义角色、逐张归属与通用旧素材随完整备份恢复，无需宠物", async () => {
    const mediaLibrary = [
      item(0, `data:image/png;base64,${PNG}`),
      {
        ...item(1, `data:image/gif;base64,${GIF}`),
        characterId: "custom:绯英",
      },
      {
        ...item(2, `data:image/png;base64,${PNG}`),
        characterId: "character-neon-chime",
      },
    ];
    const mediaPackIds = {
      image: "character-neon-chime",
      sticker: "custom:绯英",
    };
    await db.personas.update("persona-stella", { mediaLibrary, mediaPackIds });
    const backup = await repository.exportData();
    expect(
      parseBackup(backup).personas.find(
        (entry) => entry.id === "persona-stella",
      ),
    ).toMatchObject({ mediaLibrary, mediaPackIds });
    await db.personas.update("persona-stella", {
      mediaLibrary: [],
      mediaPackIds: {},
    });
    await repository.importData(backup);
    expect(await db.personas.get("persona-stella")).toMatchObject({
      mediaLibrary,
      mediaPackIds,
    });
  });
  it("200项共享素材、本地GIF表情和聊天附件恢复后仍有真实图片内容", async () => {
    const mediaLibrary = Array.from({ length: 200 }, (_, index) =>
      item(
        index,
        `data:image/${index % 2 ? "gif" : "png"};base64,${index % 2 ? GIF : PNG}`,
      ),
    );
    await db.personas.update("persona-stella", {
      mediaLibrary,
      mediaPackId: "character-neon-chime",
    });
    const bytes = Uint8Array.from(atob(GIF), (character) =>
      character.charCodeAt(0),
    );
    const attachment = {
      id: "local-gif",
      kind: "sticker" as const,
      name: "本地抱抱",
      mimeType: "image/gif",
      size: bytes.length,
      width: 1,
      height: 1,
    };
    await db.media.put({
      id: attachment.id,
      blob: new Blob([bytes], { type: "image/gif" }),
      mimeType: "image/gif",
      name: attachment.name,
      size: bytes.length,
      createdAt: 1,
    });
    await db.stickers.put({
      id: "favorite-gif",
      mediaId: attachment.id,
      name: attachment.name,
      createdAt: 1,
    });
    await db.conversations.put({
      id: "media-chat",
      kind: "private",
      title: "Stella",
      personaId: "persona-stella",
      createdAt: 1,
      lastMessageAt: 1,
    });
    await db.messages.put({
      id: "media-message",
      conversationId: "media-chat",
      senderType: "user",
      content: "抱抱",
      status: "sent",
      createdAt: 1,
      attachments: [attachment],
    });
    const backup = await repository.exportData();
    const parsed = parseBackup(backup);
    expect(
      parsed.personas.find((persona) => persona.id === "persona-stella")
        ?.mediaLibrary,
    ).toEqual(mediaLibrary);
    expect(parsed.stickers[0]?.mediaId).toBe("local-gif");
    expect(
      parsed.personas.find((persona) => persona.id === "persona-stella")
        ?.mediaPackId,
    ).toBe("character-neon-chime");
    await repository.importData(backup);
    expect((await db.personas.get("persona-stella"))?.mediaLibrary).toEqual(
      mediaLibrary,
    );
    expect((await db.stickers.get("favorite-gif"))?.mediaId).toBe("local-gif");
    expect((await db.messages.get("media-message"))?.attachments).toEqual([
      attachment,
    ]);
    expect(
      Array.from(await readBlobBytes((await db.media.get("local-gif"))!.blob)),
    ).toEqual(Array.from(bytes));
  });

  it("图片与表情各200项的大于旧25MB备份可以完整导出并解析", async () => {
    const url = `data:image/png;base64,${btoa(atob(PNG) + "\0".repeat(100 * 1024))}`;
    const mediaLibrary = Array.from(
      { length: MAX_STORED_PERSONA_MEDIA_ITEMS },
      (_, index) => item(index, url),
    );
    await db.personas.update("persona-stella", { mediaLibrary });
    const backup = await repository.exportData();
    expect(new TextEncoder().encode(backup).byteLength).toBeGreaterThan(
      25 * 1024 * 1024,
    );
    expect(new TextEncoder().encode(backup).byteLength).toBeLessThan(
      MAX_BACKUP_BYTES,
    );
    expect(
      parseBackup(backup).personas.find(
        (persona) => persona.id === "persona-stella",
      )?.mediaLibrary,
    ).toHaveLength(400);
  }, 15_000);

  it("损坏的共享素材拒绝导入且保留现有资料；旧备份不要求素材字段", async () => {
    const backup = JSON.parse(await repository.exportData());
    expect(parseBackup(JSON.stringify(backup)).personas.length).toBeGreaterThan(
      0,
    );
    backup.data.personas[0].mediaLibrary = [
      item(0, "data:image/png;base64,invalid"),
    ];
    await expect(
      repository.importData(JSON.stringify(backup)),
    ).rejects.toThrow();
    expect((await db.personas.get("persona-stella"))?.name).toBe("Stella");
  });

  const packCases: {
    name: string;
    fields: Partial<Persona>;
    image?: string;
    sticker?: string;
  }[] = [
    {
      name: "旧备份未设置素材包时图片和表情都默认自动跟随",
      fields: {},
      image: CONVERSATION_PET_MEDIA_PACK_ID,
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    },
    { name: "显式空选择继续禁用内置图片与表情", fields: { mediaPackIds: {} } },
    {
      name: "显式自动跟随表情选择",
      fields: { mediaPackIds: { sticker: CONVERSATION_PET_MEDIA_PACK_ID } },
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    },
    {
      name: "显式自动跟随图片选择不会开启未指定的表情",
      fields: { mediaPackIds: { image: CONVERSATION_PET_MEDIA_PACK_ID } },
      image: CONVERSATION_PET_MEDIA_PACK_ID,
    },
    {
      name: "图片与表情都显式自动跟随",
      fields: {
        mediaPackIds: {
          image: CONVERSATION_PET_MEDIA_PACK_ID,
          sticker: CONVERSATION_PET_MEDIA_PACK_ID,
        },
      },
      image: CONVERSATION_PET_MEDIA_PACK_ID,
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    },
    {
      name: "自动图片与固定表情独立保存",
      fields: {
        mediaPackIds: {
          image: CONVERSATION_PET_MEDIA_PACK_ID,
          sticker: "character-crimson-moon",
        },
      },
      image: CONVERSATION_PET_MEDIA_PACK_ID,
      sticker: "character-crimson-moon",
    },
    {
      name: "固定图片与自动表情独立保存",
      fields: {
        mediaPackIds: {
          image: "character-neon-chime",
          sticker: CONVERSATION_PET_MEDIA_PACK_ID,
        },
      },
      image: "character-neon-chime",
      sticker: CONVERSATION_PET_MEDIA_PACK_ID,
    },
    {
      name: "现有图片和表情各自固定角色",
      fields: {
        mediaPackIds: {
          image: "character-neon-chime",
          sticker: "character-crimson-moon",
        },
      },
      image: "character-neon-chime",
      sticker: "character-crimson-moon",
    },
    {
      name: "旧版单角色绑定保持不变",
      fields: { mediaPackId: "character-neon-chime" },
      image: "character-neon-chime",
      sticker: "character-neon-chime",
    },
    {
      name: "显式空选择继续覆盖旧版单角色绑定",
      fields: { mediaPackId: "character-neon-chime", mediaPackIds: {} },
    },
  ];

  it.each(packCases)(
    "完整备份恢复并再次导出：$name",
    async ({ fields, image, sticker }) => {
      await db.personas.update("persona-stella", fields);
      await db.conversations.put({
        id: "pet-stickers-chat",
        kind: "private",
        title: "Stella",
        personaId: "persona-stella",
        chatPetId: "character-snowbell",
        chatPetEnabled: false,
        createdAt: 1,
        lastMessageAt: 1,
      });
      const backup = await repository.exportData();
      const exported = parseBackup(backup).personas.find(
        (persona) => persona.id === "persona-stella",
      )!;
      expect(exported.mediaPackId).toEqual(fields.mediaPackId);
      expect(exported.mediaPackIds).toEqual(fields.mediaPackIds);
      await db.personas.clear();
      await db.conversations.clear();
      await repository.importData(backup);
      const restored = (await db.personas.get("persona-stella"))!;
      const conversation = (await db.conversations.get("pet-stickers-chat"))!;
      expect(restored.mediaPackId).toEqual(fields.mediaPackId);
      expect(restored.mediaPackIds).toEqual(fields.mediaPackIds);
      expect(personaMediaPackChoice(restored, "image")).toBe(image);
      expect(personaMediaPackChoice(restored, "sticker")).toBe(sticker);
      expect(conversation.chatPetEnabled).toBe(false);
      expect(conversation.chatPetId).toBe("character-snowbell");
      expect(personaMediaPackId(restored, "sticker", conversation)).toBe(
        sticker === CONVERSATION_PET_MEDIA_PACK_ID
          ? "character-snowbell"
          : sticker,
      );
      expect(personaMediaPackId(restored, "image", conversation)).toBe(
        image === CONVERSATION_PET_MEDIA_PACK_ID ? "character-snowbell" : image,
      );
      const roundTrip = parseBackup(
        await repository.exportData(),
      ).personas.find((persona) => persona.id === restored.id)!;
      expect(roundTrip.mediaPackId).toEqual(fields.mediaPackId);
      expect(roundTrip.mediaPackIds).toEqual(fields.mediaPackIds);
    },
  );

  it.each([
    {
      name: "旧版共用绑定不能使用自动跟随标记",
      fields: { mediaPackId: CONVERSATION_PET_MEDIA_PACK_ID },
    },
    {
      name: "图片包不能选择无素材的 Pusheen",
      fields: { mediaPackIds: { image: "pusheen" } },
    },
    {
      name: "图片包不能选择未知角色",
      fields: { mediaPackIds: { image: "character-unknown" } },
    },
    {
      name: "表情包不能选择无素材的 Pusheen",
      fields: { mediaPackIds: { sticker: "pusheen" } },
    },
    {
      name: "表情包不能选择未知角色",
      fields: { mediaPackIds: { sticker: "character-unknown" } },
    },
  ])("拒绝错误备份并保留本机显式关闭设置：$name", async ({ fields }) => {
    await db.personas.update("persona-stella", { mediaPackIds: {} });
    const backup = JSON.parse(await repository.exportData());
    const companion = backup.data.personas.find(
      (persona: Persona) => persona.id === "persona-stella",
    );
    Object.assign(companion, fields);
    const corrupted = JSON.stringify(backup);
    expect(() => parseBackup(corrupted)).toThrow();
    await expect(repository.importData(corrupted)).rejects.toThrow();
    const unchanged = (await db.personas.get("persona-stella"))!;
    expect(unchanged.name).toBe("Stella");
    expect(unchanged.mediaPackIds).toEqual({});
    expect(personaMediaPackChoice(unchanged, "sticker")).toBeUndefined();
  });
});
