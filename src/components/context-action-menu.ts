export type ContextActionId = "copy" | "quote" | "delete" | "retry" | "edit";

export interface ContextAction {
  id: ContextActionId;
  label: string;
  disabled?: boolean;
  danger?: boolean;
}
