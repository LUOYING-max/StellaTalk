import { shallowRef } from "vue";

const renamedPets = shallowRef<Record<string, string>>({});
const PET_NAME_CACHE = "stellatalk:builtin-pet-names:v1";

const PET_DEFINITIONS = [
  {
    id: "character-dusk-star",
    gender: "female",
    layout: "atlas",
    name: "暮星",
    spriteUrl: new URL(
      "../../assets/pets/character-dusk-star.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-crystal-cat",
    gender: "female",
    layout: "atlas",
    name: "紫晶",
    spriteUrl: new URL(
      "../../assets/pets/character-crystal-cat.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-frost-dragon",
    gender: "female",
    layout: "atlas",
    name: "霜珑",
    spriteUrl: new URL(
      "../../assets/pets/character-frost-dragon.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-crimson-moon",
    gender: "female",
    layout: "atlas",
    name: "绯月",
    spriteUrl: new URL(
      "../../assets/pets/character-crimson-moon.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-snowbell",
    gender: "female",
    layout: "atlas",
    name: "雪铃",
    spriteUrl: new URL(
      "../../assets/pets/character-snowbell.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-silver-cross",
    gender: "female",
    layout: "atlas",
    name: "银祈",
    spriteUrl: new URL(
      "../../assets/pets/character-silver-cross.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-jade-rose",
    gender: "female",
    layout: "atlas",
    name: "青蔷",
    spriteUrl: new URL(
      "../../assets/pets/character-jade-rose.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-amber-bloom",
    gender: "female",
    layout: "atlas",
    name: "琥珀",
    spriteUrl: new URL(
      "../../assets/pets/character-amber-bloom.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-ruby-hood",
    gender: "female",
    layout: "atlas",
    name: "赤璃",
    spriteUrl: new URL(
      "../../assets/pets/character-ruby-hood.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-maple-witch",
    gender: "female",
    layout: "atlas",
    name: "枫绒",
    spriteUrl: new URL(
      "../../assets/pets/character-maple-witch.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-neon-chime",
    gender: "female",
    layout: "atlas",
    name: "霓音",
    spriteUrl: new URL(
      "../../assets/pets/character-neon-chime.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-violet-aria",
    gender: "female",
    layout: "atlas",
    name: "绮梦",
    spriteUrl: new URL(
      "../../assets/pets/character-violet-aria.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-midnight-paw",
    gender: "female",
    layout: "atlas",
    name: "夜绒",
    spriteUrl: new URL(
      "../../assets/pets/character-midnight-paw.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-jiangshu",
    name: "江述",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-jiangshu-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-luzhi",
    name: "陆执",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-luzhi-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-xieguanlan",
    name: "谢观澜",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-xieguanlan-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-knight",
    name: "圣骑士",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-knight-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-mage",
    name: "大法师",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL("../../assets/pets/male-mage-atlas.png", import.meta.url)
      .href,
  },
  {
    id: "character-demonlord",
    name: "魔王",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-demonlord-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-dragknight",
    name: "龙骑士",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-dragknight-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-elfprince",
    name: "精灵王子",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-elfprince-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-priest",
    name: "神官",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-priest-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-assassin",
    name: "刺客",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL(
      "../../assets/pets/male-assassin-atlas.png",
      import.meta.url,
    ).href,
  },
  {
    id: "character-king",
    name: "国王",
    gender: "male",
    layout: "atlas",
    spriteUrl: new URL("../../assets/pets/male-king-atlas.png", import.meta.url)
      .href,
  },
] as const;

export const CONVERSATION_PETS = PET_DEFINITIONS.map((pet) => ({
  ...pet,
  get name(): string {
    return renamedPets.value[pet.id] ?? pet.name;
  },
}));

/** Public display metadata only: preserve built-in IDs, sprites and saved chats. */
export function setBuiltinPetNames(names: Record<string, string>) {
  const valid: Record<string, string> = {};
  for (const pet of PET_DEFINITIONS) {
    const name = names[pet.id];
    if (typeof name === "string" && name.trim() && name.length <= 60)
      valid[pet.id] = name;
  }
  renamedPets.value = valid;
  try {
    localStorage.setItem(PET_NAME_CACHE, JSON.stringify(valid));
  } catch {
    /* Display metadata can remain in memory when storage is unavailable. */
  }
}

try {
  const cached: unknown = JSON.parse(
    localStorage.getItem(PET_NAME_CACHE) || "{}",
  );
  if (cached && typeof cached === "object" && !Array.isArray(cached))
    setBuiltinPetNames(cached as Record<string, string>);
} catch {
  /* Built-in names remain available offline even with a corrupt cache. */
}

export type ConversationPetId = (typeof CONVERSATION_PETS)[number]["id"];
export const DEFAULT_CONVERSATION_PET_ID: ConversationPetId =
  "character-dusk-star";

/** Read old conversations/backups without exposing retired choices again. */
export function isRetiredConversationPetId(value: unknown): boolean {
  return (
    typeof value === "string" &&
    ["pusheen", "character-tide-maid", "boba", "boxcat", "byte-bunny", "scoop", "nukey"].includes(value)
  );
}

export function isConversationPetId(
  value: unknown,
): value is ConversationPetId {
  return CONVERSATION_PETS.some((pet) => pet.id === value);
}

export function getConversationPet(value?: unknown) {
  return (
    CONVERSATION_PETS.find((pet) => pet.id === value) ?? CONVERSATION_PETS[0]!
  );
}
