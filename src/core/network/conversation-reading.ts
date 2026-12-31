import { activeAccountId } from "../../data/db";

interface ConversationReader {
  conversationId: string;
  accountId: string | undefined;
  isReading: () => boolean;
}

const readers = new Set<ConversationReader>();

/** A mounted chat reports whether its latest messages are actually in view. */
export function registerConversationReader(
  conversationId: string,
  isReading: () => boolean,
): () => void {
  const reader = { conversationId, accountId: activeAccountId(), isReading };
  readers.add(reader);
  return () => readers.delete(reader);
}

export function isConversationBeingRead(conversationId: string): boolean {
  const appRoot = document.getElementById("app");
  if (
    document.hidden ||
    appRoot?.inert ||
    appRoot?.hasAttribute("inert") ||
    document.querySelector('[role="dialog"][aria-modal="true"]')
  )
    return false;
  return [...readers].some(
    (reader) =>
      reader.conversationId === conversationId &&
      reader.accountId === activeAccountId() &&
      reader.isReading(),
  );
}
