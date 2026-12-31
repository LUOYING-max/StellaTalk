<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { Bell, X } from "lucide-vue-next";
import { authState } from "../core/auth/session";
import {
  announcementState,
  startAnnouncementPolling,
  safeAnnouncementUrl,
  markAnnouncementRead,
  type Announcement,
} from "../core/announcements";
import {
  announcementDay,
  hasShownDailyAnnouncement,
  rememberDailyAnnouncement,
} from "../core/announcements/daily-reminder";
import AppDialog from "./AppDialog.vue";

const props = withDefaults(defineProps<{ paused?: boolean }>(), {
  paused: false,
});
const route = useRoute();
const dismissed = ref("");
const daily = ref<Announcement | null>(null);
const day = ref(announcementDay());
const visible = ref(document.visibilityState !== "hidden");
const dailySource = computed(() => announcementState.dailyAnnouncement);
const dailyAction = computed(() =>
  safeAnnouncementUrl(daily.value?.actionUrl ?? null),
);
const allowed = computed(
  () =>
    !props.paused && visible.value && !route.path.startsWith("/announcements"),
);
let stop: (() => void) | undefined;
watch(
  () => [authState.user?.id, authState.accessToken],
  () => {
    stop?.();
    dismissed.value = "";
    daily.value = null;
    stop = startAnnouncementPolling();
  },
  { immediate: true },
);
watch(
  [dailySource, day, allowed, () => authState.user?.id],
  async ([item, currentDay, canShow, accountId]) => {
    if (!canShow || !item?.dailyReminder || !accountId) {
      daily.value = null;
      return;
    }
    if (daily.value?.id === item.id) {
      daily.value = item;
      return;
    }
    if (hasShownDailyAnnouncement(accountId, currentDay)) return;
    daily.value = item;
    await nextTick();
    if (
      daily.value === item &&
      allowed.value &&
      authState.user?.id === accountId
    )
      rememberDailyAnnouncement(accountId, currentDay);
  },
  { immediate: true, flush: "post" },
);
function onVisible() {
  visible.value = document.visibilityState !== "hidden";
  day.value = announcementDay();
}
function closeDaily() {
  const item = daily.value;
  daily.value = null;
  if (item && !item.readAt)
    void markAnnouncementRead(item.id, item.publicationVersion).catch(() => {});
}
onMounted(() => document.addEventListener("visibilitychange", onVisible));
onUnmounted(() => {
  stop?.();
  document.removeEventListener("visibilitychange", onVisible);
});
const newestUnread = computed(() =>
  announcementState.items.find((item) => !item.readAt && !item.dailyReminder),
);
const noticeKey = computed(() => {
  const item = newestUnread.value;
  return item
    ? `${item.id}:${item.publicationVersion ?? item.publishedAt}`
    : announcementState.unreadCount >
        announcementState.items.filter((entry) => !entry.readAt).length
      ? `unread:${announcementState.unreadCount}`
      : "";
});
</script>

<template>
  <aside
    v-if="
      announcementState.unreadCount > 0 &&
      allowed &&
      !daily &&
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
  <AppDialog
    v-if="daily"
    :title="daily.title"
    centered
    :z-index="1600"
    @close="closeDaily"
  >
    <div class="daily-announcement-content">{{ daily.content }}</div>
    <template #footer>
      <a
        v-if="dailyAction && daily.actionLabel"
        class="btn secondary"
        :href="dailyAction"
        target="_blank"
        rel="noopener noreferrer"
        >{{ daily.actionLabel }}</a
      >
      <button type="button" class="btn primary" @click="closeDaily">
        今天不再提醒
      </button>
    </template>
  </AppDialog>
</template>

<style scoped>
.announcement-notice {
  position: fixed;
  z-index: 50;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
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
.daily-announcement-content {
  margin-bottom: 18px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 14px;
  line-height: 1.8;
}
</style>
