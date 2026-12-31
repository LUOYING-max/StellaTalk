import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import type { RouteLocationNormalizedLoaded, Router } from "vue-router";

export function isAdminFeedbackConversation(
  route: Pick<RouteLocationNormalizedLoaded, "path" | "query">,
) {
  return (
    route.path === "/feedback" &&
    typeof route.query.thread === "string" &&
    !!route.query.thread
  );
}

function visible(element: HTMLElement) {
  if (element.closest('[hidden],[aria-hidden="true"]')) return false;
  const style = getComputedStyle(element);
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    element.getClientRects().length > 0
  );
}

function currentDialog() {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"],[role="alertdialog"],[aria-modal="true"]',
    ),
  ]
    .filter(visible)
    .at(-1);
}

function dismissDialog() {
  const dialog = currentDialog();
  if (!dialog) return false;
  const imageClose = dialog.querySelector<HTMLButtonElement>(
    'button[aria-label="关闭图片预览"]',
  );
  if (imageClose) imageClose.click();
  else {
    const active = document.activeElement;
    const target = active && dialog.contains(active) ? active : dialog;
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
  }
  return true;
}

const pendingBack = new WeakMap<Router, Promise<boolean>>();

/** The inbox is the parent even for direct links and switches between threads. */
export function navigateAdminFeedbackBack(router: Router): Promise<boolean> {
  const pending = pendingBack.get(router);
  if (pending) return pending;
  if (!isAdminFeedbackConversation(router.currentRoute.value))
    return Promise.resolve(false);
  if (dismissDialog()) return Promise.resolve(true);
  const operation = Promise.resolve()
    .then(async () => {
      if (!isAdminFeedbackConversation(router.currentRoute.value)) return false;
      if (router.options.history.state.back === "/feedback") {
        await new Promise<void>((resolve, reject) => {
          const clear = () => {
            removeAfter();
            removeError();
          };
          const removeAfter = router.afterEach((_to, _from, failure) => {
            clear();
            if (failure) reject(failure);
            else resolve();
          });
          const removeError = router.onError((error) => {
            clear();
            reject(error);
          });
          router.back();
        });
      } else await router.replace("/feedback");
      return true;
    })
    .finally(() => {
      if (pendingBack.get(router) === operation) pendingBack.delete(router);
    });
  pendingBack.set(router, operation);
  return operation;
}

