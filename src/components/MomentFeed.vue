<script setup lang="ts">
import {
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  watch,
} from "vue";
import { MessageCircle, RefreshCw } from "lucide-vue-next";
import MomentPostCard from "./MomentPostCard.vue";
import {
  getMoment,
  getMoments,
  getMomentSync,
  markMomentRead,
} from "../core/moments";
import type { MomentPost } from "../core/moments/types";
import {
  readMomentFeedCache,
  restoreMomentFeedCache,
  saveMomentFeedCache,
} from "../core/moments/feed-cache";
import { authState } from "../core/auth/session";
import { activeAccountId, db } from "../data/db";
import { chatRuntime } from "../core/network/chat";
import { isApplicationVisible } from "../core/platform/app-visibility";
import type { MomentFeedChange } from "../core/moments/feed-cache";

const props = defineProps<{
  personaId?: string;
  postId?: string;
  emptyTitle?: string;
}>();
const emit = defineEmits<{ activity: [] }>();
const preview = inject("stellatalk:swipe-preview", false);
const feedElement = ref<HTMLElement>();
const posts = shallowRef<MomentPost[]>([]);
const nextCursor = ref<string | null>(null);
const loading = ref(false);
const loaded = ref(false);
const error = ref("");
const failedMore = ref(false);
const newAvailable = ref(false);
let refreshedAt = 0;
let syncAfter: string | null = null;
let syncCursor: string | null = null;
let syncHead: string | null = null;
let rotation = 0;
let generation = 0;
let alive = true;
let pollTimer: ReturnType<typeof setTimeout> | undefined;
let pollController: AbortController | undefined;
let polling = false;
let pollSchedule = 0;
const removedIds = new Set<string>();
let readScanTimer: ReturnType<typeof setTimeout> | undefined;
const readTimers = new Map<string, ReturnType<typeof setTimeout>>();
const reading = new Map<string, ReturnType<typeof captureScope>>();
function clearVisibleReads() {
  clearTimeout(readScanTimer);
  readScanTimer = undefined;
  for (const timer of readTimers.values()) clearTimeout(timer);
  readTimers.clear();
}
function readable() {
  return (
    !preview &&
    alive &&
    isApplicationVisible() &&
    navigator.onLine !== false &&
    authState.status === "authenticated" &&
    !!authState.accessToken &&
    activeAccountId() === authState.user?.id
  );
}
function visible(element: HTMLElement) {
  if (!element.isConnected) return false;
  const bounds = element.getBoundingClientRect();
  let top = Math.max(0, bounds.top),
    bottom = Math.min(window.innerHeight, bounds.bottom),
    left = Math.max(0, bounds.left),
    right = Math.min(window.innerWidth, bounds.right);
  // Account for the app's own scroll containers, not just the browser viewport.
  for (
    let parent = element.parentElement;
    parent;
    parent = parent.parentElement
  ) {
    const style = getComputedStyle(parent);
    if (!/(auto|scroll|hidden|clip)/.test(style.overflowY + style.overflowX))
      continue;
    const clip = parent.getBoundingClientRect();
    if (/(auto|scroll|hidden|clip)/.test(style.overflowY)) {
      top = Math.max(top, clip.top);
      bottom = Math.min(bottom, clip.bottom);
    }
    if (/(auto|scroll|hidden|clip)/.test(style.overflowX)) {
      left = Math.max(left, clip.left);
      right = Math.min(right, clip.right);
    }
  }
  return (
    bounds.height > 0 &&
    right > left &&
    bottom - top >= Math.min(120, bounds.height / 2)
  );
}
function scanVisibleReads() {
  readScanTimer = undefined;
  if (!readable()) return clearVisibleReads();
  const visibleIds = new Set<string>();
  for (const element of feedElement.value?.querySelectorAll<HTMLElement>(
    "[data-post-id]",
  ) ?? []) {
    const id = element.dataset.postId!;
    const post = posts.value.find((post) => post.id === id);
    if (
      !post ||
      post.author === "user" ||
      post.readAt !== null ||
      !visible(element)
    )
      continue;
    visibleIds.add(id);
    if (readTimers.has(id) || reading.has(id)) continue;
    const scope = captureScope();
    readTimers.set(
      id,
      setTimeout(async () => {
        readTimers.delete(id);
        if (!current(scope) || !readable() || !visible(element)) return;
        reading.set(id, scope);
        try {
          await markMomentRead(id);
          if (!current(scope)) return;
          posts.value = posts.value.map((post) =>
            post.id === id ? { ...post, readAt: Date.now() } : post,
          );
          saveCache();
        } catch {
          // A failed receipt leaves the dot intact; retry on the next visit/scroll.
        } finally {
          if (reading.get(id) === scope) reading.delete(id);
        }
      }, 700),
    );
  }
  for (const [id, timer] of readTimers) {
    if (!visibleIds.has(id)) {
      clearTimeout(timer);
      readTimers.delete(id);
    }
  }
}
function queueVisibleReads() {
  if (preview || !alive || readScanTimer !== undefined) return;
  readScanTimer = setTimeout(scanVisibleReads, 50);
}
watch(posts, queueVisibleReads, { flush: "post" });
function cursorFor(post: MomentPost) {
  return btoa(`${post.createdAt}:${post.id}`)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}
