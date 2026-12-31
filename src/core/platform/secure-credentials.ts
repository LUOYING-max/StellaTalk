import { registerPlugin } from "@capacitor/core";

/** Android Keystore-backed storage shared by API keys and the account token. */
export interface SecureCredentialsPlugin {
  set(options: { ref: string; value: string }): Promise<void>;
  get(options: { ref: string }): Promise<{ value?: string }>;
  remove(options: { ref: string }): Promise<void>;
  clear(): Promise<void>;
}

export const nativeCredentials =
  registerPlugin<SecureCredentialsPlugin>("SecureCredentials");
