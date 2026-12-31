<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { useRouter } from "vue-router";
import {
  ArrowLeft,
  Camera,
  ImagePlus,
  RefreshCw,
  Send,
  X,
} from "lucide-vue-next";
import UserAvatar from "../../components/UserAvatar.vue";
import FeedbackAttachments from "../../components/FeedbackAttachments.vue";
import { authState } from "../../core/auth/session";
import { prepareCover } from "../../core/media/cover";
import { navigateBack } from "../../core/platform/navigation";
import {
  feedbackAttachment,
  feedbackErrorMessage,
  feedbackState,
  feedbackSubmission,
  markFeedbackRead,
  refreshConversation,
  refreshFeedback,
  sendFeedback,
  startFeedbackPolling,
  type FeedbackConversationMessage,
  type FeedbackInput,
} from "../../core/feedback";

const router = useRouter();
const state = feedbackState;
const scroller = ref<HTMLElement>();
const imageInput = ref<HTMLInputElement>();
const cameraInput = ref<HTMLInputElement>();
const draft = ref("");
const drafts = ref<{ dataUrl: string; name: string }[]>([]);
const items = ref<FeedbackConversationMessage[]>([]);
const error = ref("");
const sending = ref(false);
const loadingEarlier = ref(false);
const stick = ref(true);
const pending = ref<{
  body: string;
  dataUrls: string[];
  status: "sending";
} | null>(null);
const latestPage = ref(0);
let lastSubmission: (FeedbackInput & { threadId: string }) | undefined;
let stopPolling: (() => void) | undefined;
let revision = 0;
let alive = true;

function captureScope() {
  const current = revision;
  const account = authState.user?.id;
  const token = authState.accessToken;
  return () =>
    alive &&
    revision === current &&
    authState.status === "authenticated" &&
    authState.user?.id === account &&
    authState.accessToken === token;
}

const user = computed(() => authState.user);
const userName = computed(
  () => user.value?.displayName || user.value?.username || "我",
);
const charCount = computed(() => Array.from(draft.value).length);
const hasEarlier = computed(
  () =>
    !!state.conversation &&
    latestPage.value + 1 < state.conversation.totalPages,
);
const canSend = computed(
  () =>
    !sending.value &&
    (!!draft.value.trim() || drafts.value.length > 0) &&
    charCount.value <= 4000,
);

function merge(incoming: readonly FeedbackConversationMessage[]) {
  const merged = new Map(items.value.map((item) => [item.id, item]));
  for (const item of incoming) merged.set(item.id, item);
  items.value = [...merged.values()].sort(
    (a, b) =>
      Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
      a.sequence - b.sequence ||
      a.id.localeCompare(b.id),
  );
}

function scrollToBottom() {
  void nextTick(() => {
    const element = scroller.value;
    if (element) element.scrollTop = element.scrollHeight;
  });
}

function onScroll() {
  const element = scroller.value;
  if (!element) return;
  stick.value =
    element.scrollHeight - element.scrollTop - element.clientHeight < 80;
}

function acknowledge() {
  if (document.visibilityState === "hidden") return;
  const through = new Map<string, number>();
  for (const message of items.value) {
    if (message.senderRole !== "admin") continue;
    const current = through.get(message.threadId) ?? 0;
    if (message.sequence > current)
      through.set(message.threadId, message.sequence);
  }
  for (const [threadId, sequence] of through) {
    void markFeedbackRead(threadId, sequence);
  }
}

async function loadNewest(silent = false) {
  if (loadingEarlier.value) return;
  const currentScope = captureScope();
  const before = items.value.length;
  const conversation = await refreshConversation(0, silent);
  if (!currentScope() || !conversation) return;
  merge([...conversation.items].reverse());
  acknowledge();
  if (!silent || (stick.value && items.value.length !== before))
    scrollToBottom();
}

async function loadEarlier() {
  if (loadingEarlier.value || !hasEarlier.value || !state.conversation) return;
  const currentScope = captureScope();
  loadingEarlier.value = true;
  const element = scroller.value;
  const previousHeight = element?.scrollHeight ?? 0;
  const previousTop = element?.scrollTop ?? 0;
  try {
    const page = latestPage.value + 1;
    const conversation = await refreshConversation(page);
    if (!currentScope() || !conversation) return;
    latestPage.value = page;
    merge([...conversation.items].reverse());
    acknowledge();
    void nextTick(() => {
      if (currentScope() && element)
        element.scrollTop = element.scrollHeight - previousHeight + previousTop;
    });
  } finally {
    if (currentScope()) loadingEarlier.value = false;
  }
}

function timeLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  return new Intl.DateTimeFormat("zh-CN", {
    ...(sameDay ? {} : { month: "numeric", day: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function showSeparator(index: number) {
  if (index === 0) return true;
  const previous = items.value[index - 1]!;
  const current = items.value[index]!;
  return (
    Date.parse(current.createdAt) - Date.parse(previous.createdAt) > 5 * 60_000
  );
}

async function pick(event: Event) {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (!files.length || sending.value) return;
  const currentScope = captureScope();
  if (drafts.value.length + files.length > 4) {
    error.value = "每条消息最多添加 4 张图片。";
    return;
  }
  error.value = "";
  for (const file of files) {
    try {
      const dataUrl = await prepareCover(file, {
        maxLength: 500_000,
        inputTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
      });
      if (!currentScope()) return;
      if (drafts.value.length >= 4) break;
      drafts.value.push({ dataUrl, name: file.name.slice(0, 100) || "图片" });
    } catch (cause) {
      if (!currentScope()) return;
      error.value =
        cause instanceof Error ? cause.message : "图片处理失败，请重试。";
      break;
    }
  }
}

function removeDraft(index: number) {
  drafts.value = drafts.value.filter((_, position) => position !== index);
}

async function submit() {
  if (sending.value) return;
  const currentScope = captureScope();
  const body = draft.value.trim();
  const attachments = drafts.value.map((item) => ({ dataUrl: item.dataUrl }));
  if (!body && !attachments.length) return;
  if (charCount.value > 4000) return;
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
  const threadId = state.conversation?.latestThreadId ?? "";
  let submission: FeedbackInput & { threadId: string };
  try {
    submission = feedbackSubmission(
      body,
      lastSubmission?.threadId ?? threadId,
      lastSubmission,
      attachments,
    );
    // A lost response may still have committed. Retry its original endpoint and ID
    // even when polling has since discovered a new writable thread.
    if (submission !== lastSubmission && submission.threadId !== threadId)
      submission = feedbackSubmission(body, threadId, undefined, attachments);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "请填写反馈内容。";
    return;
  }
  lastSubmission = submission;
  sending.value = true;
  error.value = "";
  pending.value = {
    body: submission.body,
    dataUrls: attachments.map((item) => item.dataUrl),
    status: "sending",
  };
  stick.value = true;
  draft.value = "";
  drafts.value = [];
  scrollToBottom();
  try {
    const accepted = await sendFeedback(
      {
        body: submission.body,
        clientRequestId: submission.clientRequestId,
        attachments: submission.attachments,
      },
      submission.threadId,
    );
    if (!currentScope()) return;
    if (!accepted) throw new Error("发送结果暂时无法确认，请重试。");
    pending.value = null;
    lastSubmission = undefined;
    await loadNewest();
    void refreshFeedback(0, true);
  } catch (cause) {
    if (!currentScope()) return;
    if (
      typeof cause === "object" &&
      cause !== null &&
      "code" in cause &&
      cause.code === "FEEDBACK_LIMIT"
    )
      lastSubmission = undefined;
    pending.value = null;
    draft.value = submission.body;
    drafts.value =
      submission.attachments?.map((item, index) => ({
        dataUrl: item.dataUrl,
        name: `图片 ${index + 1}`,
      })) ?? [];
    error.value = feedbackErrorMessage(cause, "发送失败，内容已保留，请重试。");
  } finally {
    if (currentScope()) sending.value = false;
  }
}

stopPolling = startFeedbackPolling(
  () => {
    revision++;
    items.value = [];
    drafts.value = [];
    pending.value = null;
    draft.value = "";
    error.value = "";
    sending.value = false;
    loadingEarlier.value = false;
    latestPage.value = 0;
    lastSubmission = undefined;
    if (stopPolling) void loadNewest();
  },
  () => void loadNewest(true),
);
void loadNewest();
document.addEventListener("visibilitychange", acknowledge);
onBeforeUnmount(() => {
  alive = false;
  revision++;
  stopPolling?.();
  document.removeEventListener("visibilitychange", acknowledge);
});

async function refresh() {
  await loadNewest();
  void refreshFeedback(0, true);
}
</script>

<template>
  <section class="official-conversation" aria-label="联系官方会话">
    <header class="feedback-header">
      <button
        type="button"
        class="feedback-back"
        aria-label="返回设置"
        @click="navigateBack(router)"
      >
        <ArrowLeft :size="20" />
      </button>
      <img class="feedback-logo" src="/favicon.png" alt="" />
      <div class="feedback-heading">
        <strong>联系官方</strong>
        <span>问题、建议和想说的话，都可以直接告诉我们</span>
      </div>
      <button
        type="button"
        class="feedback-refresh"
        aria-label="刷新反馈"
        :disabled="state.conversationLoading"
        @click="refresh"
      >
        <RefreshCw :size="18" />
      </button>
    </header>

    <div ref="scroller" class="feedback-scroll" @scroll.passive="onScroll">
      <div class="feedback-thread">
        <p v-if="state.conversationError" class="feedback-retry" role="status">
          <span>{{ state.conversationError }}</span>
          <button type="button" class="feedback-link" @click="refresh">
            重试
          </button>
        </p>
        <p
          v-if="
            state.conversationLoading && !items.length && !state.conversation
          "
          class="feedback-muted"
          role="status"
        >
          正在加载会话…
        </p>
        <div v-if="hasEarlier" class="feedback-earlier">
          <button
            type="button"
            class="feedback-link"
            :disabled="loadingEarlier"
            @click="loadEarlier"
          >
            {{ loadingEarlier ? "加载中…" : "加载更早的消息" }}
          </button>
        </div>
        <p
          v-if="
            !items.length &&
            !state.conversationLoading &&
            !state.conversationError
          "
          class="feedback-empty"
        >
          有问题、建议或不顺手的地方？
        </p>

        <template v-for="(message, index) in items" :key="message.id">
          <p v-if="showSeparator(index)" class="feedback-time">
            {{ timeLabel(message.createdAt) }}
          </p>
          <article
            class="feedback-row"
            :class="message.senderRole === 'admin' ? 'official' : 'mine'"
          >
            <img
              v-if="message.senderRole === 'admin'"
              class="feedback-avatar"
              src="/favicon.png"
              alt="官方"
            />
            <div class="feedback-bubble">
              <p v-if="message.body" class="feedback-body">
                {{ message.body }}
              </p>
              <FeedbackAttachments
                v-if="message.attachments?.length"
                :attachments="message.attachments"
                :loader="feedbackAttachment"
              />
            </div>
            <UserAvatar
              v-if="message.senderRole === 'user'"
              :avatar="user?.avatar || ''"
              :name="userName"
              :size="34"
            />
          </article>
        </template>

        <p v-if="pending" class="feedback-time">刚刚</p>
        <article v-if="pending" class="feedback-row mine">
          <div class="feedback-bubble pending">
            <p v-if="pending.body" class="feedback-body">{{ pending.body }}</p>
            <div v-if="pending.dataUrls.length" class="feedback-draft-grid">
              <img
                v-for="(source, index) in pending.dataUrls"
                :key="index"
                :src="source"
                alt="待发送图片"
              />
            </div>
            <span class="feedback-sending">发送中…</span>
          </div>
          <UserAvatar
            :avatar="user?.avatar || ''"
            :name="userName"
            :size="34"
          />
        </article>
      </div>
    </div>

    <form class="feedback-composer" @submit.prevent="submit">
      <div v-if="drafts.length" class="feedback-draft-grid">
        <div
          v-for="(draftImage, index) in drafts"
          :key="index"
          class="feedback-draft"
        >
          <img :src="draftImage.dataUrl" :alt="draftImage.name" />
          <button
            type="button"
            aria-label="移除图片"
            :disabled="sending"
            @click="removeDraft(index)"
          >
            <X :size="13" />
          </button>
        </div>
      </div>
      <div class="feedback-input-row">
        <textarea
          v-model="draft"
          rows="1"
          maxlength="4000"
          placeholder="输入反馈…"
          :disabled="sending"
          aria-label="反馈内容"
          @keydown.enter.exact.prevent="submit"
        ></textarea>
        <div class="feedback-actions">
          <button
            type="button"
            aria-label="添加图片"
            title="添加图片"
            :disabled="sending || drafts.length >= 4"
            @click="imageInput?.click()"
          >
            <ImagePlus :size="21" />
          </button>
          <button
            type="button"
            aria-label="拍照"
            title="拍照"
            :disabled="sending || drafts.length >= 4"
            @click="cameraInput?.click()"
          >
            <Camera :size="21" />
          </button>
          <button
            type="submit"
            class="feedback-send"
            aria-label="发送反馈"
            :disabled="!canSend"
          >
            <Send :size="19" />
          </button>
        </div>
      </div>
      <div class="feedback-meta">
        <span :class="{ 'feedback-over-limit': charCount > 4000 }"
          >{{ charCount }} / 4000 字</span
        >
        <span v-if="error" class="feedback-error" role="alert">{{
          error
        }}</span>
        <span v-else-if="sending" class="feedback-muted">正在发送…</span>
      </div>
      <input
        ref="imageInput"
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        hidden
        aria-label="选择反馈图片"
        @change="pick"
      />
      <input
        ref="cameraInput"
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-label="拍摄反馈照片"
        @change="pick"
      />
    </form>
  </section>
</template>

<style scoped>
.official-conversation {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--ink);
}
.feedback-header {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  padding: max(10px, env(safe-area-inset-top)) 18px 10px;
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}
.feedback-back,
.feedback-refresh {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border: 0;
  border-radius: 12px;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
}
.feedback-back:hover,
.feedback-refresh:hover {
  background: var(--soft);
}
.feedback-logo {
  width: 38px;
  height: 38px;
  flex-shrink: 0;
  border-radius: 28%;
  object-fit: cover;
}
.feedback-heading {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}
.feedback-heading strong {
  font-size: calc(15px * var(--ui-font-scale, 1));
  font-weight: 550;
}
.feedback-heading span {
  overflow: hidden;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  white-space: nowrap;
  text-overflow: ellipsis;
}
.feedback-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 18px 12px;
}
.feedback-thread {
  display: flex;
  flex-direction: column;
  max-width: var(--reading-width, 760px);
  margin: 0 auto;
}
.feedback-time {
  align-self: center;
  margin: 14px 0 8px;
  color: var(--muted);
  font-size: calc(10px * var(--ui-font-scale, 1));
}
.feedback-row {
  display: flex;
  align-items: flex-start;
  gap: 9px;
  margin-bottom: 14px;
}
.feedback-row.mine {
  justify-content: flex-end;
}
.feedback-avatar {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border: 1px solid var(--line);
  border-radius: 28%;
  object-fit: cover;
}
.feedback-bubble {
  max-width: min(78%, 560px);
  padding: 10px 13px;
  border-radius: 16px;
  background: var(--panel);
  border: 1px solid var(--line);
  overflow-wrap: anywhere;
}
.feedback-row.mine .feedback-bubble {
  background: color-mix(in srgb, var(--accent) 13%, var(--panel));
  border-color: color-mix(in srgb, var(--accent) 22%, var(--line));
}
.feedback-bubble.pending {
  opacity: 0.72;
}
.feedback-body {
  margin: 0;
  white-space: pre-wrap;
  font-size: calc(14px * var(--ui-font-scale, 1));
  line-height: 1.75;
}
.feedback-sending {
  display: block;
  margin-top: 4px;
  color: var(--muted);
  font-size: 10px;
}
.feedback-draft-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.feedback-bubble .feedback-draft-grid {
  margin-top: 6px;
}
.feedback-draft-grid img {
  display: block;
  width: auto;
  height: auto;
  max-width: 120px;
  max-height: 120px;
  border-radius: 10px;
  object-fit: cover;
}
.feedback-draft {
  position: relative;
}
.feedback-draft button {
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
.feedback-earlier,
.feedback-empty {
  align-self: center;
  margin: 4px 0 14px;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
  text-align: center;
  line-height: 1.8;
}
.feedback-empty {
  max-width: 340px;
}
.feedback-link {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--accent);
  font: inherit;
  cursor: pointer;
}
.feedback-muted {
  color: var(--muted);
  font-size: 11px;
}
.feedback-error {
  color: var(--danger);
  font-size: 11px;
}
.feedback-retry {
  align-self: center;
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 2px 0 8px;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.6;
}
.feedback-composer {
  flex-shrink: 0;
  display: grid;
  gap: 8px;
  width: min(100%, 845px);
  margin: 0 auto;
  padding: 8px max(14px, env(safe-area-inset-right))
    calc(10px + env(safe-area-inset-bottom))
    max(14px, env(safe-area-inset-left));
  background: var(--bg);
}
.feedback-input-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 20px;
  background: var(--surface-float);
  box-shadow: var(--shadow);
}
.feedback-input-row textarea {
  flex: 1;
  min-width: 0;
  min-height: 30px;
  max-height: 150px;
  padding: 5px 2px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: calc(15px * var(--ui-font-scale, 1));
  line-height: 1.5;
  resize: none;
  outline: none;
}
.feedback-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.feedback-actions button {
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
}
.feedback-actions button:hover:not(:disabled) {
  background: var(--soft);
}
.feedback-actions button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.feedback-actions .feedback-send {
  width: 40px;
  height: 40px;
  background: var(--accent);
  color: var(--on-accent);
}
.feedback-actions .feedback-send:hover:not(:disabled) {
  background: var(--accent-hover);
}
.feedback-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 0 6px;
  color: var(--muted);
  font-size: 10px;
}
.feedback-over-limit {
  color: var(--danger);
}
@media (max-width: 760px) {
  .feedback-header {
    padding: max(8px, env(safe-area-inset-top)) 12px 8px;
  }
  .feedback-back {
    width: 34px;
    height: 34px;
    margin-left: -4px;
  }
  .feedback-scroll {
    padding: 16px 12px 10px;
  }
  .feedback-bubble {
    max-width: 82%;
  }
}
</style>