function captureScope() {
  return {
    generation,
    status: authState.status,
    userId: authState.user?.id,
    token: authState.accessToken,
    accountId: activeAccountId(),
    database: db.settings.db,
  };
}
function current(scope: ReturnType<typeof captureScope>) {
  return (
    alive &&
    scope.generation === generation &&
    scope.status === authState.status &&
    scope.userId === authState.user?.id &&
    scope.token === authState.accessToken &&
    scope.accountId === activeAccountId() &&
    scope.database === db.settings.db
  );
}
function comparePost(incoming: MomentPost, previous: MomentPost) {
  if (incoming.revision !== undefined && previous.revision !== undefined)
    return incoming.revision - previous.revision;
  if (
    incoming.version !== undefined &&
    previous.version !== undefined &&
    incoming.version !== previous.version
  )
    return incoming.version - previous.version;
  if (incoming.updatedAt !== undefined && previous.updatedAt !== undefined)
    return incoming.updatedAt - previous.updatedAt;
  return 0;
}
function merge(incoming: MomentPost[], snapshot?: Map<string, MomentPost>) {
  const result = new Map(posts.value.map((post) => [post.id, post]));
  let changed = false;
  for (const post of incoming) {
    if (removedIds.has(post.id)) continue;
    const previous = result.get(post.id);
    const comparison = previous ? comparePost(post, previous) : 0;
    if (previous && comparison < 0) continue;
    if (
      previous &&
      post.revision !== undefined &&
      post.revision === previous.revision
    )
      continue;
    if (
      previous &&
      snapshot &&
      previous !== snapshot.get(post.id) &&
      comparison <= 0
    )
      continue;
    result.set(post.id, post);
    changed = true;
  }
  if (changed)
    posts.value = [...result.values()].sort(
      (a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id),
    );
  return changed;
}
function saveCache() {
  if (preview || props.postId || !loaded.value) return;
  void saveMomentFeedCache(props.personaId, {
    posts: posts.value,
    nextCursor: nextCursor.value,
    newAvailable: newAvailable.value,
    refreshedAt,
    syncAfter,
    syncCursor,
    syncHead,
  });
}
async function load(more = false) {
  if (preview || loading.value || (more && !nextCursor.value)) return;
  if (!more && loaded.value && !props.postId) return refreshUpdates(true);
  if (!more) {
    generation++;
    pollController?.abort();
  }
  const scope = captureScope();
  const hadLoaded = loaded.value;
  const snapshot = new Map(posts.value.map((post) => [post.id, post]));
  loading.value = true;
  error.value = "";
  try {
    if (props.postId) {
      const post = await getMoment(props.postId);
      if (!current(scope)) return;
      posts.value = [post];
      nextCursor.value = null;
    } else {
      const result = await getMoments({
        ...(props.personaId ? { personaId: props.personaId } : {}),
        ...(more && nextCursor.value ? { cursor: nextCursor.value } : {}),
        limit: 20,
      });
      if (!current(scope)) return;
      merge(result.items, snapshot);
      if (more || !hadLoaded) nextCursor.value = result.nextCursor || null;
      if (!hadLoaded && result.items[0]) syncAfter = cursorFor(result.items[0]);
    }
    loaded.value = true;
    if (!more) {
      newAvailable.value = false;
      refreshedAt = Date.now();
    }
    saveCache();
  } catch (cause) {
    if (current(scope)) {
      failedMore.value = more;
      error.value =
        cause instanceof Error ? cause.message : "动态暂时加载失败，请重试。";
    }
  } finally {
    if (current(scope)) loading.value = false;
  }
}
function update(post: MomentPost) {
  if (posts.value.some((item) => item.id === post.id)) merge([post]);
  saveCache();
  emit("activity");
}
function insert(post: MomentPost) {
  if (
    preview ||
    !alive ||
    props.postId ||
    (props.personaId && post.personaId !== props.personaId)
  )
    return;
  merge([post]);
  loaded.value = true;
  saveCache();
  schedulePoll(5000);
  emit("activity");
}
async function refreshUpdates(foreground = false) {
  if (
    preview ||
    !alive ||
    polling ||
    loading.value ||
    document.visibilityState === "hidden" ||
    navigator.onLine === false ||
    (!foreground && Object.keys(chatRuntime.active).length > 0)
  )
    return;
  const elements = [
    ...(feedElement.value?.querySelectorAll<HTMLElement>("[data-post-id]") ??
      []),
  ];
  const visible = new Set(
    elements
      .filter((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.bottom >= -200 && bounds.top <= window.innerHeight + 200;
      })
      .slice(0, 20)
      .map((element) => element.dataset.postId),
  );
  // Prioritize visible comments, then rotate through saved posts to detect offscreen edits/deletions.
  const selected = posts.value
    .filter((post) => visible.has(post.id))
    .slice(0, 20);
  const selectedIds = new Set(selected.map((post) => post.id));
  for (
    let count = 0;
    count < posts.value.length && selected.length < 50;
    count++
  ) {
    const post = posts.value[(rotation + count) % posts.value.length]!;
    if (!selectedIds.has(post.id)) {
      selected.push(post);
      selectedIds.add(post.id);
    }
  }
  rotation = (rotation + 30) % Math.max(1, posts.value.length);
  const snapshot = new Map(selected.map((post) => [post.id, post]));
  const scope = captureScope();
  const controller = new AbortController();
  pollController = controller;
  polling = true;
  if (foreground) {
    loading.value = true;
    error.value = "";
  }
  try {
    // Bound each pass, retaining the cursor so a large offline backlog is never skipped.
    for (let page = 0; page < 3; page++) {
      const result = await getMomentSync(
        {
          ...(props.personaId ? { personaId: props.personaId } : {}),
          after: syncAfter,
          cursor: syncCursor,
          updatesOnly: !!props.postId,
          ids: page === 0 ? [...snapshot.keys()] : [],
          revisions:
            page === 0
              ? [...snapshot.values()].map((post) => post.revision ?? 0)
              : [],
        },
        controller.signal,
      );
      if (!current(scope) || controller.signal.aborted) return;
      const oldAfter = syncAfter,
        oldCursor = syncCursor,
        oldHead = syncHead;
      if (!syncCursor && result.items[0]) syncHead = cursorFor(result.items[0]);
      // Keep the card currently being read in place when newer cards appear above it.
      const anchor = elements.find(
        (element) =>
          !result.deletedIds.includes(element.dataset.postId ?? "") &&
          element.getBoundingClientRect().bottom > 0,
      );
      const anchorTop = anchor?.getBoundingClientRect().top;
      const changed = merge([...result.items, ...result.updated], snapshot);
      const deleted = result.deletedIds.filter(
        (id) => posts.value.find((post) => post.id === id) === snapshot.get(id),
      );
      if (deleted.length) {
        deleted.forEach((id) => removedIds.add(id));
        posts.value = posts.value.filter((post) => !deleted.includes(post.id));
      }
      syncCursor = result.nextCursor;
      if (!syncCursor) {
        syncAfter = syncHead ?? syncAfter;
        syncHead = null;
      }
      refreshedAt = Date.now();
      newAvailable.value = false;
      loaded.value = true;
      if (
        changed ||
        deleted.length ||
        oldAfter !== syncAfter ||
        oldCursor !== syncCursor ||
        oldHead !== syncHead
      )
        saveCache();
      if (
        (changed || deleted.length) &&
        anchor?.isConnected &&
        anchorTop !== undefined &&
        (anchorTop < 0 || anchor !== elements[0])
      ) {
        await nextTick();
        if (!current(scope)) return;
        const offset = anchor.isConnected
          ? anchor.getBoundingClientRect().top - anchorTop
          : 0;
        if (offset) {
          let scroller: HTMLElement | null = anchor.parentElement;
          while (
            scroller &&
            scroller !== document.documentElement &&
            !/(auto|scroll)/.test(getComputedStyle(scroller).overflowY)
          )
            scroller = scroller.parentElement;
          (
            scroller ??
            document.scrollingElement ??
            document.documentElement
          ).scrollTop += offset;
        }
      }
      if (!syncCursor) break;
    }
  } catch (cause) {
    // Quiet polling retains existing posts and any comment being composed.
    if (foreground && current(scope)) {
      failedMore.value = false;
      error.value =
        cause instanceof Error ? cause.message : "动态暂时更新失败，请重试。";
    }
  } finally {
    if (pollController === controller) {
      pollController = undefined;
      polling = false;
    }
    if (foreground && current(scope)) loading.value = false;
  }
}
function schedulePoll(delay = 30000) {
  if (preview || !alive) return;
  clearTimeout(pollTimer);
  const schedule = ++pollSchedule;
  pollTimer = setTimeout(async () => {
    await refreshUpdates();
    if (schedule === pollSchedule) schedulePoll();
  }, delay);
}
function remove(id: string) {
  removedIds.add(id);
  posts.value = posts.value.filter((post) => post.id !== id);
  saveCache();
  emit("activity");
}
watch(
  () => [
    props.personaId,
    props.postId,
    authState.status,
    authState.user?.id,
    authState.accessToken,
  ],
  async () => {
    generation++;
    clearVisibleReads();
    reading.clear();
    pollController?.abort();
    pollController = undefined;
    polling = false;
    posts.value = [];
    removedIds.clear();
    nextCursor.value = null;
    loaded.value = false;
    newAvailable.value = false;
    loading.value = false;
    error.value = "";
    failedMore.value = false;
    refreshedAt = 0;
    syncAfter = null;
    syncCursor = null;
    syncHead = null;
    rotation = 0;
    const scope = captureScope();
    let cached =
      !preview && !props.postId
        ? readMomentFeedCache(props.personaId)
        : undefined;
    if (!cached && !preview && !props.postId)
      cached = await restoreMomentFeedCache(props.personaId);
    if (!current(scope)) return;
    if (cached) {
      posts.value = cached.posts;
      nextCursor.value = cached.nextCursor;
      newAvailable.value = cached.newAvailable;
      refreshedAt = cached.refreshedAt;
      loaded.value = true;
      syncAfter =
        cached.syncAfter === undefined
          ? cached.posts[0]
            ? cursorFor(cached.posts[0])
            : null
          : cached.syncAfter;
      syncCursor = cached.syncCursor ?? null;
      syncHead = cached.syncHead ?? null;
    }
    if (!cached) void load();
    else void refreshUpdates();
  },
  { immediate: true },
);
function arrived() {
  void refreshUpdates();
}
function changed(event: Event) {
  const detail = (event as CustomEvent<MomentFeedChange>).detail;
  if (detail?.deletedId) {
    remove(detail.deletedId);
    return;
  }
  if (detail?.post) {
    if (props.postId) {
      if (props.postId === detail.post.id) update(detail.post);
    } else if (
      loaded.value &&
      (!props.personaId || props.personaId === detail.post.personaId)
    ) {
      merge([detail.post]);
      saveCache();
    }
    return;
  }
  arrived();
}
function visibilityChanged() {
  clearVisibleReads();
  if (document.visibilityState === "hidden" || navigator.onLine === false)
    pollController?.abort();
  else void refreshUpdates();
  queueVisibleReads();
}
watch(
  () => Object.keys(chatRuntime.active).length,
  (active) => {
    if (active) pollController?.abort();
  },
);
onMounted(() => {
  if (!preview) {
    window.addEventListener("stellatalk:moments-arrived", arrived);
    window.addEventListener("stellatalk:moments-changed", changed);
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("online", visibilityChanged);
    window.addEventListener("offline", visibilityChanged);
    window.addEventListener("scroll", queueVisibleReads, {
      capture: true,
      passive: true,
    });
    window.addEventListener("resize", queueVisibleReads, { passive: true });
    queueVisibleReads();
    schedulePoll();
  }
});
onBeforeUnmount(() => {
  alive = false;
  generation++;
  pollSchedule++;
  clearTimeout(pollTimer);
  clearVisibleReads();
  reading.clear();
  pollController?.abort();
  window.removeEventListener("stellatalk:moments-arrived", arrived);
  window.removeEventListener("stellatalk:moments-changed", changed);
  document.removeEventListener("visibilitychange", visibilityChanged);
  window.removeEventListener("online", visibilityChanged);
  window.removeEventListener("offline", visibilityChanged);
  window.removeEventListener("scroll", queueVisibleReads, true);
  window.removeEventListener("resize", queueVisibleReads);
});
defineExpose({ refresh: () => load(), insert });
</script>

