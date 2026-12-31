import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";

let nativeActive: boolean | undefined;
let visibilityRevision = 0;

/** The native lifecycle is authoritative when a WebView's visibility lags Android. */
export function isApplicationVisible(): boolean {
  if (Capacitor.isNativePlatform() && nativeActive !== undefined)
    return nativeActive;
  return typeof document === "undefined" || !document.hidden;
}

/** A foreground visit invalidates notifications that were awaiting permission. */
export function backgroundNotificationGuard(): () => boolean {
  const revision = visibilityRevision;
  const background = !isApplicationVisible();
  return () =>
    background && revision === visibilityRevision && !isApplicationVisible();
}

export function installApplicationVisibility(): () => void {
  let disposed = false;
  const changed = () => {
    if (isApplicationVisible()) visibilityRevision++;
  };
  document.addEventListener("visibilitychange", changed);
  const native = Capacitor.isNativePlatform();
  if (native) nativeActive = true;
  let nativeRevision = 0;
  const listener = native
    ? App.addListener("appStateChange", ({ isActive }) => {
        if (disposed) return;
        nativeActive = isActive;
        nativeRevision++;
        if (isActive) visibilityRevision++;
      }).catch(() => undefined)
    : undefined;
  if (native)
    void App.getState()
      .then(({ isActive }) => {
        if (!disposed && nativeRevision === 0) nativeActive = isActive;
      })
      .catch(() => {});
  return () => {
    disposed = true;
    visibilityRevision++;
    nativeActive = undefined;
    document.removeEventListener("visibilitychange", changed);
    void listener?.then((handle) => handle?.remove()).catch(() => {});
  };
}
