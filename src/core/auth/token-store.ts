import { Capacitor } from "@capacitor/core";
import { nativeCredentials as nativeStore } from "../platform/secure-credentials";

/**
 * Account tokens live in the Android Keystore-backed credential store on native
 * builds, so reopening the app keeps the login. Browsers deliberately keep the
 * token in sessionStorage instead of localStorage: it survives navigation within
 * the tab but not a browser restart, which limits exposure to XSS.
 */
const NATIVE_REF = "account:session:token:v1";
const WEB_KEY = "stellatalk:auth:session:v1";

function webStorage(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.sessionStorage;
  } catch {
    // Storage can be unavailable when the embedding page blocks third-party state.
    return undefined;
  }
}

export async function readStoredAccessToken(): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      return (await nativeStore.get({ ref: NATIVE_REF })).value || null;
    } catch {
      return null;
    }
  }
  return webStorage()?.getItem(WEB_KEY) ?? null;
}

export async function storeAccessToken(accessToken: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await nativeStore.set({ ref: NATIVE_REF, value: accessToken });
    return;
  }
  webStorage()?.setItem(WEB_KEY, accessToken);
}

export async function clearStoredAccessToken(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await nativeStore.remove({ ref: NATIVE_REF });
    } catch {
      // A missing native record already means there is no token to restore.
    }
  }
  try {
    webStorage()?.removeItem(WEB_KEY);
  } catch {
    // The in-memory session is still cleared by the caller.
  }
}
