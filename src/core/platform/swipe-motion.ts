import type { SwipeDestination } from "./swipe-navigation";

interface Options {
  current: () => HTMLElement | undefined;
  neighbor: () => HTMLElement | undefined;
  width: () => number;
  preview: (destination?: SwipeDestination) => void;
  profileOffset: (offset: number) => void;
}

/** Only compositor transforms change during a frame; no layout reads in move. */
export function createSwipeMotion(options: Options) {
  let frame = 0;
  let offset = 0;
  let width = 0;
  let destination: SwipeDestination | undefined;
  let active = false;
  let complete: (() => void) | undefined;

  function draw() {
    const current = options.current();
    const neighbor = options.neighbor();
    if (current) {
      const x = destination?.profile ? offset * 0.18 : offset;
      current.style.transform = `translate3d(${x}px, 0, 0)`;
      current.style.willChange = "transform";
    }
    if (neighbor) {
      const base = destination?.direction === "right" ? -width : width;
      neighbor.style.transform = `translate3d(${base + offset}px, 0, 0)`;
      neighbor.style.willChange = "transform";
    }
    if (destination?.profile) options.profileOffset(offset - width);
  }

  function drag(next: number, target?: SwipeDestination) {
    if (!active) {
      active = true;
      width = options.width();
    }
    if (
      target?.path !== destination?.path ||
      target?.profile !== destination?.profile ||
      target?.direction !== destination?.direction
    ) {
      destination = target;
      options.preview(target);
    }
    offset = next;
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        draw();
      });
  }

  function settle(end: number, duration: number) {
    cancelAnimationFrame(frame);
    frame = 0;
    complete?.();
    const start = offset;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches)
      duration = 0;
    if (!duration || Math.abs(end - start) < 0.5) {
      offset = end;
      draw();
      return Promise.resolve();
    }
    const started = performance.now();
    return new Promise<void>((resolve) => {
      complete = resolve;
      function tick(now: number) {
        const progress = Math.min(1, Math.max(0, (now - started) / duration));
        offset = start + (end - start) * (1 - (1 - progress) ** 3);
        draw();
        if (progress < 1) frame = requestAnimationFrame(tick);
        else {
          frame = 0;
          complete = undefined;
          resolve();
        }
      }
      frame = requestAnimationFrame(tick);
    });
  }

  function reset() {
    cancelAnimationFrame(frame);
    frame = 0;
    complete?.();
    complete = undefined;
    for (const element of [options.current(), options.neighbor()]) {
      element?.style.removeProperty("transform");
      element?.style.removeProperty("will-change");
    }
    offset = 0;
    active = false;
    destination = undefined;
    options.preview();
  }

  return { drag, settle, reset };
}
