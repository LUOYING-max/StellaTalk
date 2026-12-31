/** Combine cancellation and a deadline without newer AbortSignal static APIs. */
export function createRequestSignal(
  timeoutMs: number,
  parent?: AbortSignal | null,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const dispose = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    parent?.removeEventListener("abort", cancel);
  };
  const cancel = () => {
    controller.abort(parent?.reason);
    dispose();
  };
  if (parent?.aborted) {
    cancel();
  } else {
    parent?.addEventListener("abort", cancel, { once: true });
    timer = setTimeout(() => {
      controller.abort(new DOMException("Request timed out", "TimeoutError"));
      dispose();
    }, timeoutMs);
  }
  return { signal: controller.signal, dispose };
}
