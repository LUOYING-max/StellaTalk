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
  PawPrint,
  RotateCcw,
  Settings2,
  Sparkles,
  TextQuote,
  Trash2,
} from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import UserAvatar from "../../components/UserAvatar.vue";
import ConversationPetPicker from "../../components/ConversationPetPicker.vue";
import PetPreview from "../../components/PetPreview.vue";
import type { CustomConversationPet } from "../../core/pet/custom";
import PersonaMediaLibrary from "../../components/PersonaMediaLibrary.vue";
import { useWorkspaceStore } from "../../stores/workspace";
import { repository } from "../../data/repositories";
import { activeAccountId } from "../../data/db";
import { authState } from "../../core/auth/session";
import { navigateBack } from "../../core/platform/navigation";
import {
  getConversationPet,
  type ConversationPetId,
} from "../../core/pet/catalog";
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
const selectedPet = computed(() =>
  getConversationPet(conversation.value?.chatPetId),
);
const petPickerOpen = ref(false);
const narrationSaving = ref(false);
let petPickerAccount: string | undefined;
function openPetPicker() {
  petPickerAccount = activeAccountId();
  petPickerOpen.value = true;
}
const selectedPetName = computed(
  () => conversation.value?.customChatPet?.name || selectedPet.value.name,
);
watch(
  [id, () => authState.user?.id, () => authState.accessToken],
  () => {
    petPickerOpen.value = false;
  },
  { flush: "sync" },
);
watch(
  () => store.conversations,
  () => {
    if (
      petPickerAccount !== activeAccountId() ||
      !conversation.value?.chatPetEnabled
    )
      petPickerOpen.value = false;
  },
  { flush: "sync" },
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
  hasMessages = ref(false),
  petSaving = ref(false);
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
async function togglePet() {
  if (preview || petSaving.value || deleting.value || !conversation.value)
    return;
  const snapshot = conversation.value.id;
  const account = activeAccountId();
  const enabled = conversation.value.chatPetEnabled !== true;
  petSaving.value = true;
  try {
    await store.setConversationPetEnabled(snapshot, enabled);
  } catch (cause) {
    if (activeAccountId() === account && id.value === snapshot)
      store.notify(
        cause instanceof Error ? cause.message : "无法保存宠物设置，请重试。",
        "error",
      );
  } finally {
    petSaving.value = false;
  }
}
async function toggleNarration() {
  if (
    preview ||
    narrationSaving.value ||
    deleting.value ||
    space.value ||
    !persona.value
  )
    return;
  const selected = persona.value;
  const account = activeAccountId();
  narrationSaving.value = true;
  try {
    const saved = await repository.setPersonaNarrationEnabled(
      selected.id,
      selected.narrationEnabled !== true,
    );
    if (activeAccountId() !== account) return;
    const current = store.personas.find((item) => item.id === saved.id);
    if (current) Object.assign(current, saved);
  } catch (cause) {
    if (activeAccountId() === account && persona.value?.id === selected.id)
      store.notify(
        cause instanceof Error ? cause.message : "无法保存旁白设置，请重试。",
        "error",
      );
  } finally {
    narrationSaving.value = false;
  }
}
async function selectPet(petId: ConversationPetId) {
  if (petPickerAccount !== activeAccountId()) {
    petPickerOpen.value = false;
    return;
  }
  if (
    preview ||
    petSaving.value ||
    deleting.value ||
    !conversation.value?.chatPetEnabled ||
    (!conversation.value?.customChatPet && selectedPet.value.id === petId)
  ) {
    petPickerOpen.value = false;
    return;
  }
  const snapshot = conversation.value.id;
  const account = activeAccountId();
  petSaving.value = true;
  try {
    await repository.setConversationPet(snapshot, petId);
    if (activeAccountId() !== account) return;
    const saved = store.conversations.find((item) => item.id === snapshot);
    if (saved) {
      saved.chatPetId = petId;
      delete saved.customChatPet;
    }
    if (id.value === snapshot) petPickerOpen.value = false;
  } catch (cause) {
    if (activeAccountId() === account && id.value === snapshot)
      store.notify(
        cause instanceof Error ? cause.message : "无法保存宠物角色，请重试。",
        "error",
      );
  } finally {
    petSaving.value = false;
  }
}
async function selectCustomPet(pet: CustomConversationPet) {
  if (petPickerAccount !== activeAccountId()) {
    petPickerOpen.value = false;
    return;
  }
  if (
    preview ||
    petSaving.value ||
    deleting.value ||
    !conversation.value?.chatPetEnabled
  )
    return;
  const snapshot = conversation.value.id;
  const account = activeAccountId();
  petSaving.value = true;
  try {
    await repository.setCustomConversationPet(snapshot, pet);
    if (activeAccountId() !== account) return;
    const saved = store.conversations.find((item) => item.id === snapshot);
    if (saved) {
      saved.customChatPet = { ...pet };
      delete saved.chatPetId;
    }
    if (id.value === snapshot) petPickerOpen.value = false;
  } catch (cause) {
    if (activeAccountId() === account && id.value === snapshot)
      store.notify(
        cause instanceof Error ? cause.message : "无法保存自定义宠物，请重试。",
        "error",
      );
  } finally {
    petSaving.value = false;
  }
}
async function remove() {
  if (
    preview ||
    deleting.value ||
    petSaving.value ||
    narrationSaving.value ||
    running.value ||
    !conversation.value
  )
    return;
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
        <PersonaMediaLibrary
          v-if="persona && !space"
          :key="`${persona.id}:image`"
          :persona="persona"
          :conversation="conversation"
          kind="image"
          row
        />
        <PersonaMediaLibrary
          v-if="persona && !space"
          :key="`${persona.id}:sticker`"
          :persona="persona"
          :conversation="conversation"
          kind="sticker"
          row
        />
        <RouterLink
          v-if="conversation.kind === 'private'"
          :to="{ path: '/proactive', query: { conversation: id } }"
          class="info-row"
          ><Dice5 :size="20" /><span>摇骰子 · 主动来信</span
          ><ChevronRight :size="18"
        /></RouterLink>
        <RouterLink
          v-if="persona && !space"
          class="info-row"
          :to="'/personas/' + encodeURIComponent(persona.id)"
          ><Sparkles :size="20" /><span>伙伴主页与动态</span
          ><ChevronRight :size="18"
        /></RouterLink>
        <button v-else class="info-row" @click="perform('history')">
          <History :size="20" /><span>查看聊天记录</span
          ><ChevronRight :size="18" />
        </button>
        <button class="info-row" @click="perform('background')">
          <ImagePlus :size="20" /><span>更换聊天背景</span
          ><ChevronRight :size="18" />
        </button>
        <button
          class="info-row pet-setting"
          type="button"
          role="switch"
          aria-label="会话宠物"
          :aria-checked="conversation.chatPetEnabled === true"
          :aria-busy="petSaving"
          :disabled="preview || petSaving || deleting"
          @click="togglePet"
        >
          <PawPrint :size="20" />
          <span class="pet-setting-label">会话宠物<small>试用</small></span>
          <i class="pet-setting-switch" aria-hidden="true" />
        </button>
        <div v-if="conversation.chatPetEnabled === true" class="pet-current">
          <PetPreview
            :image="conversation.customChatPet?.image || selectedPet.spriteUrl"
            :atlas="
              conversation.customChatPet
                ? conversation.customChatPet.layout === 'atlas'
                : selectedPet.layout === 'atlas'
            "
          />
          <div>
            <small>当前宠物</small><strong>{{ selectedPetName }}</strong>
          </div>
          <button
            class="btn small secondary"
            type="button"
            :disabled="preview || petSaving || deleting"
            @click="openPetPicker"
          >
            更换宠物
          </button>
        </div>
        <button
          v-if="conversation.chatBackground"
          class="info-row"
          @click="perform('reset-background')"
        >
          <RotateCcw :size="20" /><span>恢复默认背景</span
          ><ChevronRight :size="18" />
        </button>
      </section>
      <section
        v-if="persona && !space"
        class="info-group"
        aria-label="旁白设置"
      >
        <button
          class="info-row pet-setting"
          type="button"
          role="switch"
          aria-label="旁白描写"
          :aria-checked="persona.narrationEnabled === true"
          :aria-busy="narrationSaving"
          :disabled="preview || narrationSaving || deleting"
          @click="toggleNarration"
        >
          <TextQuote :size="20" />
          <span class="pet-setting-label">
            旁白描写
            <small>{{
              persona.narrationEnabled === true ? "已开启" : "已关闭"
            }}</small>
          </span>
          <i class="pet-setting-switch" aria-hidden="true" />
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
        <button
          v-if="persona && !space"
          class="info-row"
          @click="perform('history')"
        >
          <History :size="20" /><span>查看聊天记录</span
          ><ChevronRight :size="18" />
        </button>
        <RouterLink
          class="info-row"
          :to="
            space
              ? {
                  path: '/spaces/' + encodeURIComponent(space.id) + '/edit',
                  query: { returnTo: route.fullPath },
                }
              : {
                  path: '/settings/personas',
                  query: { edit: persona?.id, conversation: id },
                }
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
          :disabled="running || deleting || petSaving || narrationSaving"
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
    <ConversationPetPicker
      v-if="petPickerOpen && conversation"
      :selected-id="conversation.chatPetId || selectedPet.id"
      :custom-pet="conversation.customChatPet"
      :busy="petSaving"
      @close="!petSaving && (petPickerOpen = false)"
      @select="selectPet"
      @custom="selectCustomPet"
    />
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
.info-row + .info-row,
.pet-current + .info-row {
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
.pet-setting-label {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pet-setting-label small {
  padding: 2px 6px;
  border-radius: 5px;
  background: var(--soft);
  color: var(--muted);
  font-size: 10px;
  line-height: 1.4;
}
.pet-setting-switch {
  position: relative;
  flex: 0 0 36px;
  width: 36px;
  height: 22px;
  border-radius: 11px;
  background: color-mix(in srgb, var(--muted) 32%, var(--panel));
  transition: background-color 160ms ease;
}
.pet-setting-switch::after {
  content: "";
  position: absolute;
  top: 3px;
  left: 3px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 3px #0002;
  transition: transform 160ms ease;
}
.pet-setting[aria-checked="true"] .pet-setting-switch {
  background: var(--accent);
}
.pet-setting[aria-checked="true"] .pet-setting-switch::after {
  transform: translateX(14px);
}
.pet-setting:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -3px;
}
.pet-current {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 18px 18px;
  min-width: 0;
}
.pet-current > div {
  display: grid;
  gap: 6px;
  flex: 1;
  min-width: 0;
}
.pet-current small {
  color: var(--muted);
  font-size: 11px;
}
.pet-current strong {
  overflow-wrap: anywhere;
  font-size: 13px;
  font-weight: 500;
}
.pet-current > button {
  flex-shrink: 0;
  padding: 8px 10px;
  font-size: 12px;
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
