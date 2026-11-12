<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { Bell, X } from "lucide-vue-next";
import { authState } from "../core/auth/session";
import {
  announcementState,
  startAnnouncementPolling,
} from "../core/announcements";

const route = useRoute();
const dismissed = ref("");
let stop: (() => void) | undefined;
watch(
  () => [authState.user?.id, authState.accessToken],
  () => {
    stop?.();
    dismissed.value = "";
    stop = startAnnouncementPolling();
  },
  { immediate: true },
);
onUnmounted(() => stop?.());
const newestUnread = computed(() =>
  announcementState.items.find((item) => !item.readAt),
);
const noticeKey = computed(() => {
  const item = newestUnread.value;
  return item
    ? `${item.id}:${item.publicationVersion ?? item.publishedAt}`
    : announcementState.unreadCount
      ? `unread:${announcementState.unreadCount}`
      : "";
});
</script>

<template>
  <aside
    v-if="
      announcementState.unreadCount > 0 &&
      noticeKey &&
      dismissed !== noticeKey &&
      !route.path.startsWith('/announcements')
    "
    class="announcement-notice"
    aria-label="未读系统公告"
    aria-live="polite"
  >
    <Bell :size="19" aria-hidden="true" />
    <RouterLink
      :to="
        newestUnread ? `/announcements/${newestUnread.id}` : '/announcements'
      "
    >
      <strong>系统公告 · {{ announcementState.unreadCount }} 条未读</strong>
      <span>{{ newestUnread?.title || "查看全部公告" }}</span>
    </RouterLink>
    <button
      type="button"
      class="btn icon"
      aria-label="稍后阅读公告"
      @click="dismissed = noticeKey"
    >
      <X :size="17" />
    </button>
  </aside>
</template>

<style scoped>
.announcement-notice {
  position: fixed;
  z-index: 50;
  right: 24px;
  bottom: 24px;
  display: flex;
  align-items: center;
  gap: 12px;
  width: min(380px, calc(100vw - 32px));
  padding: 14px 12px 14px 16px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  color: var(--text);
  box-shadow: 0 8px 28px #00000012;
}
.announcement-notice > svg {
  flex-shrink: 0;
  color: var(--accent);
}
.announcement-notice a {
  min-width: 0;
  flex: 1;
  color: inherit;
  text-decoration: none;
}
.announcement-notice strong,
.announcement-notice span {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.announcement-notice strong {
  font-size: 13px;
}
.announcement-notice span {
  margin-top: 4px;
  font-size: 13px;
  color: var(--muted);
}
.announcement-notice button {
  flex-shrink: 0;
  min-width: 44px;
  min-height: 44px;
}
@media (max-width: 900px) {
  .announcement-notice {
    right: 16px;
    bottom: calc(76px + env(safe-area-inset-bottom, 0px));
  }
}
</style>
