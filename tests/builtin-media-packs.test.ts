import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "../src/data/db";
import type { Persona, PersonaMedia } from "../src/data/models";
import {
  availablePersonaMedia,
  BUILTIN_MEDIA_CHARACTERS,
  CONVERSATION_PET_MEDIA_PACK_ID,
  loadBuiltinMediaManifest,
  loadBuiltinPersonaMediaImage,
  materializePersonaMedia,
  personaMediaPackId,
  selectAvailablePersonaMedia,
  validateBuiltinMediaManifest,
  type BuiltinMediaManifest,
} from "../src/core/media/builtin-packs";
import { collectPersonaMediaTools } from "../src/core/agent/persona-media-tools";

const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const state = vi.hoisted(() => ({
  status: "anonymous",
  accessToken: "",
  user: undefined,
}));
vi.mock("../src/core/auth/session", () => ({ authState: state }));
vi.mock("../src/core/media/attachments", async (original) => ({
  ...(await original<typeof import("../src/core/media/attachments")>()),
  blobDataUrl: vi.fn(async () => png),
}));
const local: PersonaMedia = {
  id: "local",
  kind: "image",
  name: "海边夜晚",
  tags: ["海边", "夜晚"],
  category: "旅行",
  url: png,
  createdAt: 1,
};
const persona: Persona = {
  id: "pack-partner",
  name: "伙伴",
  avatar: "星",
  description: "",
  systemPrompt: "",
  connectionId: "",
  model: "",
  temperature: 0.7,
  maxOutputTokens: 1024,
  memoryEnabled: true,
  createdAt: 1,
  updatedAt: 1,
};
const conversation = {
  id: "pack-chat",
  kind: "private" as const,
  personaId: persona.id,
  title: "伙伴",
  createdAt: 1,
  lastMessageAt: 1,
};
const manifest: BuiltinMediaManifest = {
  version: 1,
  packs: [
    {
      id: "character-neon-chime",
      name: "霓音",
      items: [
        {
          id: "beach",
          kind: "image",
          name: "海边夜晚",
          tags: ["海边", "夜晚"],
          category: "旅行",
          url: "/media-packs/character-neon-chime/images/beach.webp",
        },
        {
          id: "hug",
          kind: "sticker",
          name: "抱抱",
          tags: ["拥抱", "安慰"],
          category: "情绪",
          url: "/media-packs/character-neon-chime/stickers/hug.webp",
        },
      ],
    },
    {
      id: "character-snowbell",
      name: "雪铃",
      items: [
        {
          id: "hug",
          kind: "sticker",
          name: "抱抱",
          tags: ["拥抱", "安慰"],
          category: "情绪",
          url: "/media-packs/character-snowbell/stickers/hug.webp",
        },
      ],
    },
  ],
  groups: [
    {
      id: "beach-friends",
      kind: "image",
      name: "海边夜晚合照",
      category: "旅行",
      tags: ["海边", "夜晚", "聚会", "大家", "合照", "一起开黑"],
      participantIds: ["character-neon-chime", "character-snowbell"],
      url: "/media-packs/groups/images/beach-friends.webp",
    },
  ],
};
const imageResponse = () => ({
  ok: true,
  headers: new Headers({ "content-type": "image/png" }),
  blob: async () =>
    new NodeBlob([Buffer.from(png.split(",")[1]!, "base64")], {
      type: "image/png",
    }),
});
let now = 0;
beforeEach(async () => {
  now += 120_000;
  vi.spyOn(Date, "now").mockReturnValue(now);
  await db.delete();
  await db.open();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.endsWith("manifest.json")
        ? { ok: true, text: async () => JSON.stringify(manifest) }
        : imageResponse(),
    ),
  );
});
afterEach(async () => {
  await db.delete();
  vi.unstubAllGlobals();
});

