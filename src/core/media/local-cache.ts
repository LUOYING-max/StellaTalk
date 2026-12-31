import { activeAccountId, db } from "../../data/db";
import { authState } from "../auth/session";

export interface BuiltinMediaCacheRecord {
  key: string;
  kind: "catalog" | "image";
  value: unknown;
  updatedAt: number;
}
type Scope = ReturnType<typeof scope>;
interface Pending {
  owner: Scope;
  controller: AbortController;
  promise: Promise<unknown>;
  consumers: number;
  settled: boolean;
}
const pending = new Map<string, Pending>();
const MAX_RECORDS = 256;

function scope() {
  return {
    database: db.builtin_media_cache.db,
    account: activeAccountId(),
    user: authState.user?.id,
    token: authState.accessToken,
  };
}
function same(owner: Scope) {
  const current = scope();
  return Object.entries(owner).every(
    ([key, value]) => current[key as keyof Scope] === value,
  );
}
function aborted() {
  return new DOMException("素材读取已取消。", "AbortError");
}

/** Each consumer cancels its own wait; one closed library never cancels another. */
function wait<T>(entry: Pending, signal?: AbortSignal): Promise<T> {
  entry.consumers++;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const release = () => {
      signal?.removeEventListener("abort", cancel);
      entry.consumers--;
      if (!entry.consumers && !entry.settled) entry.controller.abort();
    };
    const cancel = () => {
      if (done) return;
      done = true;
      release();
      reject(signal?.reason ?? aborted());
    };
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) {
      cancel();
      return;
    }
    entry.promise.then(
      (value) => {
        if (done) return;
        done = true;
        release();
        if (!same(entry.owner)) reject(aborted());
        else resolve(value as T);
      },
      (cause) => {
        if (!done) {
          done = true;
          release();
          reject(cause);
        }
      },
    );
  });
}

/** Account-local IndexedDB, excluded from chat backups and cloud persona records. */
export async function cachedBuiltinMedia<T>(
  key: string,
  kind: BuiltinMediaCacheRecord["kind"],
  validate: (value: unknown) => T,
  load: (signal: AbortSignal) => Promise<T>,
  options: { signal?: AbortSignal; force?: boolean } = {},
): Promise<T> {
  const owner = scope();
  const table = owner.database.table<BuiltinMediaCacheRecord, string>(
    "builtin_media_cache",
  );
  const requestKey = JSON.stringify([owner.database.name, key]);
  options.signal?.throwIfAborted();
  if (!options.force) {
    try {
      const record = await table.get(key);
      if (!same(owner)) throw aborted();
      options.signal?.throwIfAborted();
      if (record?.kind === kind) {
        const value = validate(record.value);
        void table.update(key, { updatedAt: Date.now() }).catch(() => {});
        return value;
      }
    } catch (cause) {
      if (!same(owner) || options.signal?.aborted) throw cause;
      // A corrupt or unavailable cache does not block a fresh, validated download.
    }
  }
  if (!same(owner)) throw aborted();
  options.signal?.throwIfAborted();
  let entry = pending.get(requestKey);
  if (
    entry &&
    (!same(entry.owner) || entry.controller.signal.aborted || options.force)
  ) {
    entry.controller.abort();
    entry = undefined;
  }
  if (!entry) {
    const controller = new AbortController();
    const created: Pending = {
      owner,
      controller,
      promise: Promise.resolve(),
      consumers: 0,
      settled: false,
    };
    created.promise = (async () => {
      const value = validate(await load(controller.signal));
      controller.signal.throwIfAborted();
      if (!same(owner) || pending.get(requestKey) !== created) throw aborted();
      try {
        await owner.database.transaction("rw", table, async () => {
          if (!same(owner) || controller.signal.aborted) throw aborted();
          await table.put({ key, kind, value, updatedAt: Date.now() });
          const excess = (await table.count()) - MAX_RECORDS;
          if (excess > 0)
            await table.bulkDelete(
              await table.orderBy("updatedAt").limit(excess).primaryKeys(),
            );
          if (!same(owner) || controller.signal.aborted) throw aborted();
        });
      } catch {
        /* Full or unavailable storage keeps this download usable. */
      }
      controller.signal.throwIfAborted();
      if (!same(owner)) throw aborted();
      return value;
    })().finally(() => {
      created.settled = true;
      if (pending.get(requestKey) === created) pending.delete(requestKey);
    });
    pending.set(requestKey, created);
    entry = created;
  }
  return wait<T>(entry, options.signal);
}

/** Explicit catalog refresh also reloads unchanged file paths on the next use. */
export async function invalidateBuiltinImages(prefix: string): Promise<void> {
  const owner = scope();
  for (const [key, entry] of pending) {
    const parsed = JSON.parse(key) as [string, string];
    if (
      entry.owner.database === owner.database &&
      parsed[1].startsWith(prefix)
    ) {
      entry.controller.abort();
      pending.delete(key);
    }
  }
  try {
    await owner.database
      .table<BuiltinMediaCacheRecord, string>("builtin_media_cache")
      .where("kind")
      .equals("image")
      .and((record) => record.key.startsWith(prefix))
      .delete();
  } catch {
    /* Explicit refresh remains usable when cache storage is unavailable. */
  }
}
