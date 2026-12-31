import { isCoverImage, prepareCover } from "../media/cover";

export interface CustomConversationPet {
  name: string;
  image: string;
  source?: "custom" | "shared";
  catalogId?: string;
  layout?: "single" | "atlas";
}

export const MAX_CUSTOM_PET_IMAGE_LENGTH = 512 * 1024;

export function isCustomConversationPet(
  value: unknown,
): value is CustomConversationPet {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  if (![Object.prototype, null].includes(Object.getPrototypeOf(value)))
    return false;
  const pet = value as Record<string, unknown>;
  return (
    Object.keys(pet).every((key) =>
      ["name", "image", "source", "catalogId", "layout"].includes(key),
    ) &&
    typeof pet.name === "string" &&
    pet.name.trim().length > 0 &&
    pet.name.length <= 60 &&
    typeof pet.image === "string" &&
    pet.image.length <= MAX_CUSTOM_PET_IMAGE_LENGTH &&
    isCoverImage(pet.image) &&
    (pet.source === undefined ||
      pet.source === "custom" ||
      pet.source === "shared") &&
    (pet.catalogId === undefined ||
      (typeof pet.catalogId === "string" &&
        /^[a-zA-Z0-9_-]{1,120}$/.test(pet.catalogId))) &&
    (pet.layout === undefined ||
      pet.layout === "single" ||
      pet.layout === "atlas")
  );
}

/** Preserve transparent edges while storing a bounded, portable static image. */
export async function preparePetImage(file: File): Promise<string> {
  return prepareCover(file, {
    maxLength: MAX_CUSTOM_PET_IMAGE_LENGTH,
    inputTypes: ["image/png", "image/jpeg", "image/webp", "image/gif"],
  });
}