<template>
  <section
    ref="feedElement"
    class="moment-feed"
    aria-label="动态列表"
    :aria-busy="loading"
  >
    <div v-if="!postId" class="moment-feed-toolbar">
      <span>最新动态</span
      ><button
        class="btn small"
        :disabled="loading || preview"
        aria-label="刷新动态"
        @click="load()"
      >
        <RefreshCw :size="14" :class="{ spinning: loading }" />刷新
      </button>
    </div>
    <div v-if="error" class="moment-feed-error" role="alert">
      <p>{{ error }}</p>
      <button class="btn small" :disabled="loading" @click="load(failedMore)">
        重试
      </button>
    </div>
    <div
      v-if="loading && !posts.length"
      class="moment-feed-loading"
      role="status"
    >
      <span></span>
      <p>正在读取动态…</p>
    </div>
    <MomentPostCard
      v-for="post in posts"
      :key="post.id"
      :post="post"
      :detail="!!postId"
      @updated="update"
      @deleted="remove"
      @awaiting-reply="schedulePoll(5000)"
    />
    <div
      v-if="!loading && !error && !posts.length && (loaded || preview)"
      class="moment-feed-empty card"
    >
      <MessageCircle :size="29" />
      <h3>{{ emptyTitle || "还没有动态" }}</h3>
      <p>
        {{
          postId
            ? "这条动态可能已被删除。"
            : "生活中的小片段，会慢慢在这里出现。"
        }}
      </p>
    </div>
    <button
      v-if="nextCursor"
      class="btn moment-load-more"
      :disabled="loading || preview"
      @click="load(true)"
    >
      {{ loading ? "正在加载…" : "加载更多" }}
    </button>
    <p v-else-if="posts.length && !postId && !loading" class="moment-feed-end">
      已经看到最新的陪伴足迹
    </p>
  </section>
