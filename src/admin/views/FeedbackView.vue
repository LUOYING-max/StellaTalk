<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  Camera,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  MessageSquareText,
  RefreshCw,
  Send,
  X,
} from "lucide-vue-next";
import { adminApi } from "../api";
import { adminSession } from "../session";
import { navigateAdminFeedbackBack } from "../feedback-navigation";
import { prepareCover } from "../../core/media/cover";
import { feedbackSubmission } from "../../core/feedback/types";
import FeedbackAttachments from "../../components/FeedbackAttachments.vue";
import type {
  AdminFeedbackDetail,
  AdminFeedbackPage,
  AdminFeedbackThread,
} from "../types";
import AdminState from "../components/AdminState.vue";
import officialAvatarUrl from "../../../public/favicon.png";

const route = useRoute(),
  router = useRouter();
const routeThread = computed(() =>
  typeof route.query.thread === "string" ? route.query.thread : "",
);
const result = ref<AdminFeedbackPage | null>(null);
const page = ref(0);
const selected = ref<AdminFeedbackThread | null>(null);
const detail = ref<AdminFeedbackDetail | null>(null);
const detailPage = ref(0);
const loading = ref(false);
const detailLoading = ref(false);
const sending = ref(false);
const error = ref("");
const detailError = ref("");
const mutationError = ref("");
const notice = ref("");
const drafts = ref<Record<string, string>>({});
const replyImages = ref<Record<string, { dataUrl: string; name: string }[]>>(
  {},
);
const imageInput = ref<HTMLInputElement>();
const cameraInput = ref<HTMLInputElement>();
const chatScroller = ref<HTMLElement>();
const replyInput = ref<HTMLTextAreaElement>();
const draft = computed({
  get: () => (selected.value ? (drafts.value[selected.value.id] ?? "") : ""),
  set: (value: string) => {
    if (selected.value) drafts.value[selected.value.id] = value;
  },
});
const replyImageList = computed(() =>
  selected.value ? (replyImages.value[selected.value.id] ?? []) : [],
);
const characterCount = computed(() => Array.from(draft.value).length);
const canSend = computed(
  () =>
    !!selected.value &&
    !sending.value &&
    (!!draft.value.trim() || replyImageList.value.length > 0) &&
    characterCount.value <= 4000,
);
const submissions = new Map<string, ReturnType<typeof feedbackSubmission>>();
let listRequest: AbortController | undefined;
let detailRequest: AbortController | undefined;
let sendRequest: AbortController | undefined;
let revision = 0;
let alive = true;

