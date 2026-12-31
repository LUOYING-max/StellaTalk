import { describe, expect, it } from "vitest";
import {
  createMediaCharacterId,
  isMediaCharacterId,
  mediaCharacterName,
} from "../src/core/media/characters";
import { isPersonaMediaLibrary } from "../src/core/media/persona-library";
import {
  isPersonaMediaPackChoice,
  personaMediaPackId,
} from "../src/core/media/pack-selection";
import type { Persona, PersonaMedia } from "../src/data/models";

const media: PersonaMedia = {
  id: "photo",
  name: "开心",
  kind: "image",
  createdAt: 1,
  url: "data:image/png;base64,iVBORw0KGgo=",
};

describe("本机素材角色分类", () => {
  it("自定义角色可独立用于图片与表情，无需会话或宠物，并与同名内置角色合并", () => {
    const id = createMediaCharacterId("  绯英  ");
    expect(id).toBe("custom:绯英");
    expect(mediaCharacterName(id)).toBe("绯英");
    expect(mediaCharacterName()).toBe("通用素材");
    expect(createMediaCharacterId("霓音")).toBe("character-neon-chime");
    for (const kind of ["image", "sticker"] as const) {
      expect(isPersonaMediaPackChoice(id, kind)).toBe(true);
      expect(
        personaMediaPackId(
          { id: "partner", mediaPackIds: { [kind]: id } } as Persona,
          kind,
        ),
      ).toBe(id);
    }
    expect(createMediaCharacterId("E\u0301toile")).toBe("custom:Étoile");
  });

  it.each([
    "",
    " ",
    "通用素材",
    "全部角色",
    "角\n色",
    "\u200B角色",
    "角".repeat(41),
  ])("拒绝无效角色名称：%j", (name) => {
    expect(() => createMediaCharacterId(name)).toThrow();
  });

  it("分类是独立元数据，旧素材与情绪标签保留，非法角色不会进入存储", () => {
    const id = createMediaCharacterId("绯英");
    expect(isPersonaMediaLibrary([media])).toBe(true);
    expect(
      isPersonaMediaLibrary([
        { ...media, characterId: id, category: "日常", tags: ["开心"] },
      ]),
    ).toBe(true);
    for (const characterId of [
      "pusheen",
      "unknown",
      "character-unknown",
      "custom:",
      "custom: x",
      "custom:x\n",
      null,
      42,
    ]) {
      expect(isMediaCharacterId(characterId)).toBe(false);
      expect(isPersonaMediaLibrary([{ ...media, characterId }])).toBe(false);
    }
    expect(
      isPersonaMediaLibrary([{ ...media, characterId: "character-neon-chime" }]),
    ).toBe(true);
  });
});
