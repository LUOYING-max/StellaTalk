import type { Message } from "../../data/models";
import { activeAccountId, db } from "../../data/db";

type PresentReply = (message: Message, signal: AbortSignal) => Promise<void>;
interface Presenter {
  conversationId: string;
  accountId: string | undefined;
  database: typeof db.messages.db;
  present: PresentReply;
  pending: Set<AbortController>;
}
const presenters = new Set<Presenter>();

/** Only a mounted chat can hold its next turn while its visible bubbles are being sent. */
export function registerReplyPresenter(
  conversationId: string,
  present: PresentReply,
): () => void {
  const presenter: Presenter = {
    conversationId,
    accountId: activeAccountId(),
    database: db.messages.db,
    present,
    pending: new Set(),
  };
  presenters.add(presenter);
  return () => {
    presenters.delete(presenter);
    for (const view of presenter.pending) view.abort();
    presenter.pending.clear();
  };
}

/** History is already committed; cancelling presentation must never rewrite that reply. */
export async function waitForReplyPresentation(
  message: Message,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted || document.hidden) return;
  const presenter = [...presenters]
    .reverse()
    .find(
      (entry) =>
        entry.conversationId === message.conversationId &&
        entry.accountId === activeAccountId() &&
        entry.database === db.messages.db,
    );
  if (!presenter) return;
  const view = new AbortController();
  presenter.pending.add(view);
  const cancel = () => view.abort();
  const verifyAccount = () => {
    if (
      presenter.accountId !== activeAccountId() ||
      presenter.database !== db.messages.db
    )
      view.abort();
  };
  signal.addEventListener("abort", cancel, { once: true });
  window.addEventListener("stellatalk:changed", verifyAccount);
  let finish!: () => void;
  try {
    await Promise.race([
      Promise.resolve().then(() => {
        if (!view.signal.aborted && presenters.has(presenter))
          return presenter.present(message, view.signal);
      }),
      new Promise<void>((resolve) => {
        finish = resolve;
        view.signal.addEventListener("abort", finish, { once: true });
        if (signal.aborted) view.abort();
      }),
    ]);
  } catch {
    // A view failure must not replay a successfully saved response or hold the queue.
  } finally {
    presenter.pending.delete(view);
    signal.removeEventListener("abort", cancel);
    window.removeEventListener("stellatalk:changed", verifyAccount);
    view.signal.removeEventListener("abort", finish);
    view.abort();
  }
}