function captureScope() {
  const current = revision,
    id = adminSession.identity?.id;
  return () =>
    alive &&
    current === revision &&
    adminSession.status === "authenticated" &&
    adminSession.identity?.id === id;
}
async function load(silent = false) {
  if (adminSession.status !== "authenticated" || (silent && loading.value))
    return;
  const currentScope = captureScope();
  listRequest?.abort();
  const request = new AbortController();
  listRequest = request;
  loading.value = true;
  try {
    const response = await adminApi.feedback(page.value, 20, request.signal);
    if (!currentScope() || request.signal.aborted || listRequest !== request)
      return;
    result.value = response;
    error.value = "";
    if (routeThread.value && !selected.value) openThread(routeThread.value);
  } catch (cause) {
    if (
      currentScope() &&
      !request.signal.aborted &&
      listRequest === request &&
      !silent
    )
      error.value =
        cause instanceof Error ? cause.message : "反馈列表加载失败，请重试。";
  } finally {
    if (currentScope() && listRequest === request) {
      loading.value = false;
      listRequest = undefined;
    }
  }
}
async function loadDetail(
  messagePage = detailPage.value,
  silent = false,
  newest = false,
) {
  if (
    !selected.value ||
    adminSession.status !== "authenticated" ||
    (silent && detailLoading.value)
  )
    return;
  const id = selected.value.id,
    currentScope = captureScope();
  detailRequest?.abort();
  const request = new AbortController();
  detailRequest = request;
  detailPage.value = messagePage;
  detailLoading.value = true;
  try {
    const response = await adminApi.feedbackDetail(
      id,
      messagePage,
      request.signal,
    );
    if (
      !currentScope() ||
      request.signal.aborted ||
      detailRequest !== request ||
      selected.value?.id !== id
    )
      return;
    if (response.thread.id !== id || !Array.isArray(response.messages))
      throw new Error("反馈详情暂时无法读取。");
    if (
      newest &&
      response.totalPages > 1 &&
      messagePage < response.totalPages - 1
    ) {
      selected.value = response.thread;
      void loadDetail(response.totalPages - 1);
      return;
    }
    const element = chatScroller.value;
    const previousTop = element?.scrollTop ?? 0;
    const stick =
      !silent ||
      !element ||
      element.scrollHeight - element.clientHeight - previousTop < 80;
    detail.value = response;
    selected.value = response.thread;
    detailError.value = "";
    if (stick) scrollChatToBottom();
    else
      void nextTick(() => {
        if (
          element &&
          currentScope() &&
          selected.value?.id === id &&
          chatScroller.value === element
        )
          element.scrollTop = previousTop;
      });
  } catch (cause) {
    if (
      currentScope() &&
      !request.signal.aborted &&
      detailRequest === request &&
      !silent
    )
      detailError.value =
        cause instanceof Error ? cause.message : "反馈详情加载失败，请重试。";
  } finally {
    if (currentScope() && detailRequest === request) {
      detailLoading.value = false;
      detailRequest = undefined;
    }
  }
}
function openThread(
  id: string,
  thread = result.value?.items.find((item) => item.id === id),
) {
  if (selected.value?.id === id) return;
  detailRequest?.abort();
  selected.value = thread ?? {
    id,
    userId: "",
    username: "",
    displayName: "用户反馈",
    preview: "",
    createdAt: "",
    updatedAt: "",
    lastSenderRole: "user",
    messageCount: 0,
    unreadCount: 0,
    needsReply: false,
  };
  detail.value = null;
  detailError.value = mutationError.value = notice.value = "";
  void loadDetail(
    Math.max(0, Math.ceil((thread?.messageCount ?? 0) / 50) - 1),
    false,
    !thread,
  );
}
function select(thread: AdminFeedbackThread) {
  if (sending.value || selected.value?.id === thread.id) return;
  openThread(thread.id, thread);
  const target = { path: "/feedback", query: { thread: thread.id } };
  if (routeThread.value) void router.replace(target);
  else void router.push(target);
}
function closeConversation() {
  void navigateAdminFeedbackBack(router);
}
watch(routeThread, (id) => {
  if (id) openThread(id);
  else {
    detailRequest?.abort();
    detailRequest = undefined;
    detailLoading.value = false;
    selected.value = null;
    detail.value = null;
    detailError.value = mutationError.value = notice.value = "";
  }
});
function resizeReply() {
  const input = replyInput.value;
  if (!input) return;
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 150)}px`;
}
watch(draft, () => void nextTick(resizeReply));
function scrollChatToBottom() {
  void nextTick(() => {
    const element = chatScroller.value;
    if (element) element.scrollTop = element.scrollHeight;
  });
}
function userInitial(thread = selected.value) {
  return (thread?.displayName || thread?.username || "用").slice(0, 1);
}
function inboxTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  if (date.toDateString() === today.toDateString())
    return date.toLocaleTimeString("zh-CN", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  return `${date.getMonth() + 1}/${date.getDate()}`;
}
function messageTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
function showMessageTime(index: number) {
  const messages = detail.value?.messages;
  if (!messages?.length) return false;
  if (index === 0) return true;
  return (
    Date.parse(messages[index]!.createdAt) -
      Date.parse(messages[index - 1]!.createdAt) >
    5 * 60_000
  );
}
async function loadAttachment(id: string) {
  const response = await adminApi.feedbackAttachment(id);
  if (!response.dataUrl?.startsWith("data:image/"))
    throw new Error("图片暂时无法读取。");
  return response.dataUrl;
}
async function pickImages(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  const thread = selected.value;
  if (!thread || !files.length || sending.value) return;
  const currentScope = captureScope();
  const current = replyImages.value[thread.id] ?? [];
  if (current.length + files.length > 4) {
    mutationError.value = "每条回复最多添加 4 张图片。";
    return;
  }
  mutationError.value = "";
  const next = [...current];
  for (const file of files) {
    try {
      const dataUrl = await prepareCover(file, {
        maxLength: 500_000,
        inputTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      });
      if (!currentScope()) return;
      if (next.length >= 4) break;
      next.push({ dataUrl, name: file.name.slice(0, 100) || "图片" });
    } catch (cause) {
      if (!currentScope()) return;
      mutationError.value =
        cause instanceof Error ? cause.message : "图片处理失败，请重试。";
      break;
    }
  }
  if (currentScope())
    replyImages.value = { ...replyImages.value, [thread.id]: next };
}
function removeReplyImage(index: number) {
  const thread = selected.value;
  if (!thread) return;
  replyImages.value = {
    ...replyImages.value,
    [thread.id]: (replyImages.value[thread.id] ?? []).filter(
      (_, position) => position !== index,
    ),
  };
}
async function send() {
  if (!selected.value || sending.value) return;
  const id = selected.value.id,
    currentScope = captureScope();
  mutationError.value = "";
  notice.value = "";
  try {
    const attachments = replyImageList.value.map((item) => ({
      dataUrl: item.dataUrl,
    }));
    const submission = feedbackSubmission(
      draft.value,
      id,
      submissions.get(id),
      attachments,
    );
    submissions.set(id, submission);
    const request = new AbortController();
    sendRequest = request;
    sending.value = true;
    const accepted = await adminApi.replyToFeedback(
      id,
      {
        body: submission.body,
        clientRequestId: submission.clientRequestId,
        attachments: submission.attachments,
      },
      request.signal,
    );
    if (!currentScope() || request.signal.aborted || selected.value?.id !== id)
      return;
    if (
      !accepted?.id ||
      !Number.isInteger(accepted.sequence) ||
      accepted.sequence < 1
    )
      throw new Error("发送结果暂时无法确认，请重试。");
    drafts.value[id] = "";
    replyImages.value = { ...replyImages.value, [id]: [] };
    submissions.delete(id);
    notice.value = "回复已发送，用户将在反馈中收到未读提醒。";
    await Promise.allSettled([
      loadDetail(Math.max(0, Math.floor((accepted.sequence - 1) / 50))),
      load(true),
    ]);
  } catch (cause) {
    if (currentScope())
      mutationError.value =
        cause instanceof Error
          ? cause.message
          : "发送失败，回复已保留，请重试。";
  } finally {
    if (currentScope()) {
      sending.value = false;
      sendRequest = undefined;
    }
  }
}
function reset() {
  revision++;
  listRequest?.abort();
  detailRequest?.abort();
  sendRequest?.abort();
  listRequest = detailRequest = sendRequest = undefined;
  result.value = null;
  selected.value = null;
  detail.value = null;
  drafts.value = {};
  replyImages.value = {};
  submissions.clear();
  page.value = detailPage.value = 0;
  loading.value = detailLoading.value = sending.value = false;
  error.value = detailError.value = mutationError.value = notice.value = "";
  if (adminSession.status === "authenticated") {
    if (routeThread.value) openThread(routeThread.value);
    void load();
  }
}
watch(() => [adminSession.status, adminSession.identity?.id], reset, {
  immediate: true,
  flush: "sync",
});
watch(page, () => void load());
function refresh() {
  if (
    !alive ||
    document.visibilityState === "hidden" ||
    adminSession.status !== "authenticated"
  )
    return;
  void load(true);
  void loadDetail(detailPage.value, true);
}
const timer = setInterval(refresh, 30_000);
document.addEventListener("visibilitychange", refresh);
window.addEventListener("online", refresh);
onBeforeUnmount(() => {
  alive = false;
  revision++;
  clearInterval(timer);
  listRequest?.abort();
  detailRequest?.abort();
  sendRequest?.abort();
  document.removeEventListener("visibilitychange", refresh);
  window.removeEventListener("online", refresh);
});
</script>

<template>
  <section class="admin-feedback" :class="{ 'is-conversation': !!routeThread }">
    <header class="feedback-page-heading">
      <div>
        <h1>用户反馈</h1>
        <p>查看用户的问题与建议，在这里回复。</p>
      </div>
      <button
        class="admin-button"
        type="button"
        :disabled="loading || detailLoading"
        @click="
          load();
          loadDetail();
        "
      >
        <RefreshCw :size="16" />刷新
      </button>
    </header>
    <AdminState
      v-if="loading && !result && !routeThread"
      kind="loading"
      title="正在加载反馈"
    />
    <AdminState
      v-else-if="error && !result && !routeThread"
      kind="error"
      title="反馈暂时无法加载"
      :message="error"
      @retry="load()"
    />
    <div v-else class="feedback-workspace">
      <section class="admin-card feedback-inbox" aria-label="用户反馈列表">
        <header class="feedback-panel-heading">
          <h2>反馈收件箱</h2>
          <span>{{ result?.total ?? 0 }} 条</span>
        </header>
        <div v-if="error" class="feedback-error" role="alert">
          {{ error
          }}<button type="button" class="admin-button" @click="load()">
            重试
          </button>
        </div>
        <p v-if="!result?.items.length" class="feedback-empty">
          暂时没有用户反馈。
        </p>
        <div v-else class="feedback-inbox-list">
          <button
            v-for="thread in result.items"
            :key="thread.id"
            class="feedback-inbox-item"
            :class="{ selected: selected?.id === thread.id }"
            :aria-pressed="selected?.id === thread.id"
            :disabled="sending"
            type="button"
            @click="select(thread)"
          >
            <span
              class="feedback-chat-avatar feedback-inbox-avatar"
              aria-hidden="true"
              >{{ userInitial(thread) }}</span
            >
            <span class="feedback-inbox-copy">
              <span class="feedback-user-row">
                <strong>{{ thread.displayName || thread.username }}</strong>
                <time :datetime="thread.updatedAt">{{
                  inboxTime(thread.updatedAt)
                }}</time>
              </span>
              <span class="feedback-item-footer">
                <span class="feedback-preview">{{
                  thread.preview || "[图片]"
                }}</span>
                <span
                  class="feedback-status"
                  :class="{ pending: thread.needsReply }"
                  >{{ thread.needsReply ? "待回复" : "已回复" }}</span
                >
              </span>
            </span>
          </button>
        </div>
        <nav
          v-if="result && result.totalPages > 1"
          class="feedback-pagination"
          aria-label="反馈收件箱分页"
        >
          <button
            class="admin-button"
            type="button"
            :disabled="loading || page === 0"
            aria-label="上一页反馈"
            @click="page--"
          >
            <ChevronLeft :size="17" /></button
          ><span>{{ page + 1 }} / {{ result.totalPages }}</span
          ><button
            class="admin-button"
            type="button"
            :disabled="loading || page + 1 >= result.totalPages"
            aria-label="下一页反馈"
            @click="page++"
          >
            <ChevronRight :size="17" />
          </button>
        </nav>
      </section>
      <section class="admin-card feedback-conversation" aria-label="反馈会话">
        <div v-if="!selected" class="feedback-no-selection">
          <MessageSquareText :size="32" />
          <h2>选择一条反馈</h2>
          <p>在左侧选择用户，查看完整记录并回复。</p>
        </div>
        <template v-else>
          <header class="feedback-panel-heading feedback-chat-heading">
            <button
              type="button"
              class="feedback-chat-back"
              aria-label="返回反馈收件箱"
              @click="closeConversation"
            >
              <ArrowLeft :size="21" />
            </button>
            <div class="feedback-chat-user">
              <span class="feedback-chat-avatar" aria-hidden="true">{{
                userInitial()
              }}</span>
              <div>
                <h2>{{ selected.displayName || selected.username }}</h2>
                <p>@{{ selected.username }}</p>
              </div>
            </div>
            <button
              type="button"
              class="feedback-chat-refresh"
              aria-label="刷新反馈会话"
              :disabled="detailLoading"
              @click="loadDetail()"
            >
              <RefreshCw :size="19" />
            </button>
          </header>

          <div ref="chatScroller" class="feedback-chat-scroll">
            <div class="feedback-chat-thread" aria-label="反馈消息记录">
              <p
                v-if="detailLoading && !detail"
                role="status"
                class="feedback-empty"
              >
                正在加载消息…
              </p>
              <div v-if="detailError" class="feedback-error" role="alert">
                {{ detailError
                }}<button
                  type="button"
                  class="admin-button"
                  @click="loadDetail()"
                >
                  重试加载
                </button>
              </div>
              <p
                v-if="detail && !detail.messages.length"
                class="feedback-empty"
              >
                用户还没有留言。
              </p>
              <template v-if="detail">
                <nav
                  v-if="detail.totalPages > 1"
                  class="feedback-chat-pagination"
                  aria-label="反馈消息分页"
                >
                  <button
                    class="admin-button"
                    type="button"
                    :disabled="detailLoading || detail.page === 0"
                    @click="loadDetail(detail.page - 1)"
                  >
                    <ChevronLeft :size="15" />更早
                  </button>
                  <span>{{ detail.page + 1 }} / {{ detail.totalPages }}</span>
                  <button
                    class="admin-button"
                    type="button"
                    :disabled="
                      detailLoading || detail.page + 1 >= detail.totalPages
                    "
                    @click="loadDetail(detail.page + 1)"
                  >
                    更新<ChevronRight :size="15" />
                  </button>
                </nav>
                <template
                  v-for="(message, index) in detail.messages"
                  :key="message.id"
                >
                  <p v-if="showMessageTime(index)" class="feedback-chat-time">
                    {{ messageTime(message.createdAt) }}
                  </p>
                  <article
                    class="feedback-chat-row"
                    :class="message.senderRole === 'admin' ? 'mine' : 'theirs'"
                  >
                    <span
                      v-if="message.senderRole !== 'admin'"
                      class="feedback-chat-avatar"
                      aria-hidden="true"
                      >{{ userInitial() }}</span
                    >
                    <div class="feedback-chat-bubble">
                      <p v-if="message.body" class="feedback-chat-body">
                        {{ message.body }}
                      </p>
                      <FeedbackAttachments
                        v-if="message.attachments?.length"
                        :attachments="message.attachments"
                        :loader="loadAttachment"
                      />
                    </div>
                    <img
                      v-if="message.senderRole === 'admin'"
                      class="feedback-chat-avatar official"
                      :src="officialAvatarUrl"
                      alt="官方"
                    />
                  </article>
                </template>
              </template>
            </div>
          </div>

          <form class="feedback-chat-composer" @submit.prevent="send">
            <div v-if="replyImageList.length" class="feedback-reply-images">
              <div
                v-for="(image, index) in replyImageList"
                :key="index"
                class="feedback-reply-image"
              >
                <img :src="image.dataUrl" :alt="image.name" />
                <button
                  type="button"
                  aria-label="移除回复图片"
                  :disabled="sending"
                  @click="removeReplyImage(index)"
                >
                  <X :size="13" />
                </button>
              </div>
            </div>
            <div class="feedback-chat-input">
              <textarea
                id="admin-feedback-reply"
                ref="replyInput"
                v-model="draft"
                rows="1"
                :disabled="sending"
                :aria-invalid="characterCount > 4000"
                aria-label="回复用户"
                placeholder="输入回复…"
                @keydown.enter.exact.prevent="send"
              ></textarea>
              <div class="feedback-chat-tools">
                <button
                  type="button"
                  aria-label="添加回复图片"
                  title="添加图片"
                  :disabled="sending || replyImageList.length >= 4"
                  @click="imageInput?.click()"
                >
                  <ImagePlus :size="20" />
                </button>
                <button
                  type="button"
                  aria-label="拍摄回复照片"
                  title="拍照"
                  :disabled="sending || replyImageList.length >= 4"
                  @click="cameraInput?.click()"
                >
                  <Camera :size="20" />
                </button>
                <button
                  type="submit"
                  class="feedback-chat-send"
                  aria-label="发送回复"
                  :disabled="!canSend"
                >
                  <Send :size="18" />
                </button>
              </div>
            </div>
            <div class="feedback-chat-meta">
              <span :class="{ 'feedback-over-limit': characterCount > 4000 }"
                >{{ characterCount }} / 4000 字</span
              >
              <span v-if="mutationError" role="alert" class="feedback-error">
                {{ mutationError }} 回复内容已保留。
              </span>
              <span v-else-if="notice" role="status" class="feedback-notice">
                {{ notice }}
              </span>
              <span v-else-if="sending" class="feedback-username"
                >正在发送…</span
              >
            </div>
            <input
              ref="imageInput"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              multiple
              hidden
              aria-label="选择回复图片"
              @change="pickImages"
            />
            <input
              ref="cameraInput"
              type="file"
              accept="image/*"
              capture="environment"
              hidden
              aria-label="拍摄回复照片文件"
              @change="pickImages"
            />
          </form>
        </template>
      </section>
    </div>
  </section>
</template>

<style scoped>
.admin-feedback {
  --feedback-accent: #9882b9;
  --feedback-line: #e5e2e7;
  --feedback-canvas: #faf8fb;
  --feedback-muted: #8c8793;
}
.feedback-page-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}
.feedback-page-heading h1 {
  margin: 0 0 5px;
  font-size: 25px;
  letter-spacing: -0.5px;
}
.feedback-page-heading p {
  margin: 0;
  color: var(--feedback-muted);
  font-size: 12px;
}
.feedback-workspace {
  display: grid;
  grid-template-columns: minmax(250px, 0.8fr) minmax(0, 1.5fr);
  gap: 18px;
  align-items: start;
}
.feedback-inbox,
.feedback-conversation {
  min-width: 0;
  padding: 0;
  border: 1px solid var(--feedback-line);
  border-radius: 18px;
  overflow: hidden;
}
.feedback-conversation {
  display: flex;
  flex-direction: column;
  height: clamp(560px, calc(100dvh - 180px), 860px);
  background: var(--feedback-canvas);
}
.feedback-panel-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 52px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--feedback-line);
}
.feedback-panel-heading h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.feedback-panel-heading > span,
.feedback-panel-heading p {
  margin: 0;
  font-size: 11px;
  color: var(--feedback-muted);
}
.feedback-inbox-list {
  display: grid;
  max-height: calc(100dvh - 260px);
  overflow-y: auto;
}
.feedback-inbox-item {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  min-height: 78px;
  padding: 13px 15px;
  border: 0;
  border-bottom: 1px solid #f0edf3;
  text-align: left;
  background: transparent;
  color: var(--admin-ink, #272b33);
  cursor: pointer;
}
.feedback-inbox-item:last-child {
  border-bottom: 0;
}
.feedback-inbox-item:hover,
.feedback-inbox-item.selected {
  background: #f4f0f9;
}
.feedback-inbox-item:focus-visible,
.feedback-chat-back:focus-visible,
.feedback-chat-refresh:focus-visible,
.feedback-chat-tools > button:focus-visible {
  outline: 2px solid var(--feedback-accent);
  outline-offset: -3px;
}
.feedback-inbox-copy {
  display: grid;
  flex: 1;
  min-width: 0;
  gap: 5px;
}
.feedback-user-row,
.feedback-item-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}
.feedback-user-row strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
  font-weight: 550;
}
.feedback-user-row time {
  flex-shrink: 0;
  color: var(--feedback-muted);
  font-size: 10px;
}
.feedback-status {
  flex-shrink: 0;
  padding: 2px 6px;
  border-radius: 6px;
  background: #edf4ef;
  color: #728779;
  font-size: 9px;
  line-height: 1.5;
}
.feedback-status.pending {
  background: #fbf0e5;
  color: #a57c49;
}
.feedback-username,
.feedback-pagination {
  color: var(--feedback-muted);
  font-size: 11px;
}
.feedback-preview {
  overflow: hidden;
  color: var(--feedback-muted);
  font-size: 12px;
  line-height: 1.5;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.feedback-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 16px;
  border-top: 1px solid var(--feedback-line);
}
.feedback-no-selection {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 12px;
  flex: 1;
  padding: 24px;
  text-align: center;
  color: #b1a9c1;
}
.feedback-no-selection h2 {
  margin: 0;
  font-size: 17px;
  color: #696172;
}
.feedback-no-selection p,
.feedback-empty {
  color: var(--feedback-muted);
  font-size: 12px;
  line-height: 1.8;
}
.feedback-empty {
  padding: 20px;
}
.feedback-chat-heading {
  flex-shrink: 0;
  gap: 10px;
  min-height: 66px;
  padding: 10px 16px;
  background: var(--admin-panel, #fdfcfd);
}
.feedback-chat-user {
  display: flex;
  align-items: center;
  gap: 11px;
  flex: 1;
  min-width: 0;
}
.feedback-chat-user > div {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.feedback-chat-user h2,
.feedback-chat-user p {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.feedback-chat-user h2 {
  font-size: 15px;
  font-weight: 550;
}
.feedback-chat-back,
.feedback-chat-refresh {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--admin-ink, #272b33);
  cursor: pointer;
}
.feedback-chat-back {
  display: none;
}
.feedback-chat-back:hover,
.feedback-chat-refresh:hover {
  background: var(--admin-soft, #eeecef);
}
.feedback-chat-avatar {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border: 1px solid var(--feedback-line);
  border-radius: 28%;
  object-fit: cover;
  background: #eee7f6;
  color: #826caf;
  font-size: 13px;
  font-weight: 600;
}
.feedback-inbox-avatar,
.feedback-chat-user .feedback-chat-avatar {
  width: 40px;
  height: 40px;
}
.feedback-chat-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 20px 18px 12px;
}
.feedback-chat-thread {
  display: flex;
  flex-direction: column;
  max-width: 760px;
  margin: 0 auto;
}
.feedback-chat-time {
  align-self: center;
  margin: 14px 0 8px;
  color: var(--feedback-muted);
  font-size: 10px;
}
.feedback-chat-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-bottom: 14px;
}
.feedback-chat-row.mine {
  justify-content: flex-end;
}
.feedback-chat-bubble {
  max-width: min(78%, 560px);
  padding: 10px 13px;
  border: 1px solid var(--feedback-line);
  border-radius: 16px;
  background: #fdfcfd;
  overflow-wrap: anywhere;
}
.feedback-chat-row.mine .feedback-chat-bubble {
  border-color: #dbd2e5;
  background: #eee8f3;
}
.feedback-chat-body {
  margin: 0;
  font-size: 14px;
  line-height: 1.75;
  white-space: pre-wrap;
}
.feedback-chat-pagination {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 0 10px;
  color: var(--feedback-muted);
  font-size: 10px;
}
.feedback-chat-composer {
  flex-shrink: 0;
  display: grid;
  gap: 8px;
  padding: 12px 12px 16px;
}
.feedback-chat-input {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--feedback-line);
  border-radius: 20px;
  background: #fdfcfd;
}
.feedback-chat-input:focus-within {
  border-color: #c7b5df;
}
.feedback-chat-input textarea {
  flex: 1;
  min-width: 0;
  min-height: 30px;
  max-height: 150px;
  padding: 5px 2px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--admin-ink, #272b33);
  font: inherit;
  font-size: 15px;
  line-height: 1.5;
  resize: none;
}
.feedback-chat-tools {
  display: flex;
  align-items: center;
  gap: 4px;
}
.feedback-chat-tools > button {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--admin-ink, #272b33);
  cursor: pointer;
}
.feedback-chat-tools > button:hover:not(:disabled) {
  background: #f1edf6;
}
.feedback-chat-tools > button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.feedback-chat-tools .feedback-chat-send {
  width: 40px;
  height: 40px;
  background: var(--feedback-accent);
  color: #fff;
}
.feedback-chat-tools .feedback-chat-send:hover:not(:disabled) {
  background: #8770a9;
}
.feedback-chat-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 10px;
  min-height: 14px;
  padding: 0 6px;
  color: var(--feedback-muted);
  font-size: 10px;
}
.feedback-chat-meta .feedback-error,
.feedback-chat-meta .feedback-notice {
  margin: 0;
  font-size: 10px;
}
.feedback-reply-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.feedback-reply-image {
  position: relative;
}
.feedback-reply-image img {
  display: block;
  width: auto;
  height: auto;
  max-width: 96px;
  max-height: 96px;
  border-radius: 10px;
  object-fit: cover;
}
.feedback-reply-image button {
  position: absolute;
  top: -6px;
  right: -6px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(0 0 0 / 62%);
  color: #fff;
  cursor: pointer;
}
.feedback-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin: 12px 16px;
  color: #ba6777;
  font-size: 12px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.feedback-notice {
  color: #758e7c;
  font-size: 12px;
  line-height: 1.7;
}
.feedback-over-limit {
  color: #ba6777;
}
@media (max-width: 1024px) and (min-width: 761px) {
  .feedback-workspace {
    grid-template-columns: minmax(210px, 0.8fr) minmax(0, 1fr);
    gap: 12px;
  }
  .feedback-inbox-item {
    gap: 8px;
    padding-inline: 11px;
  }
}
@media (max-width: 760px) {
  .feedback-page-heading {
    margin-bottom: 16px;
    gap: 12px;
  }
  .feedback-page-heading h1 {
    font-size: 23px;
  }
  .feedback-page-heading p {
    font-size: 11px;
  }
  .feedback-workspace {
    display: block;
  }
  .feedback-inbox-list {
    max-height: none;
  }
  .feedback-conversation {
    display: none;
  }
  .is-conversation {
    height: 100dvh;
    min-height: 0;
  }
  .is-conversation .feedback-page-heading,
  .is-conversation .feedback-inbox {
    display: none;
  }
  .is-conversation .feedback-workspace {
    height: 100%;
  }
  .is-conversation .feedback-conversation {
    display: flex;
    width: 100%;
    height: 100%;
    border: 0;
    border-radius: 0;
  }
  .feedback-chat-heading {
    padding: max(8px, env(safe-area-inset-top)) 12px 8px;
  }
  .feedback-chat-back {
    display: grid;
    width: 34px;
    height: 34px;
    margin-left: -4px;
  }
  .feedback-chat-user .feedback-chat-avatar {
    width: 38px;
    height: 38px;
  }
  .feedback-chat-scroll {
    padding: 16px 12px 10px;
  }
  .feedback-chat-bubble {
    max-width: 82%;
  }
  .feedback-chat-composer {
    padding-bottom: max(16px, env(safe-area-inset-bottom));
  }
}
</style>
