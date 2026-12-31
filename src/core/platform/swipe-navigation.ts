import type { Router } from "vue-router";

import { settingsParentPath } from "./settings-navigation";

const mainPages = [
  "/chats",
  "/chats?panel=contacts",
  "/settings/computer",
  "/moments",
] as const;
const ignore =
  "button:not(.contact-row),a:not(.recent-main),input,textarea,select,label,summary,[contenteditable],[role='slider'],pre,code,canvas,[data-swipe-ignore]";
function mainPageIndex(path: string, panel: unknown) {
  if (path === "/chats") return panel === "contacts" ? 1 : 0;
  if (path === "/settings/computer") return 2;
  return path === "/moments" ? 3 : -1;
}
function sampleTime(event: PointerEvent) {
  return Number.isFinite(event.timeStamp) && event.timeStamp >= 0
    ? event.timeStamp
    : Date.now();
}

export interface SwipeDestination {
  direction: "left" | "right";
  path?: string;
  profile?: boolean;
}
interface Options {
  router: Router;
  blocked: () => boolean;
  openProfile: () => void;
  width?: () => number;
  drag?: (offset: number, destination?: SwipeDestination) => void;
  settle?: (
    offset: number,
    duration: number,
    destination?: SwipeDestination,
  ) => Promise<void>;
  reset?: () => void;
  navigated?: (direction: "left" | "right") => void | Promise<void>;
}

