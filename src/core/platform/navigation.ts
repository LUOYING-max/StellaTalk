import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import type { RouteLocationNormalizedLoaded, Router } from "vue-router";
import { settingsParentPath } from "./settings-navigation";

function visible(element: HTMLElement) {
  if (element.closest(".onboarding-guide.is-editing")) return false;
  if (element.closest('[hidden],[aria-hidden="true"]')) return false;
  const style = getComputedStyle(element);
  return (
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    element.getClientRects().length > 0
  );
}

function dismissOverlay() {
  const dialogs = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"],[role="alertdialog"],[aria-modal="true"]',
    ),
  ].filter(visible);
  const dialog = dialogs.at(-1);
  const combobox = [
    ...(dialog ?? document).querySelectorAll<HTMLButtonElement>(
      'button[role="combobox"][aria-expanded="true"]',
    ),
  ]
    .filter(visible)
    .at(-1);
  if (combobox) {
    combobox.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Escape",
        code: "Escape",
        bubbles: true,
        cancelable: true,
      }),
    );
    return true;
  }
  if (dialog) {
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
    // A non-dismissible or transitioning dialog must still consume Back.
    return true;
  }

  const menu = [
    ...document.querySelectorAll<HTMLButtonElement>(
      '.more-menu > button[aria-expanded="true"],.theme-control > button[aria-expanded="true"]',
    ),
  ].find(visible);
  if (menu) {
    menu.click();
    return true;
  }

  const details = [
    ...document.querySelectorAll<HTMLDetailsElement>(
      '.emoji-menu[open],details[open][data-overlay],details[open][role="menu"]',
    ),
  ].find(visible);
  if (details) {
    details.open = false;
    details.querySelector<HTMLElement>("summary")?.focus();
    return true;
  }
  return false;
}

function parentPath(route: RouteLocationNormalizedLoaded): string {
  const settingsParent = settingsParentPath(route);
  if (settingsParent) return settingsParent;
  const chat =
    /^\/chats\/([^/]+)\/(?:info|stickers\/(?:system|mine|packs))$/.exec(
      route.path,
    );
  if (chat) return `/chats/${chat[1]}`;
  if (/^\/tasks\/[^/]+\/edit$/.test(route.path)) return "/tasks";
  if (/^\/spaces\/[^/]+\/edit$/.test(route.path))
    return route.query?.from === "spaces" ? "/spaces" : "/chats?panel=contacts";
  if (route.path === "/spaces") return "/chats?panel=contacts";
  if (
    /^\/moments\/[^/]+$/.test(route.path) ||
    /^\/personas\/[^/]+$/.test(route.path)
  )
    return "/moments";
  if (route.path === "/settings/data") return "/chats?profile=1";
  if (route.path === "/proactive") {
    const id = route.query?.conversation;
    return typeof id === "string" && id
      ? `/chats/${encodeURIComponent(id)}/info`
      : "/tasks";
  }
  if (
    route.path === "/tasks" ||
    (route.path.startsWith("/settings/") &&
      !["/settings/data", "/settings/computer"].includes(route.path))
  )
    return "/settings/data";
  return "/chats";
}

/** UI and native Back share internal history and a parent for direct links. */
export async function navigateBack(router: Router): Promise<void> {
  if (dismissOverlay()) return;
  const route = router.currentRoute.value;
  const previous = router.options.history.state.back;
  if (
    route.path === "/settings/personas" &&
    (route.query.editor === "personality" || route.query.editor === "memory")
  ) {
    const query = { ...route.query };
    delete query.editor;
    delete query.draft;
    const parent = { path: route.path, query, hash: route.hash };
    if (previous === router.resolve(parent).fullPath) router.back();
    else await router.replace(parent);
    return;
  }
  const parent = parentPath(route);
  const settingsSubpage = settingsParentPath(route) !== undefined;
  const sameChatPanel = /^\/chats\/[^/]+\/(?:info|stickers\/)/.test(route.path);
  const rootTab = route.path === "/chats";
  const validHistory =
    typeof previous === "string" &&
    previous.startsWith("/") &&
    !previous.startsWith("//") &&
    previous.split(/[?#]/)[0] !== "/login" &&
    previous !== route.fullPath &&
    (previous !== route.path || (settingsSubpage && previous === parent));
  if (
    validHistory &&
    (!(sameChatPanel || settingsSubpage) || previous === parent) &&
    !rootTab
  )
    router.back();
  else if ((route.fullPath || route.path) !== parent)
    await router.replace(parent);
}

export function installAndroidBackNavigation(
  router: Router,
  notify: (message: string) => void = () => {},
): () => void {
  if (Capacitor.getPlatform() !== "android") return () => {};
  let disposed = false;
  let handling = false;
  let exitRequestedAt: number | undefined;
  let exitRoute = "";
  const resetExit = () => {
    exitRequestedAt = undefined;
    exitRoute = "";
  };
  const removeRouteListener = router.afterEach?.(resetExit);
  async function handleBack() {
    if (dismissOverlay()) {
      resetExit();
      return;
    }
    const route = router.currentRoute.value;
    const current = route.fullPath || route.path;
    const atRoot =
      route.path === "/login" ||
      (route.path === "/chats" && route.query?.panel !== "contacts");
    if (!atRoot) {
      resetExit();
      await navigateBack(router);
      return;
    }
    const now = Date.now();
    if (
      exitRequestedAt !== undefined &&
      exitRoute === current &&
      now - exitRequestedAt < 2000
    ) {
      resetExit();
      await App.exitApp();
    } else {
      exitRequestedAt = now;
      exitRoute = current;
      notify("再按一次退出");
    }
  }
  const listener = App.addListener("backButton", () => {
    if (disposed || handling) return;
    handling = true;
    void handleBack()
      .catch((error: unknown) => {
        console.warn("Android back navigation failed", error);
      })
      .finally(() => {
        handling = false;
      });
  }).catch((error: unknown) => {
    console.warn("Android back listener could not be registered", error);
  });

  return () => {
    if (disposed) return;
    disposed = true;
    resetExit();
    removeRouteListener?.();
    void listener
      .then((handle) => handle?.remove())
      .catch((error: unknown) => {
        console.warn("Android back listener could not be removed", error);
      });
  };
}