describe("内置角色包和本机素材共用", () => {
  it("无宠物的自定义角色仅提供该类型所选角色与通用素材，不读取内置目录", async () => {
    const items = await availablePersonaMedia({
      ...persona,
      mediaPackIds: { image: "custom:绯英", sticker: "custom:蓝猫" },
      mediaLibrary: [
        local,
        { ...local, id: "own-image", characterId: "custom:绯英" },
        { ...local, id: "other-image", characterId: "custom:蓝猫" },
        {
          ...local,
          id: "own-sticker",
          kind: "sticker",
          characterId: "custom:蓝猫",
        },
        {
          ...local,
          id: "other-sticker",
          kind: "sticker",
          characterId: "custom:绯英",
        },
        { ...local, id: "builtin-local", characterId: "character-neon-chime" },
      ],
    });
    expect(items.map((item) => item.id)).toEqual([
      "local",
      "own-image",
      "own-sticker",
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("手动角色与宠物跟随均筛选本机角色，关闭角色时仅提供通用素材", async () => {
    const configured = {
      ...persona,
      mediaLibrary: [
        local,
        { ...local, id: "tide", characterId: "character-neon-chime" },
        { ...local, id: "snow", characterId: "character-snowbell" },
      ],
    };
    for (const mediaPackIds of [
      { image: "character-neon-chime" },
      { image: CONVERSATION_PET_MEDIA_PACK_ID },
    ]) {
      const available = await availablePersonaMedia(
        { ...configured, mediaPackIds },
        undefined,
        { ...conversation, chatPetId: "character-neon-chime" },
      );
      expect(
        available.filter((item) => !item.builtinPackId).map((item) => item.id),
      ).toEqual(["local", "tide"]);
    }
    const disabled = await availablePersonaMedia({
      ...configured,
      mediaPackIds: {},
    });
    expect(disabled.map((item) => item.id)).toEqual(["local"]);
  });
  it("列出二十五个男女人物而不包含胖吉猫，并限制素材到当前角色目录", () => {
    expect(BUILTIN_MEDIA_CHARACTERS).toHaveLength(24);
    expect(
      BUILTIN_MEDIA_CHARACTERS.some(
        (item) => item.id === ("pusheen" as string),
      ),
    ).toBe(false);
    expect(validateBuiltinMediaManifest(manifest)).toEqual(manifest);
    for (const url of [
      "https://example.com/a.png",
      "/media-packs/character-snowbell/images/a.png",
      "/media-packs/character-neon-chime/images/../a.png",
      "/media-packs/character-neon-chime/images/a.svg",
    ]) {
      const invalid = structuredClone(manifest);
      invalid.packs[0]!.items[0]!.url = url;
      expect(() => validateBuiltinMediaManifest(invalid)).toThrow();
    }
  });
  it("裁切更新可使用内容版本刷新缓存，拒绝额外查询参数", () => {
    const versioned = structuredClone(manifest);
    const item = versioned.packs[0]!.items[0]!;
    const original = item.url;
    item.url = original + "?v=abcdef012345";
    expect(validateBuiltinMediaManifest(versioned)).toEqual(versioned);
    for (const suffix of [
      "?v=bad",
      "?v=abcdef012345&next=evil",
      "?v=../outside",
      "#fragment",
    ]) {
      item.url = original + suffix;
      expect(() => validateBuiltinMediaManifest(versioned)).toThrow();
    }
  });
  it("管理员发布目录沿用一分钟缓存，手动刷新立即拉取最新结果", async () => {
    await loadBuiltinMediaManifest();
    await loadBuiltinMediaManifest();
    expect(fetch).toHaveBeenCalledTimes(1);
    const updated = structuredClone(manifest);
    updated.packs[0]!.items.push({
      id: "admin-34d33eb5-0ba8-4c63-8678-07998ca7a72e",
      kind: "image",
      name: "管理员新增海边",
      category: "旅行",
      tags: ["海边"],
      url: "/media-packs/character-neon-chime/images/admin-34d33eb5-0ba8-4c63-8678-07998ca7a72e.webp?v=abcdef123456",
    });
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify(updated),
    } as Response);
    expect(await loadBuiltinMediaManifest(undefined, { force: true })).toEqual(
      updated,
    );
    const items = await availablePersonaMedia({
      ...persona,
      mediaPackId: "character-neon-chime",
    });
    expect(items.some((item) => item.name === "管理员新增海边")).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("拒绝重复标签与素材类型不符的路径，避免展示后发送失败", () => {
    for (const patch of [{ tags: ["海边", "海边"] }, { kind: "sticker" }]) {
      const invalid = structuredClone(manifest);
      Object.assign(invalid.packs[0]!.items[0]!, patch);
      expect(() => validateBuiltinMediaManifest(invalid)).toThrow("条目");
    }
    const invalidGroup = structuredClone(manifest);
    invalidGroup.groups![0]!.tags = ["聚会", "聚会"];
    expect(() => validateBuiltinMediaManifest(invalidGroup)).toThrow("集体");
  });
  it("同一伙伴可为图片和表情分别选择角色，读取目录不会下载整包", async () => {
    const configured = {
      ...persona,
      mediaLibrary: [local],
      mediaPackIds: {
        image: "character-neon-chime",
        sticker: "character-snowbell",
      },
    };
    const items = await availablePersonaMedia(configured);
    expect(items.map((item) => item.id)).toEqual([
      "local",
      "builtin:character-neon-chime:beach",
      "builtin:character-snowbell:hug",
      "builtin:character-neon-chime:groups:beach-friends",
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      personaMediaPackId(
        {
          ...configured,
          mediaPackId: "character-crystal-cat",
          mediaPackIds: {},
        },
        "image",
      ),
    ).toBeUndefined();
    expect(
      personaMediaPackId(
        { ...persona, mediaPackId: "character-neon-chime" },
        "image",
      ),
    ).toBe("character-neon-chime");
  });
  it("集体素材可选，严格校验参与角色、唯一 ID 和共享图片目录", () => {
    expect(
      validateBuiltinMediaManifest({ ...manifest, groups: undefined }),
    ).toBeDefined();
    for (const patch of [
      { kind: "sticker" },
      { id: "../beach-friends" },
      { url: "https://example.com/group.webp" },
      { url: "/media-packs/groups/images/another.webp" },
      { url: "/media-packs/groups/stickers/beach-friends.webp" },
      { url: "/media-packs/groups/images/beach-friends.png" },
      { participantIds: [] },
      { participantIds: ["character-neon-chime"] },
      { participantIds: ["character-neon-chime", "unknown-role"] },
      { participantIds: ["character-neon-chime", "character-neon-chime"] },
      { createdAt: -1 },
    ]) {
      expect(() =>
        validateBuiltinMediaManifest({
          ...manifest,
          groups: [{ ...manifest.groups![0]!, ...patch }],
        }),
      ).toThrow();
    }
    expect(() =>
      validateBuiltinMediaManifest({ ...manifest, groups: {} }),
    ).toThrow();
    expect(() =>
      validateBuiltinMediaManifest({
        ...manifest,
        groups: [manifest.groups![0], manifest.groups![0]],
      }),
    ).toThrow();
    expect(() =>
      validateBuiltinMediaManifest({
        ...manifest,
        groups: Array.from({ length: 401 }, () => manifest.groups![0]),
      }),
    ).toThrow();
  });
  it("集体图片允许后台不可变替换地址，仍拒绝任意文件、错误版本和跨目录地址", async () => {
    const hash = "a".repeat(64);
    const path = `/media-packs/groups/images/override-${hash}.png?v=${hash.slice(0, 12)}`;
    const updated = structuredClone(manifest);
    updated.groups![0]!.url = path;
    expect(validateBuiltinMediaManifest(updated)).toEqual(updated);
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify(updated),
    } as Response);
    const items = await availablePersonaMedia({
      ...persona,
      mediaPackId: "character-neon-chime",
    });
    const group = items.find((item) =>
      item.builtinPackId?.endsWith(":groups"),
    )!;
    expect(group.url).toContain(path);
    expect((await materializePersonaMedia(group)).url).toBe(png);
    for (const invalidPath of [
      path.replace("?v=" + hash.slice(0, 12), ""),
      path.replace("?v=" + hash.slice(0, 12), "?v=" + "b".repeat(12)),
      path.replace("/groups/", "/character-neon-chime/"),
      path.replace(".png", ".svg"),
      path.replace("override-", "another-"),
    ]) {
      const invalid = structuredClone(updated);
      invalid.groups![0]!.url = invalidPath;
      expect(() => validateBuiltinMediaManifest(invalid)).toThrow("集体");
      await expect(
        materializePersonaMedia({
          ...group,
          url:
            group.url.slice(0, group.url.indexOf("/media-packs/")) +
            invalidPath,
        }),
      ).rejects.toThrow("地址");
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("集体场景只随参与的图片角色提供，表情角色不授予集体图片", async () => {
    for (const mediaPackIds of [
      { image: "character-crystal-cat", sticker: "character-neon-chime" },
      { sticker: "character-neon-chime" },
    ]) {
      const items = await availablePersonaMedia({ ...persona, mediaPackIds });
      expect(
        items.some((item) => item.builtinPackId?.endsWith(":groups")),
      ).toBe(false);
    }
    const items = await availablePersonaMedia({
      ...persona,
      mediaPackIds: { image: "character-snowbell" },
    });
    expect(items).toEqual([
      expect.objectContaining({
        id: "builtin:character-snowbell:groups:beach-friends",
        builtinPackId: "character-snowbell:groups",
      }),
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("个人话题绝不自动选择集体场景，明确集体活动才可匹配", async () => {
    const items = await availablePersonaMedia({
      ...persona,
      mediaPackId: "character-neon-chime",
    });
    const groups = items.filter((item) =>
      item.builtinPackId?.endsWith(":groups"),
    );
    for (const query of [
      "海边夜晚",
      "我在海边夜晚旅行",
      "陪我一起看海",
      "今天自己开黑",
    ]) {
      expect(
        selectAvailablePersonaMedia(groups, query, "image"),
      ).toBeUndefined();
      expect(
        selectAvailablePersonaMedia(
          items,
          query,
          "image",
        )?.builtinPackId?.endsWith(":groups"),
      ).not.toBe(true);
    }
    for (const query of [
      "大家在海边夜晚",
      "伙伴们海边夜晚",
      "海边夜晚聚会",
      "海边合照",
      "今晚一起开黑",
    ]) {
      expect(selectAvailablePersonaMedia(groups, query, "image")?.id).toBe(
        groups[0]!.id,
      );
    }
    const tiedLocal = {
      ...groups[0]!,
      id: "local-group",
      builtinPackId: undefined,
      participantIds: undefined,
    };
    expect(
      selectAvailablePersonaMedia(
        [tiedLocal, ...groups],
        "大家在海边夜晚",
        "image",
      )?.id,
    ).toBe("local-group");
    expect(
      selectAvailablePersonaMedia(items, "大家在海边夜晚", "sticker"),
    ).toBeUndefined();
  });
  it("集体素材保留当前图片角色标记，下载前拒绝路径和参与者伪造", async () => {
    const items = await availablePersonaMedia({
      ...persona,
      mediaPackId: "character-neon-chime",
    });
    const group = items.find((item) =>
      item.builtinPackId?.endsWith(":groups"),
    )!;
    const result = await materializePersonaMedia(group);
    expect(result.url).toBe(png);
    expect(result).not.toHaveProperty("participantIds");
    expect(result).not.toHaveProperty("builtinPackId");
    for (const patch of [
      { url: "/media-packs/character-neon-chime/images/beach-friends.webp" },
      { url: "/media-packs/groups/images/another.webp" },
      { builtinPackId: "character-crystal-cat:groups" },
      { participantIds: ["character-snowbell", "character-crystal-cat"] },
      { id: "builtin:character-neon-chime:groups:../beach-friends" },
      { kind: "sticker" as const },
    ]) {
      await expect(
        materializePersonaMedia({ ...group, ...patch }),
      ).rejects.toThrow();
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("按真实话题选材，相关度相同时本机优先，近期使用会轮换，无匹配不配图", async () => {
    const items = await availablePersonaMedia({
      ...persona,
      mediaLibrary: [local],
      mediaPackId: "character-neon-chime",
    });
    expect(selectAvailablePersonaMedia(items, "海边夜晚", "image")?.id).toBe(
      "local",
    );
    expect(
      selectAvailablePersonaMedia(items, "海边夜晚", "image", ["local"])
        ?.builtinPackId,
    ).toBe("character-neon-chime");
    expect(
      selectAvailablePersonaMedia(items, "请看这个数学问题", "image"),
    ).toBeUndefined();
    expect(
      selectAvailablePersonaMedia(items, "拥抱安慰", "sticker")?.kind,
    ).toBe("sticker");
  });
  it("下载的素材经过字节校验并转换为真实附件，跨角色和伪图片被拒绝", async () => {
    const items = await availablePersonaMedia({
      ...persona,
      mediaPackId: "character-neon-chime",
    });
    const first = items[0]!;
    const materialized = await materializePersonaMedia(first);
    expect(materialized.url).toBe(png);
    expect(materialized).not.toHaveProperty("builtinPackId");
    expect(fetch).toHaveBeenCalledTimes(2);
    await expect(
      materializePersonaMedia({
        ...first,
        url: "/media-packs/character-snowbell/images/beach.png",
      }),
    ).rejects.toThrow("地址");
    vi.mocked(fetch).mockResolvedValueOnce({
      ...imageResponse(),
      blob: async () => new NodeBlob(["not-an-image"], { type: "image/png" }),
    } as unknown as Response);
    expect((await materializePersonaMedia(first)).url).toBe(png);
    expect(fetch).toHaveBeenCalledTimes(2);
    await db.builtin_media_cache.where("kind").equals("image").delete();
    await expect(materializePersonaMedia(first)).rejects.toThrow("有效图片");
  });
  it("预览与AI复用本机图片，重新打开数据库及离线时无需重新拉整库", async () => {
    const library = await availablePersonaMedia({
      ...persona,
      mediaPackId: "character-neon-chime",
    });
    const item = library[0]!;
    expect((await loadBuiltinPersonaMediaImage(item)).url).toBe(png);
    expect(fetch).toHaveBeenCalledTimes(2);
    db.close();
    await db.open();
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    expect(await loadBuiltinMediaManifest()).toEqual(manifest);
    expect((await materializePersonaMedia(item)).url).toBe(png);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it("内置目录离线时，本机素材仍可读取和发送", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    expect(
      await availablePersonaMedia({
        ...persona,
        mediaLibrary: [local],
        mediaPackId: "character-neon-chime",
      }),
    ).toEqual([local]);
    expect(await materializePersonaMedia(local)).toEqual(local);
  });
  it("聊天按标签自动选材，避免近期重复，无匹配只返回状态", async () => {
    const configured = {
      ...persona,
      mediaLibrary: [local],
      mediaPackId: "character-neon-chime",
    };
    await db.personas.put(configured);
    const [tool] = await collectPersonaMediaTools(
      configured,
      conversation,
      new AbortController().signal,
    );
    expect(tool!.definition.description).toContain("tags");
    const first = await tool!.execute(
      { query: "海边夜晚", kind: "image" },
      new AbortController().signal,
    );
    expect(first.images).toHaveLength(1);
    expect(JSON.parse(first.content).sent[0].id).toBe("local");
    const next = await tool!.execute(
      { query: "海边夜晚", kind: "image" },
      new AbortController().signal,
    );
    expect(JSON.parse(next.content).sent[0].id).toBe(
      "builtin:character-neon-chime:beach",
    );
    const missing = await tool!.execute(
      { query: "数学问题", kind: "image" },
      new AbortController().signal,
    );
    expect(missing.images).toBeUndefined();
    expect(JSON.parse(missing.content).reason).toBe("no_matching_media");
  });
  it("聊天仅在明确集体语境提供合照，指定 ID 也不能绕过个人话题限制", async () => {
    const configured = { ...persona, mediaPackId: "character-neon-chime" };
    await db.personas.put(configured);
    const [personalTool] = await collectPersonaMediaTools(
      configured,
      conversation,
      new AbortController().signal,
      "海边夜晚",
    );
    expect(personalTool!.definition.description).not.toContain("beach-friends");
    const personal = await personalTool!.execute(
      { query: "海边夜晚", kind: "image" },
      new AbortController().signal,
    );
    expect(JSON.parse(personal.content).sent[0].id).toBe(
      "builtin:character-neon-chime:beach",
    );
    await expect(
      personalTool!.execute(
        { media_ids: ["builtin:character-neon-chime:groups:beach-friends"] },
        new AbortController().signal,
      ),
    ).rejects.toThrow("当前伙伴");
    await expect(
      personalTool!.execute(
        {
          media_ids: ["builtin:character-neon-chime:groups:beach-friends"],
          query: "大家在海边夜晚聚会",
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow("当前伙伴");
    const personalQuery = await personalTool!.execute(
      { query: "大家在海边夜晚聚会", kind: "image" },
      new AbortController().signal,
    );
    expect(
      JSON.parse(personalQuery.content).sent.every(
        (item: { id: string }) => !item.id.includes(":groups:"),
      ),
    ).toBe(true);
    const [groupTool] = await collectPersonaMediaTools(
      configured,
      conversation,
      new AbortController().signal,
      "大家在海边夜晚聚会",
    );
    expect(groupTool!.definition.description).toContain("beach-friends");
    await expect(
      groupTool!.execute(
        {
          media_ids: ["builtin:character-neon-chime:groups:beach-friends"],
          query: "个人海边夜晚",
        },
        new AbortController().signal,
      ),
    ).rejects.toThrow("当前伙伴");
    const gathering = await groupTool!.execute(
      { query: "大家在海边夜晚聚会", kind: "image" },
      new AbortController().signal,
    );
    expect(JSON.parse(gathering.content).sent[0].id).toBe(
      "builtin:character-neon-chime:groups:beach-friends",
    );
    expect(gathering.images).toHaveLength(1);
  });
  it("满额本机素材只发送有界摘要，但仍可查询未出现在摘要里的图片", async () => {
    const full = Array.from({ length: 200 }, (_, index) => ({
      ...local,
      id: "image-" + index,
      name: index === 199 ? "极光旅行" : "其他素材",
    }));
    const configured = { ...persona, mediaLibrary: full };
    await db.personas.put(configured);
    const [tool] = await collectPersonaMediaTools(
      configured,
      conversation,
      new AbortController().signal,
    );
    expect(tool!.definition.description.length).toBeLessThan(20_000);
    expect(tool!.definition.description).not.toContain("image-199");
    const result = await tool!.execute(
      { query: "极光旅行", kind: "image" },
      new AbortController().signal,
    );
    expect(JSON.parse(result.content).sent[0].id).toBe("image-199");
  });
  it("素材下载期间切换角色会拒绝旧角色结果", async () => {
    const configured = { ...persona, mediaPackId: "character-neon-chime" };
    await db.personas.put(configured);
    const [tool] = await collectPersonaMediaTools(
      configured,
      conversation,
      new AbortController().signal,
    );
    let resolve!: (value: Response) => void;
    let entered!: () => void;
    const started = new Promise<void>((ready) => {
      entered = ready;
    });
    vi.mocked(fetch).mockImplementationOnce(async () => {
      entered();
      return new Promise<Response>((done) => {
        resolve = done;
      });
    });
    const result = tool!.execute(
      { media_ids: ["builtin:character-neon-chime:beach"] },
      new AbortController().signal,
    );
    await started;
    await db.personas.update(persona.id, { mediaPackId: "character-snowbell" });
    resolve(imageResponse() as unknown as Response);
    await expect(result).rejects.toThrow("伙伴素材已变化");
    expect(
      await db.settings.get("persona-media:recent:v1:" + persona.id),
    ).toBeUndefined();
  });

  it("未手选时图片和表情跟随当前会话宠物，集体图按图片角色参与分配，同一伙伴的会话互不覆盖", async () => {
    const first = {
      ...conversation,
      chatPetId: "character-neon-chime" as const,
    };
    const second = {
      ...conversation,
      id: "second-pet-chat",
      chatPetId: "character-snowbell" as const,
    };
    await db.personas.put(persona);
    await db.conversations.bulkPut([first, second]);
    expect(
      (await availablePersonaMedia(persona, undefined, first)).map(
        (item) => item.id,
      ),
    ).toEqual([
      "builtin:character-neon-chime:beach",
      "builtin:character-neon-chime:hug",
      "builtin:character-neon-chime:groups:beach-friends",
    ]);
    expect(
      (await availablePersonaMedia(persona, undefined, second)).map(
        (item) => item.id,
      ),
    ).toEqual([
      "builtin:character-snowbell:hug",
      "builtin:character-snowbell:groups:beach-friends",
    ]);
    const [tool] = await collectPersonaMediaTools(
      persona,
      first,
      new AbortController().signal,
    );
    expect(tool!.definition.description).toContain(
      "builtin:character-neon-chime:hug",
    );
    expect(tool!.definition.description).not.toContain(
      "builtin:character-snowbell",
    );
    const result = await tool!.execute(
      { query: "拥抱安慰", kind: "sticker" },
      new AbortController().signal,
    );
    expect(JSON.parse(result.content).sent[0].id).toBe(
      "builtin:character-neon-chime:hug",
    );
    expect(result.images).toHaveLength(1);
    expect((await db.personas.get(persona.id))?.mediaPackIds).toBeUndefined();
  });

  it("显式不关联不加载目录，手选表情不受宠物切换影响", async () => {
    const pet = { ...conversation, chatPetId: "character-neon-chime" as const };
    expect(
      await collectPersonaMediaTools(
        { ...persona, mediaPackIds: {} },
        pet,
        new AbortController().signal,
      ),
    ).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    const configured = {
      ...persona,
      mediaPackIds: { sticker: "character-snowbell" },
    };
    await db.personas.put(configured);
    await db.conversations.put(pet);
    const [tool] = await collectPersonaMediaTools(
      configured,
      pet,
      new AbortController().signal,
    );
    await db.conversations.update(pet.id, {
      chatPetId: "character-crystal-cat",
    });
    const result = await tool!.execute(
      { query: "拥抱安慰", kind: "sticker" },
      new AbortController().signal,
    );
    expect(JSON.parse(result.content).sent[0].id).toBe(
      "builtin:character-snowbell:hug",
    );
    await expect(
      tool!.validateMedia?.(new AbortController().signal),
    ).resolves.toBeUndefined();
  });

  it.each(["changed", "deleted"])(
    "自动模式执行前会话 %s 则拒绝旧宠物表情",
    async (action) => {
      const pet = {
        ...conversation,
        chatPetId: "character-neon-chime" as const,
      };
      await db.personas.put(persona);
      await db.conversations.put(pet);
      const [tool] = await collectPersonaMediaTools(
        persona,
        pet,
        new AbortController().signal,
      );
      if (action === "deleted") await db.conversations.delete(pet.id);
      else
        await db.conversations.update(pet.id, {
          chatPetId: "character-snowbell",
        });
      await expect(
        tool!.execute(
          { query: "拥抱安慰", kind: "sticker" },
          new AbortController().signal,
        ),
      ).rejects.toThrow("伙伴素材已变化");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(
        await db.settings.get("persona-media:recent:v1:" + persona.id),
      ).toBeUndefined();
    },
  );

  it("自动表情下载期间切换宠物，不返回旧角色附件或更新近期记录", async () => {
    const pet = { ...conversation, chatPetId: "character-neon-chime" as const };
    await db.personas.put(persona);
    await db.conversations.put(pet);
    const [tool] = await collectPersonaMediaTools(
      persona,
      pet,
      new AbortController().signal,
    );
    let release!: (value: Response) => void;
    let entered!: () => void;
    const started = new Promise<void>((ready) => {
      entered = ready;
    });
    vi.mocked(fetch).mockImplementationOnce(async () => {
      entered();
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    });
    const result = tool!.execute(
      { media_ids: ["builtin:character-neon-chime:hug"] },
      new AbortController().signal,
    );
    await started;
    await db.conversations.update(pet.id, { chatPetId: "character-snowbell" });
    release(imageResponse() as unknown as Response);
    await expect(result).rejects.toThrow("伙伴素材已变化");
    expect(
      await db.settings.get("persona-media:recent:v1:" + persona.id),
    ).toBeUndefined();
  });

  it("自动关联仍优先同等相关的本机表情，本机结果不锁定宠物角色", async () => {
    const pet = { ...conversation, chatPetId: "character-neon-chime" as const };
    const configured = {
      ...persona,
      mediaLibrary: [
        {
          ...local,
          kind: "sticker" as const,
          name: "抱抱",
          tags: ["拥抱", "安慰"],
          category: "情绪",
        },
      ],
    };
    await db.personas.put(configured);
    await db.conversations.put(pet);
    const [tool] = await collectPersonaMediaTools(
      configured,
      pet,
      new AbortController().signal,
    );
    const result = await tool!.execute(
      { query: "拥抱安慰", kind: "sticker" },
      new AbortController().signal,
    );
    expect(JSON.parse(result.content).sent[0].id).toBe("local");
    await db.conversations.update(pet.id, { chatPetId: "character-snowbell" });
    await expect(
      tool!.validateMedia?.(new AbortController().signal),
    ).resolves.toBeUndefined();
  });

  const automaticImageCases = [
    {
      name: "个人图片",
      id: "builtin:character-neon-chime:beach",
      context: "海边夜晚",
    },
    {
      name: "集体图片",
      id: "builtin:character-neon-chime:groups:beach-friends",
      context: "大家在海边夜晚聚会",
    },
  ];

  it.each(automaticImageCases)(
    "自动$name执行前切换宠物会拒绝旧角色，图片自动模式不依赖自动表情",
    async ({ id, context }) => {
      const configured = {
        ...persona,
        mediaPackIds: { image: CONVERSATION_PET_MEDIA_PACK_ID },
      };
      const pet = {
        ...conversation,
        chatPetId: "character-neon-chime" as const,
      };
      await db.personas.put(configured);
      await db.conversations.put(pet);
      const [tool] = await collectPersonaMediaTools(
        configured,
        pet,
        new AbortController().signal,
        context,
      );
      await db.conversations.update(pet.id, {
        chatPetId: "character-snowbell",
      });
      await expect(
        tool!.execute({ media_ids: [id] }, new AbortController().signal),
      ).rejects.toThrow("伙伴素材已变化");
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(
        await db.settings.get("persona-media:recent:v1:" + persona.id),
      ).toBeUndefined();
    },
  );

  it.each(automaticImageCases)(
    "自动$name下载期间切换宠物不会返回旧角色附件或写入近期记录",
    async ({ id, context }) => {
      const configured = {
        ...persona,
        mediaPackIds: { image: CONVERSATION_PET_MEDIA_PACK_ID },
      };
      const pet = {
        ...conversation,
        chatPetId: "character-neon-chime" as const,
      };
      await db.personas.put(configured);
      await db.conversations.put(pet);
      const [tool] = await collectPersonaMediaTools(
        configured,
        pet,
        new AbortController().signal,
        context,
      );
      let release!: (value: Response) => void;
      let entered!: () => void;
      const started = new Promise<void>((ready) => {
        entered = ready;
      });
      vi.mocked(fetch).mockImplementationOnce(async () => {
        entered();
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      });
      const result = tool!.execute(
        { media_ids: [id] },
        new AbortController().signal,
      );
      await started;
      await db.conversations.update(pet.id, {
        chatPetId: "character-snowbell",
      });
      release(imageResponse() as unknown as Response);
      await expect(result).rejects.toThrow("伙伴素材已变化");
      expect(
        await db.settings.get("persona-media:recent:v1:" + persona.id),
      ).toBeUndefined();
    },
  );

  it.each(automaticImageCases)(
    "自动$name工具完成后仍在最终提交前验证宠物角色",
    async ({ id, context }) => {
      const configured = {
        ...persona,
        mediaPackIds: { image: CONVERSATION_PET_MEDIA_PACK_ID },
      };
      const pet = {
        ...conversation,
        chatPetId: "character-neon-chime" as const,
      };
      await db.personas.put(configured);
      await db.conversations.put(pet);
      const [tool] = await collectPersonaMediaTools(
        configured,
        pet,
        new AbortController().signal,
        context,
      );
      const result = await tool!.execute(
        { media_ids: [id] },
        new AbortController().signal,
      );
      expect(result.images).toHaveLength(1);
      expect(tool!.validateMedia).toBeTypeOf("function");
      await expect(
        tool!.validateMedia!(new AbortController().signal),
      ).resolves.toBeUndefined();
      await db.conversations.update(pet.id, {
        chatPetId: "character-snowbell",
      });
      await expect(
        tool!.validateMedia!(new AbortController().signal),
      ).rejects.toThrow("伙伴素材已变化");
    },
  );

  it("显式手选图片不受宠物切换影响，也不触发自动图片的最终守卫", async () => {
    const configured = {
      ...persona,
      mediaPackIds: { image: "character-neon-chime" },
    };
    const pet = { ...conversation, chatPetId: "character-neon-chime" as const };
    await db.personas.put(configured);
    await db.conversations.put(pet);
    const [tool] = await collectPersonaMediaTools(
      configured,
      pet,
      new AbortController().signal,
    );
    await db.conversations.update(pet.id, { chatPetId: "character-snowbell" });
    const result = await tool!.execute(
      { query: "海边夜晚", kind: "image" },
      new AbortController().signal,
    );
    expect(JSON.parse(result.content).sent[0].id).toBe(
      "builtin:character-neon-chime:beach",
    );
    await expect(
      tool!.validateMedia!(new AbortController().signal),
    ).resolves.toBeUndefined();
  });

  it("自动图片与本机图片同等相关时本机优先，本机结果不锁定会话宠物", async () => {
    const configured = {
      ...persona,
      mediaPackIds: { image: CONVERSATION_PET_MEDIA_PACK_ID },
      mediaLibrary: [local],
    };
    const pet = { ...conversation, chatPetId: "character-neon-chime" as const };
    await db.personas.put(configured);
    await db.conversations.put(pet);
    const [tool] = await collectPersonaMediaTools(
      configured,
      pet,
      new AbortController().signal,
    );
    const result = await tool!.execute(
      { query: "海边夜晚", kind: "image" },
      new AbortController().signal,
    );
    expect(JSON.parse(result.content).sent[0].id).toBe("local");
    await db.conversations.update(pet.id, { chatPetId: "character-snowbell" });
    await expect(
      tool!.validateMedia!(new AbortController().signal),
    ).resolves.toBeUndefined();
  });
});
