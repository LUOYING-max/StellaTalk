import { describe, expect, it } from "vitest";
import type { Conversation, Persona } from "../src/data/models";
import {
  CONVERSATION_PET_MEDIA_PACK_ID,
  isPersonaMediaPackChoice,
  personaMediaPackChoice,
  personaMediaPackId,
  samePersonaMediaPacks,
} from "../src/core/media/pack-selection";

const persona = { id: "partner" } as Persona;
const conversation = {
  kind: "private",
  personaId: persona.id,
  chatPetId: "character-neon-chime",
  chatPetEnabled: false,
} as Conversation;

describe("会话宠物默认关联图片与表情", () => {
  it("未配置图片与表情时分别默认跟随选中的宠物，隐藏宠物不影响关联", () => {
    for (const kind of ["image", "sticker"] as const) {
      expect(personaMediaPackChoice(persona, kind)).toBe(
        CONVERSATION_PET_MEDIA_PACK_ID,
      );
      expect(personaMediaPackId(persona, kind, conversation)).toBe(
        "character-neon-chime",
      );
    }
    expect(persona.mediaPackIds).toBeUndefined();
  });

  it("同一伙伴的两个会话分别跟随各自宠物", () => {
    const other = { ...conversation, chatPetId: "character-snowbell" as const };
    for (const kind of ["image", "sticker"] as const) {
      expect(personaMediaPackId(persona, kind, other)).toBe(
        "character-snowbell",
      );
      expect(personaMediaPackId(persona, kind, conversation)).toBe(
        "character-neon-chime",
      );
    }
  });

  it("显式不关联、手选和旧版绑定优先于默认关联", () => {
    for (const mediaPackIds of [{}, { image: "character-neon-chime" }]) {
      const disabled = { ...persona, mediaPackIds };
      expect(personaMediaPackChoice(disabled, "sticker")).toBeUndefined();
      expect(
        personaMediaPackId(disabled, "sticker", conversation),
      ).toBeUndefined();
    }
    for (const binding of [
      { mediaPackId: "character-snowbell" },
      { mediaPackIds: { sticker: "character-snowbell" } },
    ]) {
      expect(
        personaMediaPackId({ ...persona, ...binding }, "sticker", conversation),
      ).toBe("character-snowbell");
    }
    const restored = {
      ...persona,
      mediaPackIds: { sticker: CONVERSATION_PET_MEDIA_PACK_ID },
    };
    expect(personaMediaPackId(restored, "sticker", conversation)).toBe(
      "character-neon-chime",
    );
    expect(personaMediaPackChoice(restored, "image")).toBeUndefined();
    const autoImage = {
      ...persona,
      mediaPackIds: {
        image: CONVERSATION_PET_MEDIA_PACK_ID,
        sticker: "character-snowbell",
      },
    };
    expect(personaMediaPackId(autoImage, "image", conversation)).toBe(
      "character-neon-chime",
    );
    expect(personaMediaPackId(autoImage, "sticker", conversation)).toBe(
      "character-snowbell",
    );
    for (const binding of [
      { mediaPackId: "character-snowbell" },
      { mediaPackIds: { image: "character-snowbell" } },
    ]) {
      expect(
        personaMediaPackId({ ...persona, ...binding }, "image", conversation),
      ).toBe("character-snowbell");
    }
    expect(
      personaMediaPackChoice({ ...persona, mediaPackIds: {} }, "image"),
    ).toBeUndefined();
  });

  it("无对应角色包、群聊或不匹配伙伴时不猜测关联", () => {
    for (const kind of ["image", "sticker"] as const) {
      expect(personaMediaPackId(persona, kind)).toBeUndefined();
      for (const context of [
        { ...conversation, chatPetId: undefined },
        { ...conversation, chatPetId: "pusheen" as Conversation["chatPetId"] },
        { ...conversation, chatPetId: "unknown" as Conversation["chatPetId"] },
        { ...conversation, kind: "group" as const },
        { ...conversation, personaId: "other" },
      ]) {
        expect(personaMediaPackId(persona, kind, context)).toBeUndefined();
      }
    }
  });

  it("素材状态比较同时检测自动模式和实际宠物角色的变化", () => {
    const explicitAuto = {
      ...persona,
      mediaPackIds: {
        image: CONVERSATION_PET_MEDIA_PACK_ID,
        sticker: CONVERSATION_PET_MEDIA_PACK_ID,
      },
    };
    expect(
      samePersonaMediaPacks(persona, explicitAuto, conversation, conversation),
    ).toBe(true);
    expect(
      samePersonaMediaPacks(persona, { ...persona, mediaPackIds: {} }),
    ).toBe(false);
    expect(
      samePersonaMediaPacks(
        persona,
        {
          ...persona,
          mediaPackIds: { sticker: CONVERSATION_PET_MEDIA_PACK_ID },
        },
        conversation,
        conversation,
      ),
    ).toBe(false);
    expect(
      samePersonaMediaPacks(persona, persona, conversation, {
        ...conversation,
        chatPetId: "character-snowbell",
      }),
    ).toBe(false);
    const manual = {
      ...persona,
      mediaPackIds: { sticker: "character-neon-chime" },
    };
    expect(
      samePersonaMediaPacks(manual, manual, conversation, {
        ...conversation,
        chatPetId: "character-snowbell",
      }),
    ).toBe(true);
    expect(
      samePersonaMediaPacks(persona, manual, conversation, conversation),
    ).toBe(false);
  });

  it("图片和表情都允许自动选项，角色标识仍然严格校验", () => {
    expect(
      isPersonaMediaPackChoice(CONVERSATION_PET_MEDIA_PACK_ID, "sticker"),
    ).toBe(true);
    expect(
      isPersonaMediaPackChoice(CONVERSATION_PET_MEDIA_PACK_ID, "image"),
    ).toBe(true);
    for (const id of [
      "pusheen",
      "character-unknown",
      "../character-neon-chime",
      null,
    ])
      for (const kind of ["image", "sticker"] as const)
        expect(isPersonaMediaPackChoice(id, kind)).toBe(false);
  });
});
