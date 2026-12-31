import type { LocationQueryRaw, Router } from "vue-router";
import type { Conversation } from "../../data/models";

/** Accept only an existing record's own screens, never an arbitrary URL. */
export function personaEditorReturnPath(
  personaId: string,
  query: LocationQueryRaw,
  conversations: readonly Conversation[],
): string | undefined {
  const profile = `/personas/${encodeURIComponent(personaId)}`;
  if (query.returnTo === profile) return profile;
  const conversation = conversations.find(
    (item) =>
      item.kind === "private" &&
      item.personaId === personaId &&
      (query.conversation === item.id ||
        query.returnTo === `/chats/${encodeURIComponent(item.id)}/info`),
  );
  return conversation
    ? `/chats/${encodeURIComponent(conversation.id)}/info`
    : undefined;
}

export function spaceEditorReturnPath(
  spaceId: string,
  query: LocationQueryRaw,
  conversations: readonly Conversation[],
): string {
  const conversation = conversations.find(
    (item) =>
      item.kind === "group" &&
      item.spaceId === spaceId &&
      query.returnTo === `/chats/${encodeURIComponent(item.id)}/info`,
  );
  return conversation
    ? `/chats/${encodeURIComponent(conversation.id)}/info`
    : query.from === "contacts"
      ? "/chats?panel=contacts"
      : "/spaces";
}

/** Avoid putting the editor back into history after a successful save. */
export async function returnFromEditor(router: Router, path: string) {
  if (router.options.history.state.back === path) router.back();
  else await router.replace(path);
}
