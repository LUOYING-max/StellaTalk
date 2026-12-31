interface ScrollSurface {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

/** One moving target avoids restarting native smooth scroll for every stream token. */
export function createBottomFollower(options: {
  element: () => ScrollSurface | undefined;
  shouldFollow: () => boolean;
  reducedMotion: () => boolean;
  detach: () => void;
}) {
  let frame: number | undefined;
  let surface: ScrollSurface | undefined;
  let lastWritten: number | undefined;
  let lastHeight = 0;
  let lastClientHeight = 0;
  let lastTime: number | undefined;
  // Some browsers round scrollTop; retain the fractional progress between frames.
  let position = 0;

  function cancel() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    lastTime = undefined;
  }
  function write(element: ScrollSurface, top: number) {
    element.scrollTop = top;
    position = top;
    surface = element;
    lastWritten = element.scrollTop;
    lastHeight = element.scrollHeight;
    lastClientHeight = element.clientHeight;
  }
  function ownsScroll() {
    const element = options.element();
    return (
      !!element &&
      element === surface &&
      lastWritten !== undefined &&
      (Math.abs(element.scrollTop - lastWritten) <= 1 ||
        // Layout changes can move the browser's scroll anchor before the
        // ResizeObserver runs. This is still our bottom position, not a reader
        // scrolling away. Explicit wheel/touch input cancels following first.
        ((element.scrollHeight !== lastHeight ||
          element.clientHeight !== lastClientHeight) &&
          lastHeight > lastClientHeight &&
          (frame !== undefined ||
            Math.abs(lastHeight - lastClientHeight - lastWritten) <= 1)))
    );
  }
  function tick(time: number) {
    const owned = ownsScroll();
    frame = undefined;
    const element = options.element();
    if (!element || element !== surface || !options.shouldFollow()) {
      cancel();
      return;
    }
    const target = Math.max(0, element.scrollHeight - element.clientHeight);
    if (
      lastWritten !== undefined &&
      element.scrollTop < lastWritten - 1 &&
      target - element.scrollTop > 1 &&
      !owned
    ) {
      options.detach();
      cancel();
      return;
    }
    if (
      owned &&
      lastWritten !== undefined &&
      Math.abs(element.scrollTop - lastWritten) > 1
    )
      position = element.scrollTop;
    const distance = target - element.scrollTop;
    if (Math.abs(distance) <= 1 || options.reducedMotion()) {
      write(element, target);
      lastTime = undefined;
      return;
    }
    const elapsed = lastTime === undefined ? 16 : Math.min(32, time - lastTime);
    lastTime = time;
    write(
      element,
      position + (target - position) * (1 - Math.exp(-elapsed / 65)),
    );
    frame = requestAnimationFrame(tick);
  }
  function request(animated = false) {
    const element = options.element();
    if (!element || !options.shouldFollow()) {
      cancel();
      return;
    }
    if (!animated || options.reducedMotion()) {
      cancel();
      write(element, element.scrollHeight);
      return;
    }
    if (frame !== undefined && surface === element) return;
    cancel();
    surface = element;
    lastWritten = element.scrollTop;
    position = element.scrollTop;
    if (
      Math.abs(
        element.scrollHeight - element.clientHeight - element.scrollTop,
      ) > 1
    )
      frame = requestAnimationFrame(tick);
  }
  return {
    request,
    cancel,
    ownsScroll,
    get active() {
      return frame !== undefined;
    },
    reset() {
      cancel();
      surface = undefined;
      lastWritten = undefined;
      lastHeight = 0;
      lastClientHeight = 0;
    },
  };
}
