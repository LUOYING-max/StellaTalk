import Dexie, { RangeSet, type ObservabilitySet } from "dexie";
import type { StellaDatabase } from "./db";
import type { Message } from "./models";
import { readableMessage } from "./message-content";

type Cursor = Pick<Message, "createdAt" | "id">;
interface Window {
  messages: Message[];
  complete: boolean;
}
const MAX_WINDOWS = 12;
const MAX_MESSAGES = 500;
const MAX_CHARACTERS = 2 * 1024 * 1024;
export const compareMessages = (a: Cursor, b: Cursor) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const copy = (messages: Message[]) => structuredClone(messages);

/** IndexedDB remains authoritative; only visited, contiguous history windows stay hot. */
class MessageWindowCache {
  windows = new Map<string, Window>();
  pending = new Map<string, Promise<Message[]>>();
  dirty = new Set<string>();
  synchronizing?: Promise<void>;
  epoch = 0;
  mutationRevision = 0;
  constructor(readonly database: StellaDatabase) {
    // This event includes committed writes from other tabs and every local writer.
    // Rolled-back transactions never enter the cache.
    Dexie.on("storagemutated", this.changed);
    database.on("close", () => {
      this.clear();
      Dexie.on.storagemutated.unsubscribe(this.changed);
      caches.delete(database);
    });
  }
  clear() {
    this.epoch++;
    this.windows.clear();
    this.pending.clear();
    this.dirty.clear();
  }
  changed = (parts: ObservabilitySet) => {
    const prefix = `idb://${this.database.name}/messages/`;
    const keys = [parts[prefix], parts[`${prefix}:dels`]].filter(
      (part) => part !== undefined,
    );
    if (!keys.length) return;
    this.mutationRevision++;
    for (const part of keys) {
      for (const range of RangeSet(part)) {
        // Bulk replacement/clear can describe an unbounded range. Drop only the
        // in-memory projection and let the next visit lazily read a fresh page.
        if (range.from !== range.to || typeof range.from !== "string") {
          this.clear();
          return;
        }
        this.dirty.add(range.from);
        if (this.dirty.size > 1000) {
          this.clear();
          return;
        }
      }
    }
  };
  touch(id: string, window: Window) {
    this.windows.delete(id);
    this.windows.set(id, window);
  }
  trim() {
    for (const window of this.windows.values()) {
      if (window.messages.length > MAX_MESSAGES) {
        window.messages = window.messages.slice(-MAX_MESSAGES);
        window.complete = false;
      }
    }
    let size = [...this.windows.values()].reduce(
      (total, window) => total + JSON.stringify(window.messages).length,
      0,
    );
    while (this.windows.size > MAX_WINDOWS || size > MAX_CHARACTERS) {
      const oldest = this.windows.entries().next().value;
      if (!oldest) break;
      size -= JSON.stringify(oldest[1].messages).length;
      this.windows.delete(oldest[0]);
    }
  }
  async synchronize() {
    if (this.synchronizing) return this.synchronizing;
    const operation = (async () => {
      while (this.dirty.size) {
        const epoch = this.epoch;
        const ids = [...this.dirty];
        this.dirty.clear();
        let records: (Message | undefined)[];
        try {
          records = await this.database.messages.bulkGet(ids);
        } catch (cause) {
          if (epoch === this.epoch) ids.forEach((id) => this.dirty.add(id));
          throw cause;
        }
        if (epoch !== this.epoch) continue;
        for (const [conversationId, window] of this.windows) {
          const boundary = window.messages[0];
          const merged = new Map(
            window.messages.map((item) => [item.id, item]),
          );
          let invalidated = false;
          for (const [index, id] of ids.entries()) {
            const record = records[index];
            const old = merged.get(id);
            const present = !!old;
            if (old && record && old.createdAt !== record.createdAt) {
              this.windows.delete(conversationId);
              invalidated = true;
              break;
            }
            merged.delete(id);
            if (
              record?.conversationId === conversationId &&
              (present ||
                window.complete ||
                !boundary ||
                compareMessages(record, boundary) >= 0)
            )
              merged.set(id, readableMessage(record));
          }
          if (invalidated) continue;
          window.messages = [...merged.values()].sort(compareMessages);
          if (!window.complete && !window.messages.length)
            this.windows.delete(conversationId);
        }
        this.trim();
      }
    })();
    this.synchronizing = operation;
    try {
      await operation;
    } finally {
      if (this.synchronizing === operation) this.synchronizing = undefined;
    }
  }
  peek(id: string): Window | undefined {
    const window = this.windows.get(id);
    if (!window || (!window.messages.length && this.dirty.size)) return;
    this.touch(id, window);
    return { messages: copy(window.messages), complete: window.complete };
  }
  async read(
    id: string,
    before: number | Cursor | undefined,
    limit: number,
    load: () => Promise<Message[]>,
  ): Promise<Message[]> {
    await this.synchronize();
    const window = this.windows.get(id);
    if (window) {
      const matches =
        before === undefined
          ? window.messages
          : window.messages.filter((message) =>
              typeof before === "number"
                ? message.createdAt < before
                : compareMessages(message, before) < 0,
            );
      if (window.complete || matches.length >= limit) {
        this.touch(id, window);
        return copy(matches.slice(-limit));
      }
    }
    const key = JSON.stringify([
      id,
      before && typeof before === "object"
        ? [before.createdAt, before.id]
        : before,
      limit,
    ]);
    const existing = this.pending.get(key);
    if (existing) return copy(await existing);
    const epoch = this.epoch;
    const revision = this.mutationRevision;
    const operation: Promise<Message[]> = (async () => {
      const page = await load();
      if (epoch !== this.epoch || revision !== this.mutationRevision) {
        // A clear already removed the old request; otherwise this key is ours.
        if (epoch === this.epoch) this.pending.delete(key);
        return this.read(id, before, limit, load);
      }
      const previous = this.windows.get(id);
      if (before === undefined) {
        const first = page[0];
        const retained =
          previous &&
          first &&
          previous.messages.some((message) => message.id === first.id)
            ? previous.messages.filter(
                (message) => compareMessages(message, first) < 0,
              )
            : [];
        this.touch(id, {
          messages: [...retained, ...page],
          complete:
            page.length < limit || (!!retained.length && previous!.complete),
        });
      } else if (
        previous?.messages[0] &&
        typeof before !== "number" &&
        compareMessages(previous.messages[0], before) === 0
      ) {
        this.touch(id, {
          messages: [...page, ...previous.messages],
          complete: page.length < limit,
        });
      }
      this.trim();
      await this.synchronize();
      const current = this.windows.get(id);
      return before === undefined &&
        current &&
        (current.complete || current.messages.length >= limit)
        ? copy(current.messages.slice(-limit))
        : page;
    })();
    this.pending.set(key, operation);
    try {
      return copy(await operation);
    } finally {
      if (this.pending.get(key) === operation) this.pending.delete(key);
    }
  }
}

const caches = new WeakMap<StellaDatabase, MessageWindowCache>();
function cacheFor(database: StellaDatabase) {
  let cache = caches.get(database);
  if (!cache) {
    cache = new MessageWindowCache(database);
    caches.set(database, cache);
  }
  return cache;
}
export function peekMessageWindow(database: StellaDatabase, id: string) {
  return cacheFor(database).peek(id);
}
export function readMessagePage(
  database: StellaDatabase,
  id: string,
  before: number | Cursor | undefined,
  limit: number,
  load: () => Promise<Message[]>,
) {
  // A caller inside a transaction must see that transaction's own writes.
  if (Dexie.currentTransaction) return load();
  return cacheFor(database).read(id, before, limit, load);
}