/** Lock once, track the finger, then settle by distance or a recent flick. */
export function createSwipeNavigation(options: Options) {
  let gesture:
    | {
        pointer: number;
        x: number;
        y: number;
        route: string;
        width: number;
        locked: boolean;
        offset: number;
        destination?: SwipeDestination;
        samples: { x: number; at: number }[];
      }
    | undefined;
  let suppressClickUntil = 0;
  let navigation: { commit: boolean; committing?: string } | undefined;
  let revision = 0;
  const mobile = () => window.matchMedia("(max-width: 760px)").matches;
  function cancel() {
    gesture = undefined;
    revision++;
    options.reset?.();
  }
  function destination(dx: number): SwipeDestination | undefined {
    const route = options.router.currentRoute.value;
    const direction = dx < 0 ? "left" : "right";
    const settingsParent = settingsParentPath(route);
    if (settingsParent)
      return direction === "right"
        ? { direction, path: settingsParent }
        : undefined;
    if (/^\/chats\/[^/]+$/.test(route.path))
      return direction === "right" ? { direction, path: "/chats" } : undefined;
    const index = mainPageIndex(route.path, route.query.panel);
    if (index === 0 && direction === "right")
      return { direction, profile: true };
    const path = mainPages[index + (direction === "left" ? 1 : -1)];
    return index >= 0 && path ? { direction, path } : undefined;
  }
  function begin(event: PointerEvent) {
    suppressClickUntil = 0;
    // A committed transition owns its route until it finishes. A return to the
    // current page can be interrupted immediately by the next gesture instead.
    if (navigation?.commit) return;
    navigation = undefined;
    cancel();
    if (
      !mobile() ||
      options.blocked() ||
      event.isPrimary === false ||
      (event.pointerType !== "touch" && event.pointerType !== "pen") ||
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      event.target.closest(ignore) ||
      window.getSelection()?.toString()
    )
      return;
    const route = options.router.currentRoute.value;
    if (
      mainPageIndex(route.path, route.query.panel) < 0 &&
      !/^\/chats\/[^/]+$/.test(route.path) &&
      !settingsParentPath(route)
    )
      return;
    for (
      let node: Element | null = event.target;
      node;
      node = node.parentElement
    ) {
      const overflow = getComputedStyle(node).overflowX;
      if (
        (overflow === "auto" || overflow === "scroll") &&
        node.scrollWidth > node.clientWidth
      )
        return;
    }
    gesture = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      route: route.fullPath,
      width: options.width?.() || window.innerWidth || 390,
      locked: false,
      offset: 0,
      samples: [{ x: event.clientX, at: sampleTime(event) }],
    };
  }
  function move(event: PointerEvent) {
    const start = gesture;
    if (!start || start.pointer !== event.pointerId) return;
    if (
      (!start.locked && options.blocked()) ||
      window.getSelection()?.toString()
    ) {
      cancel();
      return;
    }
    const dx = event.clientX - start.x;
    const dy = Math.abs(event.clientY - start.y);
    if (!start.locked) {
      if (dy >= 9 && dy > Math.abs(dx) * 1.1) {
        cancel();
        return;
      }
      if (Math.abs(dx) < 7 || Math.abs(dx) < dy * 1.2) return;
      start.locked = true;
      suppressClickUntil = Date.now() + 450;
      try {
        if (event.currentTarget instanceof HTMLElement)
          event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        /* Older WebViews can still finish through bubbling events. */
      }
    }
    const at = sampleTime(event);
    start.samples.push({ x: event.clientX, at });
    while (start.samples.length > 2 && start.samples[1]!.at < at - 100)
      start.samples.shift();
    start.destination = destination(dx);
    start.offset = start.destination
      ? Math.max(-start.width, Math.min(start.width, dx))
      : (dx * 0.2) / (1 + Math.abs(dx) / start.width);
    options.drag?.(start.offset, start.destination);
    if (event.cancelable) event.preventDefault();
  }
  async function finish(event: PointerEvent) {
    if (!gesture || gesture.pointer !== event.pointerId) return;
    move(event);
    const start = gesture;
    gesture = undefined;
    if (!start) return;
    const run = revision;
    if (
      !mobile() ||
      options.blocked() ||
      options.router.currentRoute.value.fullPath !== start.route ||
      window.getSelection()?.toString()
    ) {
      cancel();
      return;
    }
    if (!start.locked) return;
    suppressClickUntil = Date.now() + 450;
    const dx = event.clientX - start.x;
    const sign = dx < 0 ? -1 : 1;
    const last = start.samples.at(-1)!;
    const first =
      start.samples.find((sample) => sample.at >= last.at - 100) ||
      start.samples[0]!;
    const elapsed = last.at - first.at;
    const velocity = elapsed >= 4 ? (last.x - first.x) / elapsed : 0;
    const previous = start.samples
      .slice(0, -1)
      .reverse()
      .find((sample) => Math.abs(last.x - sample.x) >= 3);
    const releaseElapsed = previous ? last.at - previous.at : 0;
    const releaseVelocity =
      previous && releaseElapsed >= 8
        ? (last.x - previous.x) / releaseElapsed
        : 0;
    const reversing = releaseVelocity * sign < -0.3;
    const threshold = Math.max(52, Math.min(96, start.width * 0.22));
    const commit =
      !!start.destination &&
      !reversing &&
      (Math.abs(dx) >= threshold ||
        (Math.abs(dx) >= 24 && velocity * sign >= 0.45));
    const end = commit ? sign * start.width : 0;
    const remaining = Math.abs(end - start.offset);
    const duration = Math.round(
      Math.max(
        130,
        Math.min(240, 135 + remaining * 0.2 - Math.abs(velocity) * 24),
      ),
    );
    const operation = { commit, committing: undefined as string | undefined };
    navigation = operation;
    try {
      await options.settle?.(end, duration, start.destination);
      if (
        run !== revision ||
        !commit ||
        options.router.currentRoute.value.fullPath !== start.route
      )
        return;
      if (start.destination!.profile) options.openProfile();
      else {
        operation.committing = options.router.resolve(
          start.destination!.path!,
        ).fullPath;
        if (
          settingsParentPath(options.router.currentRoute.value) ===
          start.destination!.path
        )
          await options.router.replace(start.destination!.path!);
        else await options.router.push(start.destination!.path!);
        await options.navigated?.(start.destination!.direction);
      }
    } finally {
      // Resetting the motion resolves its old settle promise. That old finally
      // must not release or erase a newer drag/committed transition.
      if (navigation === operation) {
        navigation = undefined;
        if (run === revision) options.reset?.();
      }
    }
  }
  function routeChanged() {
    if (
      !navigation?.committing ||
      options.router.currentRoute.value.fullPath !== navigation.committing
    )
      cancel();
  }
  function lostCapture(event: PointerEvent) {
    // Touch starts with implicit capture on the pressed child. Moving capture
    // to the shell emits a bubbling lost event for that child, not a cancel.
    if (
      gesture?.pointer === event.pointerId &&
      event.target === event.currentTarget
    )
      cancel();
  }
  function guardClick(event: MouseEvent) {
    if (Date.now() >= suppressClickUntil || event.detail === 0) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClickUntil = 0;
  }
  return { begin, move, finish, cancel, routeChanged, lostCapture, guardClick };
}