</template>

<style scoped>
.moment-feed {
  display: grid;
  gap: 0;
  min-width: 0;
}
.moment-new-notice {
  padding: 11px 16px;
  border: 1px solid color-mix(in srgb, var(--accent) 20%, var(--line));
  border-radius: 14px;
  background: var(--soft);
  color: var(--accent);
  font-size: 12px;
}
.moment-feed-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 3px;
}
.moment-feed-toolbar > span {
  font-size: 14px;
  font-weight: 600;
}
.moment-feed-toolbar .btn {
  background: transparent;
  color: var(--muted);
}
.moment-feed-empty,
.moment-feed-loading {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 42px 20px;
  text-align: center;
  color: var(--muted);
}
.moment-feed-empty h3 {
  margin: 4px 0 0;
  color: var(--ink);
  font-size: 15px;
  font-weight: 500;
}
.moment-feed-empty p,
.moment-feed-loading p {
  margin: 0;
  font-size: 12px;
}
.moment-feed-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 15px;
  padding: 12px 16px;
  border-radius: 14px;
  background: color-mix(in srgb, var(--danger) 8%, var(--panel));
  color: var(--danger);
}
.moment-feed-error p {
  margin: 0;
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
}
.moment-feed-loading > span {
  width: 22px;
  height: 22px;
  border: 2px solid var(--line);
  border-top-color: var(--accent);
  border-radius: 50%;
  animation: moment-spin 1s linear infinite;
}
.moment-load-more {
  justify-self: center;
  min-width: 140px;
}
.moment-feed-end {
  margin: 5px 0;
  color: var(--muted);
  text-align: center;
  font-size: 11px;
}
.spinning {
  animation: moment-spin 1s linear infinite;
}
@keyframes moment-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spinning,
  .moment-feed-loading > span {
    animation: none;
  }
}
</style>
