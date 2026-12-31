// Keep the chat integration contract while pets use only their base sprites.
export type PetActivity = "idle" | "typing" | "thinking";
export interface PetSignal {
  kind: "sent" | "received" | "error";
  sequence: number;
}
