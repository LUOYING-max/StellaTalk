import type { PersonaMedia } from "../../data/models";
import { CONVERSATION_PETS } from "../pet/catalog";

const CUSTOM_PREFIX = "custom:";
export const MAX_MEDIA_CHARACTER_NAME = 40;

export function isCustomMediaCharacterId(
  value: unknown,
): value is `custom:${string}` {
  if (typeof value !== "string" || !value.startsWith(CUSTOM_PREFIX))
    return false;
  const name = value.slice(CUSTOM_PREFIX.length);
  return (
    name.length > 0 &&
    name.length <= MAX_MEDIA_CHARACTER_NAME &&
    name === name.trim() &&
    !["通用素材", "全部角色"].includes(name) &&
    !/[\p{Cc}\p{Cf}]/u.test(name)
  );
}

export function isMediaCharacterId(value: unknown): value is string {
  return (
    isCustomMediaCharacterId(value) ||
    CONVERSATION_PETS.some((item) => item.id === value)
  );
}

export function mediaCharacterName(id?: string): string {
  if (isCustomMediaCharacterId(id)) return id.slice(CUSTOM_PREFIX.length);
  return CONVERSATION_PETS.find((item) => item.id === id)?.name ?? "通用素材";
}

export function createMediaCharacterId(value: string): string {
  const name = value.trim().normalize("NFC");
  const builtin = CONVERSATION_PETS.find(
    (item) => item.name === name,
  );
  if (builtin) return builtin.id;
  const id = CUSTOM_PREFIX + name;
  if (!isCustomMediaCharacterId(id) || ["通用素材", "全部角色"].includes(name))
    throw new Error(
      `请输入 1–${MAX_MEDIA_CHARACTER_NAME} 字的角色名称，且不要使用“通用素材”或“全部角色”。`,
    );
  return id;
}

/** Old uploads remain general-purpose; assigned images require the chosen role. */
export function mediaMatchesCharacter(
  item: Pick<PersonaMedia, "characterId">,
  selectedId?: string,
): boolean {
  return !item.characterId || item.characterId === selectedId;
}
