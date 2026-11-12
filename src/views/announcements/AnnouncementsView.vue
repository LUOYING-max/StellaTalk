<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from "vue";
import { useRoute } from "vue-router";
import {
  ArrowLeft,
  Bell,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from "lucide-vue-next";
import {
  announcementState,
  getAnnouncement,
  markAnnouncementRead,
  refreshAnnouncements,
  safeAnnouncementUrl,
  type Announcement,
} from "../../core/announcements";
import { authState } from "../../core/auth/session";

const route = useRoute();
const detail = ref<Announcement>();
const loading = ref(false);
const error = ref("");
const readError = ref("");
let request: AbortController | undefined;
const actionUrl = computed(() =>
  safeAnnouncementUrl(detail.value?.actionUrl || null),
);
function formatDate(value: string) {
  return new Date(value).toLocaleString("zh-CN", { hour12: false });
}
async function acknowledge(item: Announcement) {
  readError.value = "";
  const accountId = authState.user?.id;
  const token = authState.accessToken;
  try {
    await markAnnouncementRead(item.id, item.publicationVersion);
    if (
      detail.value === item &&
      authState.user?.id === accountId &&
      authState.accessToken === token
    )
      detail.value.readAt = new Date().toISOString();
  } catch (cause) {
    if (
      detail.value === item &&
      authState.user?.id === accountId &&
      authState.accessToken === token
    )
      readError.value =
        cause instanceof Error && cause.message.includes("已更新")
          ? "公告已更新，请刷新并阅读最新内容。"
          : "已读状态未保存，请检查网络后重试。";
  }
}
async function load() {
  request?.abort();
  const current = new AbortController();
  request = current;
  detail.value = undefined;
  error.value = "";
  readError.value = "";
  const id = typeof route.params.id === "string" ? route.params.id : "";
  if (!id) {
    loading.value = false;
    await refreshAnnouncements();
    return;
  }
  loading.value = true;
  try {
    const item = await getAnnouncement(id, current.signal);
    if (request !== current || current.signal.aborted) return;
    detail.value = item;
    if (!detail.value.readAt) void acknowledge(detail.value);
  } catch (cause) {
    if (request === current && !current.signal.aborted)
      error.value =
        cause instanceof Error ? cause.message : "公告暂时无法读取。";
  } finally {
    if (request === current) loading.value = false;
  }
}
watch(
  () => [route.params.id, authState.user?.id, authState.accessToken],
  () => void load(),
  { immediate: true },
);
onUnmounted(() => request?.abort());
</script>

<template>
  <div class="page announcements-page">
    <header class="announcements-heading">
      <div>
        <h1>系统公告</h1>
        <p>版本发布、服务调整与使用提醒</p>
      </div>
      <button
        class="btn"
        type="button"
        :disabled="loading || announcementState.loading"
        @click="load"
      >
        <RefreshCw :size="16" />刷新
      </button>
    </header>
    <template v-if="route.params.id">
      <RouterLink class="back-link" to="/announcements"
        ><ArrowLeft :size="16" />全部公告</RouterLink
      >
      <p v-if="loading" role="status" class="empty-state">正在读取公告…</p>
      <div v-else-if="error" role="alert" class="announcement-error">
        {{ error }}<button class="btn small" @click="load">重试</button>
      </div>
      <article v-else-if="detail" class="announcement-detail">
        <div class="announcement-meta">
          <span v-if="detail.level === 'important'" class="important">重要</span
          ><time :datetime="detail.publishedAt">{{
            formatDate(detail.publishedAt)
          }}</time>
        </div>
        <h2>{{ detail.title }}</h2>
        <p class="announcement-content">{{ detail.content }}</p>
        <a
          v-if="actionUrl && detail.actionLabel"
          class="btn primary announcement-action"
          :href="actionUrl"
          target="_blank"
          rel="noopener noreferrer"
          >{{ detail.actionLabel }}</a
        >
        <p v-if="readError" class="announcement-error" role="alert">
          {{ readError
          }}<button class="btn small" @click="acknowledge(detail!)">
            重试保存
          </button>
        </p>
      </article>
    </template>
    <template v-else>
      <p class="announcement-count" role="status">
        {{
          announcementState.unreadCount
            ? `${announcementState.unreadCount} 条未读公告`
            : "暂无未读公告"
        }}
      </p>
      <div
        v-if="announcementState.error"
        class="announcement-error"
        role="alert"
      >
        {{ announcementState.error
        }}<button class="btn small" @click="load">重试</button>
      </div>
      <p
        v-if="announcementState.loading && !announcementState.ready"
        class="empty-state"
        role="status"
      >
        正在加载公告…
      </p>
      <div
        v-else-if="!announcementState.items.length && !announcementState.error"
        class="empty-state"
      >
        <Bell :size="32" />
        <h2>暂时没有公告</h2>
        <p>新的版本与服务消息会在这里告诉你。</p>
      </div>
      <ul v-else class="announcement-list">
        <li
          v-for="item in announcementState.items"
          :key="`${item.id}:${item.publishedAt}`"
        >
          <RouterLink :to="`/announcements/${item.id}`">
            <div class="announcement-meta">
              <span v-if="!item.readAt" class="unread">未读</span
              ><span v-if="item.level === 'important'" class="important"
                >重要</span
              ><time :datetime="item.publishedAt">{{
                formatDate(item.publishedAt)
              }}</time>
            </div>
            <h2>{{ item.title }}</h2>
            <p>{{ item.content }}</p>
            <span class="read-link">查看公告<ChevronRight :size="15" /></span>
          </RouterLink>
        </li>
      </ul>
      <nav
        v-if="announcementState.totalPages > 1"
        class="announcement-pagination"
        aria-label="公告分页"
      >
        <button
          class="btn"
          :disabled="announcementState.loading || announcementState.page === 0"
          @click="refreshAnnouncements(announcementState.page - 1)"
        >
          <ChevronLeft :size="16" />上一页
        </button>
        <span
          >{{ announcementState.page + 1 }} /
          {{ announcementState.totalPages }}</span
        >
        <button
          class="btn"
          :disabled="
            announcementState.loading ||
            announcementState.page + 1 >= announcementState.totalPages
          "
          @click="refreshAnnouncements(announcementState.page + 1)"
        >
          下一页<ChevronRight :size="16" />
        </button>
      </nav>
    </template>
  </div>
</template>

<style scoped>
.announcements-page {
  max-width: 880px;
  width: 100%;
  margin: 0 auto;
}
.announcements-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 24px;
}
.announcements-heading h1 {
  margin: 0 0 8px;
  font-size: 24px;
}
.announcements-heading p,
.announcement-count {
  color: var(--muted);
  font-size: 13px;
}
.announcements-heading p {
  margin: 0;
}
.back-link {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: var(--muted);
  margin-bottom: 20px;
  min-height: 44px;
  text-decoration: none;
}
.announcement-list {
  list-style: none;
  padding: 0;
  margin: 0;
}
.announcement-list li {
  border-bottom: 1px solid var(--line);
}
.announcement-list a {
  display: block;
  padding: 24px 0;
  text-decoration: none;
  color: var(--text);
}
.announcement-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  color: var(--muted);
  font-size: 12px;
}
.announcement-meta .unread {
  color: var(--accent);
  font-weight: 600;
}
.important {
  color: #b64e43;
  background: #b64e4310;
  border-radius: 4px;
  padding: 2px 6px;
}
.announcement-list h2 {
  margin: 12px 0 8px;
  font-size: 18px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.announcement-list p {
  color: var(--muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  font-size: 14px;
  line-height: 1.7;
  margin: 0;
  overflow-wrap: anywhere;
}
.read-link {
  display: flex;
  align-items: center;
  gap: 3px;
  margin-top: 14px;
  color: var(--accent);
  font-size: 13px;
}
.announcement-detail {
  padding: 28px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
}
.announcement-detail h2 {
  font-size: 24px;
  line-height: 1.5;
  margin: 16px 0 24px;
  overflow-wrap: anywhere;
}
.announcement-content {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  line-height: 1.9;
  font-size: 15px;
  margin: 0;
}
.announcement-action {
  display: inline-flex;
  margin-top: 28px;
  text-decoration: none;
}
.announcement-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  color: var(--danger);
  font-size: 14px;
  padding: 14px 0;
}
.empty-state {
  padding: 60px 16px;
  text-align: center;
  color: var(--muted);
}
.empty-state h2 {
  font-size: 18px;
  color: var(--text);
}
.empty-state p {
  font-size: 14px;
}
.announcement-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  margin: 28px 0;
  font-size: 13px;
  color: var(--muted);
}
@media (max-width: 600px) {
  .announcements-heading h1 {
    font-size: 22px;
  }
  .announcements-heading {
    margin-bottom: 16px;
  }
  .announcement-detail {
    padding: 20px 16px;
  }
  .announcement-detail h2 {
    font-size: 21px;
  }
  .announcement-pagination {
    gap: 10px;
  }
}
</style>
