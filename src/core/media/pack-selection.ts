import type { Conversation, Persona, PersonaMedia } from "../../data/models";
import { isConversationPetId } from "../pet/catalog";

export const CONVERSATION_PET_MEDIA_PACK_ID = "conversation-pet";

type MediaConversation = Pick<Conversation, "kind" | "personaId" | "chatPetId">;

export function isPersonaMediaPackChoice(
  value: unknown,
  kind: PersonaMedia["kind"],
): value is string {
  return (
    (kind === "sticker" && value === CONVERSATION_PET_MEDIA_PACK_ID) ||
    (isConversationPetId(value) && value.startsWith("character-"))
  );
}

/** An existing per-kind map (including {}) represents explicit user choices. */
export function personaMediaPackChoice(
  persona: Persona,
  kind: PersonaMedia["kind"],
): string | undefined {
  if (persona.mediaPackIds) return persona.mediaPackIds[kind];
  if (persona.mediaPackId !== undefined) return persona.mediaPackId;
  return kind === "sticker" ? CONVERSATION_PET_MEDIA_PACK_ID : undefined;
}

/** Resolve defaults per conversation without changing a shared persona's choices. */
export function personaMediaPackId(
  persona: Persona,
  kind: PersonaMedia["kind"],
  conversation?: MediaConversation,
): string | undefined {
  const choice = personaMediaPackChoice(persona, kind);
  if (choice !== CONVERSATION_PET_MEDIA_PACK_ID) return choice;
  if (
    kind !== "sticker" ||
    conversation?.kind !== "private" ||
    conversation.personaId !== persona.id
  )
    return undefined;
  // Pet visibility is independent of the selected character and its stickers.
  const petId = conversation.chatPetId;
  return isConversationPetId(petId) && petId.startsWith("character-")
    ? petId
    : undefined;
}

export function samePersonaMediaPacks(
  left: Persona,
  right: Persona,
  leftConversation?: MediaConversation,
  rightConversation?: MediaConversation,
): boolean {
  return (["image", "sticker"] as const).every(
    (kind) =>
      personaMediaPackChoice(left, kind) ===
        personaMediaPackChoice(right, kind) &&
      personaMediaPackId(left, kind, leftConversation) ===
        personaMediaPackId(right, kind, rightConversation),
  );
}
