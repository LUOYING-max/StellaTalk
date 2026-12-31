import { watch } from "vue";
import { activeAccountId, db, type StellaDatabase } from "../../data/db";
import { authState } from "../auth/session";
import type { MomentStats } from "./types";

const FRESH_MS = 30_000;
interface Snapshot { value: MomentStats; fetchedAt: number; }
const entries = new Map<string, Snapshot>();
const pending = new Map<string, Promise<MomentStats>>();
let epoch = 0;
let revision = 0;
let owner: ReturnType<typeof scope> | undefined;
let invalidatedAt = 0;
function scope() {
  return {
    status: authState.status, userId: authState.user?.id,
    token: authState.accessToken, accountId: activeAccountId(), database: db.settings.db as StellaDatabase,
  };
}
function same(a: ReturnType<typeof scope>, b: ReturnType<typeof scope>) {
  return Object.entries(a).every(([key, value]) => b[key as keyof typeof b] === value);
}
function currentScope() {
  const current = scope();
  if (!owner || !same(owner, current)) {
    clearMomentStatsCache();
    owner = current;
  }
  return current;
}
function key(personaId?: string) { return `moment-stats:${personaId ? `persona:${personaId}` : "all"}`; }
function valid(value: unknown): value is Snapshot {
  if (!value || typeof value !== "object") return false;
  const record = value as Snapshot;
  return Number.isSafeInteger(record.fetchedAt) && record.fetchedAt >= 0 &&
    !!record.value && [record.value.postCount, record.value.imageCount, record.value.commentCount]
      .every((count) => Number.isSafeInteger(count) && count >= 0);
}
function authenticated(current: ReturnType<typeof scope>) {
  return current.status === "authenticated" && !!current.token && !!current.userId &&
    current.userId === current.accountId &&
    typeof current.database.isOpen === "function" && current.database.isOpen();
}
function remember(cacheKey: string, record: Snapshot) {
  entries.delete(cacheKey);
  entries.set(cacheKey, { ...record, value: { ...record.value } });
  if (entries.size > 128) entries.delete(entries.keys().next().value!);
}
export function clearMomentStatsCache() {
  epoch++;
  revision++;
  entries.clear();
  pending.clear();
  owner = undefined;
  invalidatedAt = 0;
}
export function peekMomentStats(personaId?: string): MomentStats | undefined {
  currentScope();
  return entries.get(key(personaId))?.value;
}
export async function readMomentStatsCache(personaId?: string): Promise<MomentStats | undefined> {
  const current = currentScope(), ticket = epoch, version = revision;
  const cacheKey = key(personaId), cached = entries.get(cacheKey);
  if (cached) return { ...cached.value };
  if (!authenticated(current)) return undefined;
  try {
    const [saved, marker] = await Promise.all([
      current.database.settings.get(cacheKey),
      current.database.settings.get("moment-stats:invalidated"),
    ]);
    const record = saved?.value;
    if (ticket !== epoch || version !== revision || !same(current, scope())) return undefined;
    if (valid(record)) {
      // A future clock value must not make a cache fresh indefinitely.
      const changedAt = Math.max(invalidatedAt, typeof marker?.value === "number" ? marker.value : 0);
      remember(cacheKey, { ...record, fetchedAt: record.fetchedAt <= changedAt ? 0 : Math.min(record.fetchedAt, Date.now()) });
      return { ...record.value };
    }
  } catch { /* An unavailable local cache must not block the remote read. */ }
  return undefined;
}
export function invalidateMomentStats() {
  const current = currentScope(), ticket = epoch;
  revision++;
  pending.clear();
  invalidatedAt = Date.now();
  for (const record of entries.values()) record.fetchedAt = 0;
  if (authenticated(current)) {
    const value = invalidatedAt;
    void current.database.transaction("rw", current.database.settings, async () => {
      if (ticket !== epoch || !same(current, scope())) throw new DOMException("Scope changed", "AbortError");
      await current.database.settings.put({ key: "moment-stats:invalidated", value });
      if (ticket !== epoch || !same(current, scope())) throw new DOMException("Scope changed", "AbortError");
    }).catch(() => {});
  }
}
/** Fresh visits reuse data; stale visits keep their numbers while refreshing. */
export async function cacheMomentStats(
  personaId: string | undefined,
  load: () => Promise<MomentStats>,
): Promise<MomentStats> {
  const current = currentScope(), ticket = epoch, version = revision, cacheKey = key(personaId);
  const isCurrent = () => ticket === epoch && same(current, scope());
  const inflight = pending.get(cacheKey);
  if (inflight) return inflight;
  const request = (async () => {
    await readMomentStatsCache(personaId);
    if (!isCurrent() || version !== revision)
      throw new DOMException("统计读取范围已变化。", "AbortError");
    const cached = entries.get(cacheKey);
    if (isCurrent() && version === revision && cached && Date.now() - cached.fetchedAt < FRESH_MS)
      return { ...cached.value };
    const value = await load();
    if (!isCurrent() || version !== revision) {
      // Mutation/account changes invalidate both the result and disk write.
      throw new DOMException("统计已更新，请重新读取。", "AbortError");
    }
    const record = { value: { ...value }, fetchedAt: Date.now() };
    remember(cacheKey, record);
    if (authenticated(current)) {
      try {
        await current.database.transaction("rw", current.database.settings, async () => {
          if (!isCurrent() || version !== revision) throw new DOMException("Scope changed", "AbortError");
          await current.database.settings.put({ key: cacheKey, value: record });
          if (!isCurrent() || version !== revision) throw new DOMException("Scope changed", "AbortError");
        });
      } catch { /* Memory still supports fast navigation if storage is full. */ }
    }
    return { ...value };
  })();
  pending.set(cacheKey, request);
  try { return await request; }
  finally { if (pending.get(cacheKey) === request) pending.delete(cacheKey); }
}

watch(() => [authState.status, authState.user?.id, authState.accessToken, activeAccountId()],
  clearMomentStatsCache, { flush: "sync" });
if (typeof window !== "undefined")
  window.addEventListener("stellatalk:moments-changed", invalidateMomentStats);
