<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { Search, X, LoaderCircle } from "lucide-vue-next";
import UserAvatar from "../../components/UserAvatar.vue";
import { useWorkspaceStore } from "../../stores/workspace";
import { repository, type MessageCursor } from "../../data/repositories";
import { getEphemeralMessages, getLiveMessages } from "../../core/network/chat";
import { safeError } from "../../core/error";
import type { Message } from "../../data/models";

const props = defineProps<{
  conversationId: string;
  locating?: boolean;
  navigationError?: string;
}>();
const emit = defineEmits<{ close: []; select: [messageId: string] }>();
const store = useWorkspaceStore();
const keyword = defineModel<string>("keyword", { default: "" });
const searchInput = ref<HTMLInputElement>();
const messages = ref<Message[]>([]);
const loading = ref(false);
const error = ref("");
const hasMore = ref(false);
let sequence = 0;
let cursor: MessageCursor | undefined;
const results = computed(() =>
  messages.value.filter((message) => !message.hidden).reverse(),
);
function author(message: Message) {
  return store.personas.find((person) => person.id === message.senderPersonaId);
}
function date(value: number) {
  return new Date(value).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
function excerpt(content: string) {
  const value = keyword.value.trim();
  const at = value
    ? content.toLocaleLowerCase().indexOf(value.toLocaleLowerCase())
    : -1;
  const start = Math.max(0, at - 45);
  const length = Math.max(190, value.length + 90);
  return (
    (start ? "…" : "") +
    content.slice(start, start + length) +
    (content.length > start + length ? "…" : "")
  );
}
function segments(content: string) {
  const text = excerpt(content);
  const query = keyword.value.trim();
  if (!query) return [{ text, match: false }];
  const lower = text.toLocaleLowerCase();
  const search = query.toLocaleLowerCase();
  const parts: { text: string; match: boolean }[] = [];
  let start = 0;
  let at = lower.indexOf(search);
  while (at !== -1) {
    if (at > start) parts.push({ text: text.slice(start, at), match: false });
    parts.push({ text: text.slice(at, at + query.length), match: true });
    start = at + query.length;
    at = lower.indexOf(search, start);
  }
  if (start < text.length)
    parts.push({ text: text.slice(start), match: false });
  return parts;
}
async function search(older = false) {
  const snapshot = props.conversationId;
  const query = keyword.value.trim();
  const request = ++sequence;
  loading.value = true;
  error.value = "";
  if (!older) {
    messages.value = [];
    cursor = undefined;
    hasMore.value = false;
  }
  try {
    const page = await repository.searchMessages(
      snapshot,
      query,
      older ? cursor : undefined,
      50,
    );
    if (
      request !== sequence ||
      snapshot !== props.conversationId ||
      query !== keyword.value.trim()
    )
      return;
    const local = [
      ...getEphemeralMessages(snapshot),
      ...(getLiveMessages(snapshot) ?? []),
    ].filter(
      (message) =>
        message.conversationId === snapshot &&
        message.content.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
    );
    const merged = new Map(
      (older ? messages.value : []).map((message) => [message.id, message]),
    );
    for (const message of [...page, ...local])
      if (message.conversationId === snapshot) merged.set(message.id, message);
    messages.value = [...merged.values()].sort(
      (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
    );
    cursor = page[0]
      ? { createdAt: page[0].createdAt, id: page[0].id }
      : cursor;
    hasMore.value = page.length === 50;
  } catch (cause) {
    if (request === sequence && snapshot === props.conversationId)
      error.value = safeError(cause).safeMessage;
  } finally {
    if (request === sequence) loading.value = false;
  }
}
watch(
  () => [props.conversationId, keyword.value],
  () => {
    void search();
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  sequence++;
});
onMounted(() => searchInput.value?.focus({ preventScroll: true }));
</script>

<template>
  <div
    class="history-overlay"
    @click.self="emit('close')"
    @keydown.esc.stop="emit('close')"
  >
    <section
      class="history-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="聊天记录"
    >
      <header>
        <h2>聊天记录</h2>
        <button
          class="btn icon"
          aria-label="关闭聊天记录"
          @click="emit('close')"
        >
          <X :size="20" />
        </button>
      </header>
      <form class="history-search" @submit.prevent="search()">
        <Search :size="18" />
        <input
          ref="searchInput"
          v-model="keyword"
          aria-label="搜索聊天记录"
          maxlength="2000"
          placeholder="搜索本会话全部聊天记录中的关键词"
          autofocus
        />
        <button
          v-if="keyword"
          type="button"
          class="btn small"
          aria-label="清除记录搜索"
          @click="keyword = ''"
        >
          清除
        </button>
      </form>
      <p class="history-help">
        输入关键词查找，点击结果定位原消息并查看前后内容。
      </p>
      <p v-if="error" class="history-error" role="alert">{{ error }}</p>
      <p v-if="navigationError" class="history-error" role="alert">
        {{ navigationError }}
      </p>
      <p v-if="locating" class="history-help" role="status">正在定位原消息…</p>
      <div class="history-results" :aria-busy="loading">
        <button
          v-for="message in results"
          :key="message.id"
          class="history-result"
          :data-message-id="message.id"
          title="定位到聊天位置"
          @click="emit('select', message.id)"
        >
          <UserAvatar
            :avatar="
              message.senderType === 'user'
                ? store.settings.userAvatar
                : author(message)?.avatar
            "
            :name="
              message.senderType === 'user'
                ? store.settings.userName
                : author(message)?.name || 'AI 伙伴'
            "
            :size="32"
          />
          <span class="history-result-body"
            ><span class="history-result-meta"
              ><strong>{{
                message.senderType === "user"
                  ? store.settings.userName
                  : author(message)?.name || "AI 伙伴"
              }}</strong
              ><time>{{ date(message.createdAt) }}</time></span
            ><span class="history-excerpt"
              ><template
                v-for="(part, index) in segments(message.content)"
                :key="index"
                ><mark v-if="part.match">{{ part.text }}</mark
                ><template v-else>{{ part.text }}</template></template
              ></span
            ></span
          >
        </button>
        <p v-if="!loading && !results.length" class="history-empty">
          {{ keyword.trim() ? "没有找到匹配的聊天记录" : "暂无聊天记录" }}
        </p>
        <p v-if="loading" class="history-loading">
          <LoaderCircle :size="16" class="spin" />正在查找…
        </p>
        <button
          v-if="hasMore"
          class="btn small history-more"
          :disabled="loading"
          @click="search(true)"
        >
          加载更早的结果
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.history-overlay {
  position: fixed;
  inset: 0;
  z-index: 180;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: #0006;
}
.history-dialog {
  display: flex;
  flex-direction: column;
  width: min(680px, 100%);
  max-height: min(780px, 90dvh);
  min-height: 320px;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 16px 60px #0003;
}
.history-dialog header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 20px;
  border-bottom: 1px solid var(--line);
}
.history-dialog h2 {
  margin: 0;
  font-size: 17px;
}
.history-search {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 16px 20px 0;
  padding: 8px 12px;
  border: 1px solid var(--line);
  border-radius: 8px;
}
.history-search input {
  flex: 1;
  min-width: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  outline: none;
}
.history-help,
.history-error {
  margin: 10px 20px;
  font-size: 12px;
  color: var(--muted);
}
.history-error {
  color: var(--danger);
}
.history-results {
  overflow-y: auto;
  padding: 0 12px 16px;
  overscroll-behavior: contain;
}
.history-result {
  display: flex;
  width: 100%;
  gap: 10px;
  padding: 13px 8px;
  text-align: left;
  border: 0;
  border-bottom: 1px solid var(--line);
  background: transparent;
  color: var(--ink);
  cursor: pointer;
}
.history-result:hover,
.history-result:focus-visible {
  background: var(--soft);
}
.history-result-body {
  min-width: 0;
  flex: 1;
}
.history-result-meta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 5px;
  font-size: 12px;
}
.history-result-meta time {
  color: var(--muted);
  white-space: nowrap;
}
.history-excerpt {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: 13px;
  line-height: 1.6;
}
mark {
  background: var(--accent-soft, #f4dfa6);
  color: var(--ink);
  border-radius: 2px;
}
.history-empty,
.history-loading {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 8px;
  margin: 35px 0;
  color: var(--muted);
  font-size: 13px;
}
.history-more {
  display: block;
  margin: 14px auto 0;
}
@media (max-width: 600px) {
  .history-overlay {
    padding: 10px;
    align-items: flex-end;
  }
  .history-dialog {
    max-height: 90dvh;
  }
  .history-dialog header {
    padding: 12px 14px;
  }
  .history-search {
    margin: 12px 14px 0;
  }
}
</style>
