import type { Persona } from "../../data/models";
import { authState } from "../../core/auth/session";
import { saveCloudPersonaMcpSelection } from "../../core/account/private-vault";

export interface McpSelectionSave {
  tools: string[];
  promise: Promise<Persona>;
  superseded?: boolean;
}

// Requests belong to the account/partner, not a mounted editor. Closing or
// navigating away must not cancel a selection the user already authorized.
const pending = new Map<string, McpSelectionSave>();
const key = (id: string) =>
  `${authState.user?.id || ""}:${authState.accessToken || ""}:${id}`;

export function pendingMcpSelection(id: string): McpSelectionSave | undefined {
  return pending.get(key(id));
}

export function saveMcpSelection(
  id: string,
  tools: readonly string[],
): McpSelectionSave {
  const scopeKey = key(id);
  const previous = pending.get(scopeKey);
  if (previous) previous.superseded = true;
  const entry = {
    tools: [...tools],
    promise: saveCloudPersonaMcpSelection(id, tools),
  };
  pending.set(scopeKey, entry);
  void entry.promise
    .finally(() => {
      if (pending.get(scopeKey) === entry) pending.delete(scopeKey);
    })
    .catch(() => {});
  return entry;
}
