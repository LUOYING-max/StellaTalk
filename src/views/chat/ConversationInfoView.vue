<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  ChevronRight,
  Dice5,
  Download,
  FileText,
  History,
  ImagePlus,
  RotateCcw,
  Settings2,
  Trash2,
} from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import UserAvatar from "../../components/UserAvatar.vue";
import { useWorkspaceStore } from "../../stores/workspace";
import { repository } from "../../data/repositories";
import { navigateBack } from "../../core/platform/navigation";
import {
  chatRuntime,
  getEphemeralMessages,
  getLiveMessages,
} from "../../core/network/chat";
import { takeInfoDraft, type ConversationAction } from "./conversationInfo";

const route = useRoute(),
  router = useRouter(),
  store = useWorkspaceStore();
const preview = inject("stellatalk:swipe-preview", false);
const id = computed(() => String(route.params.id));
const conversation = computed(() =>
  store.conversations.find((chat) => chat.id === id.value),
);
const persona = computed(() =>
  store.personas.find((item) => item.id === conversation.value?.personaId),
);
const space = computed(() =>
  store.spaces.find((item) => item.id === conversation.value?.spaceId),
);
const title = computed(
  () =>
    space.value?.name ||
    persona.value?.name ||
    conversation.value?.title ||
    "对话",
);
const chatPath = computed(() => "/chats/" + encodeURIComponent(id.value));
const running = computed(() => !!chatRuntime.active[id.value]);
const deleting = ref(false),
  hasMessages = ref(false);
watch(
  [id, () => chatRuntime.revision],
  async (_, __, cleanup) => {
    let current = true;
    cleanup(() => {
      current = false;
    });
    hasMessages.value = !!(
      getLiveMessages(id.value) ?? getEphemeralMessages(id.value)
    ).length;
    if (preview || hasMessages.value) return;
    try {
      const messages = await repository.messages(id.value, undefined, 1);
      if (current) hasMessages.value = !!messages.length;
    } catch {
      if (current) hasMessages.value = false;
    }
  },
  { immediate: true },
);
async function perform(action: ConversationAction) {
  if (preview || deleting.value) return;
  await router.replace({ path: chatPath.value, query: { action } });
}
async function remove() {
  if (preview || deleting.value || running.value || !conversation.value) return;
  const snapshot = id.value;
  try {
    await ElMessageBox.confirm("对话和其中的消息将从本地删除。", "删除对话？", {
      confirmButtonText: "删除",
      cancelButtonText: "取消",
      type: "warning",
    });
    if (snapshot !== id.value || running.value) return;
    deleting.value = true;
    await repository.deleteConversation(snapshot);
    takeInfoDraft(snapshot);
    await store.refresh();
    await router.replace("/chats");
  } catch (cause) {
    if (cause instanceof Error) store.notify(cause.message, "error");
  } finally {
    deleting.value = false;
  }
}
</script>