/** Keep native Back and touch gestures scoped to an open feedback conversation. */
export function installAdminFeedbackNavigation(
  router: Router,
  host: HTMLElement,
) {
  let disposed = false;
  let nativeActive = false;
  let nativeRevision = 0;
  let removeNative: (() => Promise<void>) | undefined;
  const originalTouchAction = host.style.touchAction || "";
  let gesture:
    | { pointer: number; x: number; y: number; route: string; locked: boolean }
    | undefined;
  let movedElement: HTMLElement | undefined;
  let originalTransform = "";
  let originalWillChange = "";
  let suppressClickUntil = 0;
  const mobile = () => window.matchMedia("(max-width: 760px)").matches;
  const ignored =
    "button,a,input,textarea,select,label,summary,[contenteditable],[role='slider'],pre,code,canvas,[data-swipe-ignore]";

  function resetGesture() {
    gesture = undefined;
    if (movedElement) {
      movedElement.style.transform = originalTransform;
      movedElement.style.willChange = originalWillChange;
      movedElement = undefined;
    }
  }

  function goBack() {
    void navigateAdminFeedbackBack(router).catch((error) => {
      console.warn("Admin feedback back navigation failed", error);
    });
  }

  function syncRoute() {
    resetGesture();
    const conversation = isAdminFeedbackConversation(router.currentRoute.value);
    host.style.touchAction = conversation
      ? "pan-y pinch-zoom"
      : originalTouchAction;
    const next = Capacitor.getPlatform() === "android" && conversation;
    if (next === nativeActive) return;
    nativeActive = next;
    const current = ++nativeRevision;
    void removeNative?.().catch((error) =>
      console.warn("Admin feedback back listener removal failed", error),
    );
    removeNative = undefined;
    if (!next) return;
    void App.addListener("backButton", () => {
      if (
        !disposed &&
        nativeRevision === current &&
        isAdminFeedbackConversation(router.currentRoute.value)
      )
        goBack();
    })
      .then((handle) => {
        if (disposed || nativeRevision !== current) return handle.remove();
        removeNative = () => handle.remove();
      })
      .catch((error) => {
        console.warn("Admin feedback back listener registration failed", error);
      });
  }

  function begin(event: PointerEvent) {
    suppressClickUntil = 0;
    resetGesture();
    if (
      !mobile() ||
      !isAdminFeedbackConversation(router.currentRoute.value) ||
      pendingBack.has(router) ||
      currentDialog() ||
      event.isPrimary === false ||
      !["touch", "pen"].includes(event.pointerType) ||
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      event.target.closest(ignored) ||
      window.getSelection()?.toString()
    )
      return;
    for (
      let element: Element | null = event.target;
      element;
      element = element.parentElement
    ) {
      if (
        ["auto", "scroll"].includes(getComputedStyle(element).overflowX) &&
        element.scrollWidth > element.clientWidth
      )
        return;
    }
    gesture = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      route: router.currentRoute.value.fullPath,
      locked: false,
    };
  }

  function move(event: PointerEvent) {
    const start = gesture;
    if (!start || start.pointer !== event.pointerId) return;
    if (
      router.currentRoute.value.fullPath !== start.route ||
      currentDialog() ||
      window.getSelection()?.toString()
    ) {
      resetGesture();
      return;
    }
    const dx = event.clientX - start.x,
      dy = Math.abs(event.clientY - start.y);
    if (!start.locked) {
      if ((dy >= 9 && dy > Math.abs(dx) * 1.1) || dx < -9) {
        resetGesture();
        return;
      }
      if (dx < 7 || dx < dy * 1.2) return;
      start.locked = true;
      try {
        host.setPointerCapture?.(event.pointerId);
      } catch {
        /* Older WebViews still bubble events. */
      }
      movedElement =
        host.querySelector<HTMLElement>(".feedback-conversation") ?? undefined;
      originalTransform = movedElement?.style.transform ?? "";
      originalWillChange = movedElement?.style.willChange ?? "";
    }
    suppressClickUntil = Date.now() + 450;
    if (movedElement) {
      movedElement.style.transform = `translate3d(${Math.max(0, Math.min(window.innerWidth, dx))}px, 0, 0)`;
      movedElement.style.willChange = "transform";
    }
    if (event.cancelable) event.preventDefault();
  }

  function finish(event: PointerEvent) {
    if (!gesture || gesture.pointer !== event.pointerId) return;
    move(event);
    const start = gesture;
    resetGesture();
    if (
      !start?.locked ||
      !mobile() ||
      currentDialog() ||
      router.currentRoute.value.fullPath !== start.route
    )
      return;
    const threshold = Math.max(52, Math.min(96, window.innerWidth * 0.22));
    if (event.clientX - start.x >= threshold) goBack();
  }

  function guardClick(event: MouseEvent) {
    if (event.detail === 0 || Date.now() >= suppressClickUntil) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClickUntil = 0;
  }

  function lostCapture(event: PointerEvent) {
    if (gesture?.pointer === event.pointerId && event.target === host)
      resetGesture();
  }

  host.addEventListener("pointerdown", begin);
  host.addEventListener("pointermove", move, { passive: false });
  host.addEventListener("pointerup", finish);
  host.addEventListener("pointercancel", resetGesture);
  host.addEventListener("lostpointercapture", lostCapture);
  host.addEventListener("click", guardClick, true);
  const removeRoute = router.afterEach(syncRoute);
  syncRoute();
  return () => {
    if (disposed) return;
    disposed = true;
    nativeRevision++;
    resetGesture();
    removeRoute();
    host.style.touchAction = originalTouchAction;
    host.removeEventListener("pointerdown", begin);
    host.removeEventListener("pointermove", move);
    host.removeEventListener("pointerup", finish);
    host.removeEventListener("pointercancel", resetGesture);
    host.removeEventListener("lostpointercapture", lostCapture);
    host.removeEventListener("click", guardClick, true);
    void removeNative?.().catch((error) =>
      console.warn("Admin feedback back listener removal failed", error),
    );
    removeNative = undefined;
  };
}
