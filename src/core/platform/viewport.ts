import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";

export function installKeyboardViewport(): () => void {
  const root = document.documentElement;
  const viewport = window.visualViewport;
  const nativeListeners: Promise<PluginListenerHandle | undefined>[] = [];
  let disposed = false;
  let nativeOpen = false;
  let frame = 0;
  let lastHeight = 0;
  let lastOpen: boolean | undefined;
  const resetDocumentScroll = () => {
    // Only the app's inner panels scroll. WebView focus/IME transitions can
    // otherwise leave a document offset behind after the keyboard closes.
    if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
    for (const element of [document.documentElement, document.body]) {
      if (element.scrollTop) element.scrollTop = 0;
      if (element.scrollLeft) element.scrollLeft = 0;
    }
  };
  const update = () => {
    frame = 0;
    if (disposed) return;
    resetDocumentScroll();
    // Native adjustResize and visualViewport already exclude the keyboard.
    // Subtracting the keyboard height again would leave an empty gap.
    const height = Math.round(
      Math.min(window.innerHeight, viewport?.height || window.innerHeight),
    );
    if (height <= 0) return;
    const editing = document.activeElement?.matches(
      "input,textarea,[contenteditable='true']",
    );
    const open = nativeOpen || !!(editing && window.innerHeight - height > 100);
    if (height === lastHeight && open === lastOpen) return;
    lastHeight = height;
    lastOpen = open;
    root.style.setProperty("--app-height", `${height}px`);
    root.dataset.keyboard = open ? "open" : "closed";
    window.dispatchEvent(
      new CustomEvent("stellatalk:keyboard", { detail: { height, open } }),
    );
  };
  const scheduleUpdate = () => {
    if (!disposed && !frame) frame = requestAnimationFrame(update);
  };
  update();
  window.addEventListener("resize", scheduleUpdate);
  window.addEventListener("scroll", scheduleUpdate, { passive: true });
  viewport?.addEventListener("resize", scheduleUpdate);
  viewport?.addEventListener("scroll", scheduleUpdate);
  window.addEventListener("pageshow", scheduleUpdate);
  document.addEventListener("focusin", scheduleUpdate);
  document.addEventListener("focusout", scheduleUpdate);
  if (Capacitor.isNativePlatform()) {
    nativeListeners.push(
      Keyboard.addListener("keyboardDidShow", () => {
        nativeOpen = true;
        scheduleUpdate();
      }).catch(() => undefined),
      Keyboard.addListener("keyboardDidHide", () => {
        nativeOpen = false;
        scheduleUpdate();
      }).catch(() => undefined),
    );
  }
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", scheduleUpdate);
    window.removeEventListener("scroll", scheduleUpdate);
    viewport?.removeEventListener("resize", scheduleUpdate);
    viewport?.removeEventListener("scroll", scheduleUpdate);
    window.removeEventListener("pageshow", scheduleUpdate);
    document.removeEventListener("focusin", scheduleUpdate);
    document.removeEventListener("focusout", scheduleUpdate);
    root.style.removeProperty("--app-height");
    delete root.dataset.keyboard;
    for (const listener of nativeListeners)
      void listener.then((handle) => handle?.remove()).catch(() => {});
  };
}
