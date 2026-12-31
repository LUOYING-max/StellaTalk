import Dexie, { RangeSet, type ObservabilitySet } from "dexie";
import type { StellaDatabase } from "./db";
import type { MediaRecord } from "./models";
import { blobDataUrl } from "../core/media/attachments";

export interface CachedMessageMedia {
  readonly source: string;
  readonly blob: Blob;
  readonly width?: number;
  readonly height?: number;
}
type Invalidation = "changed" | "closed";
export interface MessageMediaLease {
  readonly current: CachedMessageMedia | undefined;
  read(
    load?: () => Promise<MediaRecord | undefined>,
  ): Promise<CachedMessageMedia | undefined>;
  release(): void;
}

interface Entry {
  owner: MediaCache;
  id: string;
  references: number;
  retired: boolean;
  value?: CachedMessageMedia;
  pending?: Promise<CachedMessageMedia | undefined>;
  listeners: Set<(reason: Invalidation) => void>;
}

// Only visited attachments stay hot. Active thumbnails pin their own URLs;
// the shared budget bounds everything retained after those views unmount.
const MAX_IDLE_ENTRIES = 32;
const MAX_IDLE_BYTES = 16 * 1024 * 1024;
const idle = new Map<Entry, number>();
const caches = new WeakMap<StellaDatabase, MediaCache>();

function dispose(entry: Entry) {
  idle.delete(entry);
  if (entry.owner.entries.get(entry.id) === entry)
    entry.owner.entries.delete(entry.id);
  const value = entry.value;
  entry.value = undefined;
  if (value?.source.startsWith("blob:")) {
    // Vue removes the old src in its queued render before revocation. Other
    // mounted consumers still hold a reference and cannot reach this branch.
    queueMicrotask(() => URL.revokeObjectURL(value.source));
  }
}

function trim() {
  let bytes = [...idle.values()].reduce((sum, value) => sum + value, 0);
  while (idle.size > MAX_IDLE_ENTRIES || bytes > MAX_IDLE_BYTES) {
    const oldest = idle.entries().next().value;
    if (!oldest) break;
    bytes -= oldest[1];
    oldest[0].retired = true;
    dispose(oldest[0]);
  }
}

class MediaCache {
  entries = new Map<string, Entry>();
  closed = false;

  constructor(readonly database: StellaDatabase) {
    Dexie.on("storagemutated", this.changed);
    database.on("close", () => {
      this.closed = true;
      for (const entry of [...this.entries.values()])
        this.invalidate(entry, "closed");
      Dexie.on.storagemutated.unsubscribe(this.changed);
      caches.delete(database);
    });
  }

  invalidate(entry: Entry, reason: Invalidation) {
    this.entries.delete(entry.id);
    entry.retired = true;
    idle.delete(entry);
    for (const listener of [...entry.listeners]) listener(reason);
    if (!entry.references) dispose(entry);
  }

  changed = (parts: ObservabilitySet) => {
    const prefix = `idb://${this.database.name}/media/`;
    const changedIds = new Set<string>();
    for (const part of [parts[prefix], parts[`${prefix}:dels`]]) {
      if (!part) continue;
      for (const range of RangeSet(part)) {
        if (range.from !== range.to || typeof range.from !== "string") {
          for (const entry of [...this.entries.values()])
            this.invalidate(entry, "changed");
          return;
        }
        changedIds.add(range.from);
      }
    }
    // A put can mention one key in both primary and deleted-index ranges.
    // Invalidate once, before listeners start the replacement read.
    for (const id of changedIds) {
      const entry = this.entries.get(id);
      if (entry) this.invalidate(entry, "changed");
    }
  };

  acquire(
    id: string,
    invalidated?: (reason: Invalidation) => void,
  ): MessageMediaLease {
    let entry = this.entries.get(id);
    if (!entry) {
      entry = {
        owner: this,
        id,
        references: 0,
        retired: false,
        listeners: new Set(),
      };
      this.entries.set(id, entry);
    }
    const selected = entry;
    idle.delete(selected);
    selected.references++;
    if (invalidated) selected.listeners.add(invalidated);
    let released = false;
    return {
      get current() {
        return released || selected.retired ? undefined : selected.value;
      },
      read: (load = () => this.database.media.get(id)) => {
        if (released || selected.retired || this.closed)
          return Promise.resolve(undefined);
        if (selected.value) return Promise.resolve(selected.value);
        if (!selected.pending) {
          const pending = (async () => {
            const record = await load();
            if (!record || selected.retired || this.closed) return;
            const source =
              typeof URL.createObjectURL === "function"
                ? URL.createObjectURL(record.blob)
                : await blobDataUrl(record.blob);
            if (selected.retired || this.closed) {
              if (source.startsWith("blob:")) URL.revokeObjectURL(source);
              return;
            }
            selected.value = Object.freeze({
              source,
              blob: record.blob,
              width: record.width,
              height: record.height,
            });
            if (!selected.references) {
              idle.set(selected, record.blob.size);
              trim();
            }
            return selected.value;
          })();
          selected.pending = pending;
          void pending
            .finally(() => {
              if (selected.pending === pending) {
                selected.pending = undefined;
                if (!selected.references && !selected.value) dispose(selected);
              }
            })
            .catch(() => undefined);
        }
        return selected.pending;
      },
      release: () => {
        if (released) return;
        released = true;
        selected.references--;
        if (invalidated) selected.listeners.delete(invalidated);
        if (selected.references) return;
        if (selected.retired) dispose(selected);
        else if (selected.value) {
          idle.set(selected, selected.value.blob.size);
          trim();
        } else if (!selected.pending) this.entries.delete(id);
      },
    };
  }
}

/** The actual database instance scopes IDs, including accounts with equal IDs. */
export function acquireMessageMedia(
  database: StellaDatabase,
  id: string,
  invalidated?: (reason: Invalidation) => void,
): MessageMediaLease {
  let cache = caches.get(database);
  if (!cache) {
    cache = new MediaCache(database);
    caches.set(database, cache);
  }
  return cache.acquire(id, invalidated);
}
