import { watch } from "vue";
import { activeAccountId, db } from "../../data/db";
import { authState } from "../auth/session";
import type { MomentPost } from "./types";

const MAX_CACHED_FEEDS = 6;

export interface FeedSnapshot {
  posts: MomentPost[];
  nextCursor: string | null;
  newAvailable: boolean;
  refreshedAt: number;
  syncAfter?: string | null;
  syncCursor?: string | null;
  syncHead?: string | null;
}
export interface MomentFeedRecord extends FeedSnapshot {
  key: string;
  accountId: string;
  schema: 1;
}
export interface MomentFeedChange {
  post?: MomentPost;
  deletedId?: string;
}
function applyChange(
  snapshot: FeedSnapshot,
  personaId: string,
  change: MomentFeedChange,
) {
  if (change.deletedId)
    snapshot.posts = snapshot.posts.filter(
      (post) => post.id !== change.deletedId,
    );
  if (change.post && (!personaId || personaId === change.post.personaId)) {
    const previous = snapshot.posts.find((post) => post.id === change.post!.id);
    if (
      !previous ||
      (change.post.revision ?? change.post.version ?? 0) >=
        (previous.revision ?? previous.version ?? 0)
    ) {
      snapshot.posts = [
        ...snapshot.posts.filter((post) => post.id !== change.post!.id),
        change.post,
      ].sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
    }
  }
  snapshot.refreshedAt = 0;
}

function scope() {
  return {
    status: authState.status,
    userId: authState.user?.id,
    token: authState.accessToken,
    accountId: activeAccountId(),
    database: db.settings.db,
  };
}
let owner: ReturnType<typeof scope> | undefined;
let epoch = 0;
const feeds = new Map<string, FeedSnapshot>();
const removedIds = new Set<string>();
const pendingReads = new Set<{ epoch: number; changes: MomentFeedChange[] }>();

export function clearMomentFeedCache() {
  feeds.clear();
  owner = undefined;
  removedIds.clear();
  epoch++;
}
function sameOwner(a: ReturnType<typeof scope>, b: ReturnType<typeof scope>) {
  return (
    a.status === b.status &&
    a.userId === b.userId &&
    a.token === b.token &&
    a.accountId === b.accountId &&
    a.database === b.database
  );
}
function authenticated(current: ReturnType<typeof scope>) {
  return (
    current.status === "authenticated" &&
    !!current.token &&
    !!current.userId &&
    current.accountId === current.userId
  );
}

function ensureOwner() {
  const current = scope();
  if (
    !owner ||
    owner.status !== current.status ||
    owner.userId !== current.userId ||
    owner.token !== current.token ||
    owner.accountId !== current.accountId ||
    owner.database !== current.database
  ) {
    clearMomentFeedCache();
    owner = current;
  }
  return current;
}

export function readMomentFeedCache(personaId?: string) {
  ensureOwner();
  const key = personaId ?? "";
  const cached = feeds.get(key);
  if (!cached) return;
  feeds.delete(key);
  feeds.set(key, cached);
  return { ...cached, posts: [...cached.posts] };
}

/** Local history survives app restarts; resolve the account table before awaiting. */
export async function restoreMomentFeedCache(personaId?: string) {
  const current = ensureOwner(),
    revision = epoch;
  const cached = readMomentFeedCache(personaId);
  if (cached) return cached;
  if (!authenticated(current)) return;
  const table = db.moment_feeds;
  const key = personaId ?? "";
  const reading = { epoch, changes: [] as MomentFeedChange[] };
  pendingReads.add(reading);
  try {
    const record = await table.get(key);
    if (
      !sameOwner(current, scope()) ||
      revision !== epoch ||
      !record ||
      record.schema !== 1 ||
      record.accountId !== current.userId ||
      !Array.isArray(record.posts) ||
      record.posts.some(
        (post) =>
          !post ||
          typeof post.id !== "string" ||
          typeof post.content !== "string" ||
          !Number.isFinite(post.createdAt) ||
          !Array.isArray(post.comments) ||
          !Array.isArray(post.media),
      ) ||
      (record.nextCursor !== null && typeof record.nextCursor !== "string") ||
      !Number.isFinite(record.refreshedAt)
    )
      return;
    // A live mutation can complete while IndexedDB is still reading.
    const latest = feeds.get(key) ?? record;
    for (const change of reading.changes) applyChange(latest, key, change);
    latest.posts = latest.posts.filter((post) => !removedIds.has(post.id));
    feeds.set(key, { ...latest, posts: [...latest.posts] });
    if (feeds.size > MAX_CACHED_FEEDS) feeds.delete(feeds.keys().next().value!);
    return { ...latest, posts: [...latest.posts] };
  } catch {
    return;
  } finally {
    pendingReads.delete(reading);
  }
}

export function saveMomentFeedCache(
  personaId: string | undefined,
  snapshot: FeedSnapshot,
) {
  const current = ensureOwner();
  const key = personaId ?? "";
  feeds.delete(key);
  feeds.set(key, { ...snapshot, posts: [...snapshot.posts] });
  if (feeds.size > MAX_CACHED_FEEDS) feeds.delete(feeds.keys().next().value!);
  if (!authenticated(current)) return Promise.resolve();
  const table = db.moment_feeds;
  if (!table) return Promise.resolve();
  const record: MomentFeedRecord = {
    ...snapshot,
    key,
    accountId: current.userId!,
    schema: 1,
    // Vue proxies cannot be structured-cloned by IndexedDB.
    posts: JSON.parse(JSON.stringify(snapshot.posts)) as MomentPost[],
  };
  return table
    .put(record)
    .then(() => undefined)
    .catch(() => {
      // Storage failure keeps the live feed usable.
    });
}

watch(
  () => [authState.status, authState.user?.id, authState.accessToken],
  clearMomentFeedCache,
  { flush: "sync" },
);
// Apply successful local mutations to inactive timelines too, including offline restores.
window.addEventListener("stellatalk:moments-changed", (event) => {
  const current = ensureOwner();
  const detail = (event as CustomEvent<MomentFeedChange>).detail;
  const change = detail
    ? (JSON.parse(JSON.stringify(detail)) as MomentFeedChange)
    : {};
  if (change.deletedId) removedIds.add(change.deletedId);
  if (change.post && removedIds.has(change.post.id)) {
    change.deletedId = change.post.id;
    delete change.post;
  }
  for (const reading of pendingReads) {
    if (reading.epoch === epoch) reading.changes.push(change);
  }
  for (const [personaId, cached] of feeds)
    applyChange(cached, personaId, change);
  const table = db.moment_feeds;
  if (!authenticated(current) || !table || (!change.post && !change.deletedId))
    return;
  // Modify existing records only: clearing local data cannot recreate a stale timeline.
  void table
    .toCollection()
    .modify((record) => {
      if (record.accountId === current.userId)
        applyChange(record, record.key, change);
    })
    .catch(() => {});
});