<template>
  <div class="conversation-info-page">
    <header class="info-header">
      <RouterLink
        :to="chatPath"
        class="info-back"
        aria-label="返回对话"
        @click.prevent="navigateBack(router)"
        ><ArrowLeft :size="21"
      /></RouterLink>
      <h1>聊天信息</h1>
      <span class="header-spacer" />
    </header>
    <main v-if="conversation" class="info-body">
      <section class="info-identity" aria-label="聊天对象">
        <UserAvatar
          :avatar="space ? space.icon : persona?.avatar"
          :name="title"
          :size="60"
        />
        <strong>{{ title }}</strong>
        <span>{{ space ? "群聊" : "AI 伙伴" }}</span>
      </section>
      <section class="info-group" aria-label="聊天设置">
        <RouterLink
          v-if="conversation.kind === 'private'"
          :to="{ path: '/proactive', query: { conversation: id } }"
          class="info-row"
          ><Dice5 :size="20" /><span>摇骰子 · 主动来信</span
          ><ChevronRight :size="18"
        /></RouterLink>
        <button class="info-row" @click="perform('history')">
          <History :size="20" /><span>查看聊天记录</span
          ><ChevronRight :size="18" />
        </button>
        <button class="info-row" @click="perform('background')">
          <ImagePlus :size="20" /><span>更换聊天背景</span
          ><ChevronRight :size="18" />
        </button>
        <button
          v-if="conversation.chatBackground"
          class="info-row"
          @click="perform('reset-background')"
        >
          <RotateCcw :size="20" /><span>恢复默认背景</span
          ><ChevronRight :size="18" />
        </button>
      </section>
      <section class="info-group" aria-label="消息与伙伴">
        <button
          class="info-row"
          :disabled="running || !hasMessages"
          @click="perform('summary')"
        >
          <FileText :size="20" /><span>生成对话总结</span
          ><ChevronRight :size="18" />
        </button>
        <button
          class="info-row"
          :disabled="!hasMessages"
          @click="perform('export')"
        >
          <Download :size="20" /><span>导出当前消息</span
          ><ChevronRight :size="18" />
        </button>
        <RouterLink
          class="info-row"
          :to="
            space
              ? '/spaces/' + space.id + '/edit'
              : { path: '/settings/personas', query: { edit: persona?.id } }
          "
          ><Settings2 :size="20" /><span>{{
            space ? "编辑群聊" : "编辑 AI"
          }}</span
          ><ChevronRight :size="18"
        /></RouterLink>
      </section>
      <section class="info-group danger-group" aria-label="管理对话">
        <button
          class="info-row"
          :disabled="running || deleting"
          @click="remove"
        >
          <Trash2 :size="20" /><span>{{
            deleting ? "正在删除…" : "删除对话"
          }}</span>
        </button>
      </section>
    </main>
    <div v-else class="info-missing">
      <p>对话已不存在</p>
      <RouterLink to="/chats">返回聊天列表</RouterLink>
    </div>
  </div>
</template>

<style scoped>
.conversation-info-page {
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  background: color-mix(in srgb, var(--ink) 5%, var(--panel));
}
.info-header {
  position: sticky;
  top: 0;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 12px;
  height: calc(58px + env(safe-area-inset-top));
  padding: env(safe-area-inset-top) 16px 0;
  background: var(--panel);
  border-bottom: 1px solid var(--line);
}
.info-header h1 {
  flex: 1;
  margin: 0;
  text-align: center;
  font-size: 17px;
  font-weight: 600;
}
.info-back,
.header-spacer {
  display: grid;
  place-items: center;
  width: 34px;
  height: 38px;
  color: var(--ink);
}
.info-body {
  width: min(620px, 100%);
  margin: 0 auto;
  padding: 20px 16px 36px;
}
.info-identity {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 24px 16px;
  margin-bottom: 18px;
  background: var(--panel);
  border-radius: 16px;
}
.info-identity :deep(.user-avatar) {
  border-radius: 50%;
}
.info-identity strong {
  max-width: 100%;
  font-size: 18px;
  overflow-wrap: anywhere;
}
.info-identity > span {
  color: var(--muted);
  font-size: 12px;
}
.info-group {
  overflow: hidden;
  margin-bottom: 16px;
  border-radius: 14px;
  background: var(--panel);
}
.info-row {
  display: flex;
  align-items: center;
  gap: 13px;
  width: 100%;
  min-height: 58px;
  padding: 15px 18px;
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: 14px;
  text-align: left;
}
.info-row + .info-row {
  border-top: 1px solid var(--line);
}
.info-row > span {
  flex: 1;
}
.info-row > svg:last-child {
  color: var(--muted);
}
.info-row:hover {
  background: var(--surface-hover);
}
.info-row:disabled {
  color: var(--muted);
  opacity: 0.55;
}
.danger-group .info-row {
  color: var(--danger);
}
.info-missing {
  padding: 48px 24px;
  text-align: center;
}
.info-missing a {
  display: inline-block;
  margin-top: 16px;
  color: var(--accent);
}
</style>
