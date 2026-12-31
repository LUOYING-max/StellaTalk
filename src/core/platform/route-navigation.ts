import { nextTick } from "vue";
import {
  loadRouteLocation,
  type RouteLocationNormalized,
  type Router,
} from "vue-router";

/** Warm only the link being approached; importing a page never mounts it. */
export function installRouteNavigation(
  router: Router,
  content: () => HTMLElement | undefined,
) {
  const pending = new Map<string, Promise<void>>();
  const positions = new Map<string, { top: number; left: number }>();
  let disposed = false;
  const sameScreen = (
    to: RouteLocationNormalized,
    from: RouteLocationNormalized,
  ) =>
    to.path === from.path &&
    (to.path !== "/settings/data" ||
      String(to.query.section ?? "") === String(from.query.section ?? ""));

  function warmLink(event: Event) {
    if (!(event.target instanceof Element)) return;
    const link = event.target.closest<HTMLAnchorElement>("a[href]");
    if (
      !link ||
      !link.closest(".app-shell") ||
      link.hasAttribute("download") ||
      (link.target && link.target !== "_self") ||
      link.rel.split(/\s+/).includes("external")
    )
      return;
    const url = new URL(link.href, window.location.href);
    if (url.origin !== window.location.origin) return;
    const base = router.options.history.base.replace(/\/$/, "");
    const path = url.hash.startsWith("#/")
      ? url.hash.slice(1)
      : `${base && url.pathname.startsWith(`${base}/`) ? url.pathname.slice(base.length) : url.pathname}${url.search}${url.hash}`;
    const route = router.resolve(path);
    if (
      !route.matched.length ||
      route.matched.every((record) => record.redirect)
    )
      return;
    const key = route.matched.map((record) => record.path).join("|");
    if (pending.has(key)) return;
    const loading = loadRouteLocation(route)
      .then(() => {})
      .catch(() => {
        // A failed speculative import must not prevent a normal click retry.
        pending.delete(key);
      });
    pending.set(key, loading);
  }

  const removeBefore = router.beforeEach((to, from) => {
    if (sameScreen(to, from)) return;
    const element = content();
    if (!element) return;
    positions.delete(from.fullPath);
    positions.set(from.fullPath, {
      top: element.scrollTop,
      left: element.scrollLeft,
    });
    if (positions.size > 40) positions.delete(positions.keys().next().value!);
  });
  const removeAfter = router.afterEach(async (to, from, failure) => {
    if (failure || sameScreen(to, from)) return;
    await nextTick();
    if (disposed || router.currentRoute.value.fullPath !== to.fullPath) return;
    const element = content();
    if (!element) return;
    // Pages scroll inside this flex container, not the window controlled by
    // router.scrollBehavior. Restore a visited screen, start a new one at top.
    const position = positions.get(to.fullPath);
    element.scrollTop = position?.top ?? 0;
    element.scrollLeft = position?.left ?? 0;
  });

  for (const name of ["pointerover", "pointerdown", "focusin"])
    document.addEventListener(name, warmLink, { passive: true });
  return () => {
    disposed = true;
    removeBefore();
    removeAfter();
    for (const name of ["pointerover", "pointerdown", "focusin"])
      document.removeEventListener(name, warmLink);
    pending.clear();
    positions.clear();
  };
}
