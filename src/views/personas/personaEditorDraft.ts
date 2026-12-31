import type { Persona } from "../../data/models";

interface PersonaEditorDraft {
  form: Persona;
  originalMemory: string;
  existing: boolean;
  returnPath?: string;
}

// Only the explicit trip from a partner editor to the MCP store uses this
// one-shot handoff. Nothing is committed or written to browser storage.
let pending: { account: string; draft: PersonaEditorDraft } | undefined;

export function rememberPersonaEditorDraft(
  account: string,
  draft: PersonaEditorDraft,
) {
  pending = {
    account,
    draft: JSON.parse(JSON.stringify(draft)) as PersonaEditorDraft,
  };
}

export function takePersonaEditorDraft(
  account: string,
): PersonaEditorDraft | undefined {
  const previous = pending;
  pending = undefined;
  return previous?.account === account ? previous.draft : undefined;
}

export function forgetPersonaEditorDraft() {
  pending = undefined;
}
