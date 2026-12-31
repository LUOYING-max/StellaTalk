import { activeAccountId } from "../../data/db";
import { AppError } from "../error";
import { reactive } from "vue";

interface PendingConfirmation {
  accountId: string | undefined;
  respond: (approved: boolean) => void;
}
const pending = reactive(new Map<string, PendingConfirmation>());
const keyFor = (conversationId: string, executionId: string) =>
  JSON.stringify([conversationId, executionId]);

export function isToolConfirmationPending(
  conversationId: string,
  executionId: string,
): boolean {
  return (
    pending.get(keyFor(conversationId, executionId))?.accountId ===
      activeAccountId() && pending.has(keyFor(conversationId, executionId))
  );
}

/** Only the current live operation can be approved; saved cards are never executable. */
export function confirmToolExecution(
  conversationId: string,
  executionId: string,
  approved: boolean,
): boolean {
  const entry = pending.get(keyFor(conversationId, executionId));
  if (!entry || entry.accountId !== activeAccountId()) return false;
  entry.respond(approved === true);
  return true;
}

export function requestToolConfirmation(
  conversationId: string,
  executionId: string,
  signal: AbortSignal,
): Promise<boolean> {
  if (signal.aborted) return Promise.reject(new AppError("CANCELLED"));
  const key = keyFor(conversationId, executionId);
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      pending.delete(key);
    };
    const abort = () => {
      cleanup();
      reject(new AppError("CANCELLED"));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve(false);
    }, 120_000);
    pending.set(key, {
      accountId: activeAccountId(),
      respond: (approved) => {
        cleanup();
        resolve(approved);
      },
    });
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}
