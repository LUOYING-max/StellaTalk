interface Entry {
  controller: AbortController;
  promise: Promise<unknown>;
  expiresAt: number;
  readers: number;
  settled: boolean;
}
const entries = new Map<string, Entry>();

/** Share discovery across concurrent chats without coupling their cancellation. */
export function cachedToolDiscovery<T>(
  key: string,
  loader: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal,
  ttl = 60_000,
): Promise<T> {
  signal.throwIfAborted();
  let entry = entries.get(key);
  if (entry && entry.expiresAt <= Date.now() && entry.settled) {
    entries.delete(key);
    entry = undefined;
  }
  if (!entry) {
    if (entries.size >= 60) {
      for (const [storedKey, stored] of entries)
        if (stored.settled) entries.delete(storedKey);
    }
    const controller = new AbortController();
    entry = {
      controller,
      readers: 0,
      expiresAt: 0,
      settled: false,
      promise: Promise.resolve(),
    };
    const created = entry;
    created.promise = Promise.resolve()
      .then(() =>
        loader(
          AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]),
        ),
      )
      .then(
        (value) => {
          created.settled = true;
          created.expiresAt = Date.now() + ttl;
          return value;
        },
        (error) => {
          created.settled = true;
          if (entries.get(key) === created) entries.delete(key);
          throw error;
        },
      );
    entries.set(key, created);
  }
  const shared = entry;
  shared.readers++;
  return new Promise<T>((resolve, reject) => {
    let finished = false;
    const finish = () => {
      if (finished) return false;
      finished = true;
      signal.removeEventListener("abort", abort);
      if (--shared.readers === 0 && !shared.settled) {
        shared.controller.abort();
        if (entries.get(key) === shared) entries.delete(key);
      }
      return true;
    };
    const abort = () => {
      if (finish()) reject(signal.reason || new Error("已停止连接工具。"));
    };
    signal.addEventListener("abort", abort, { once: true });
    shared.promise.then(
      (value) => {
        if (finish()) resolve(value as T);
      },
      (cause) => {
        if (finish()) reject(cause);
      },
    );
    if (signal.aborted) abort();
  });
}
