<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import { MessageCircle, Pin, Plus, Search } from "lucide-vue-next";
import { ElMessageBox } from "element-plus";
import UserAvatar from "./UserAvatar.vue";
import { useWorkspaceStore } from "../stores/workspace";
import { repository } from "../data/repositories";
import type { Conversation } from "../data/models";

withDefaults(defineProps<{ headerless?: boolean }>(), { headerless: false });
const emit = defineEmits<{ "new-chat": [] }>();
const store = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const query = ref("");
const filter = ref<"all" | "private" | "group">("all");
const actionChat = ref("");
const actionMenu = ref<HTMLElement>();
const menuPosition = ref<Record<string, string>>({ left: "12px", top: "12px" });
const menuBelow = ref(false);
const activeChat = computed(() =>
  store.conversations.find((chat) => chat.id === actionChat.value),
);
let actionOrigin: HTMLElement | undefined;
let gesture: { id: string; pointer: number; x: number; y: number } | undefined;
let holdTimer: ReturnType<typeof setTimeout> | undefined;
let suppressClick = false;
function cancelHold() {
  clearTimeout(holdTimer);
  holdTimer = undefined;
}
function startGesture(event: PointerEvent, chat: Conversation) {
  cancelHold();
  gesture = undefined;
  suppressClick = false;
  if (
    event.button !== 0 ||
    (event.pointerType !== "touch" && event.pointerType !== "pen") ||
    event.isPrimary === false ||
    actionChat.value ||
    (event.target as Element).closest("button,input,textarea,select") ||
    window.getSelection()?.toString()
  )
    return;
  gesture = {
    id: chat.id,
    pointer: event.pointerId,
    x: event.clientX,
    y: event.clientY,
  };
  const origin = event.currentTarget;
  holdTimer = setTimeout(() => {
    if (!gesture || window.getSelection()?.toString()) return;
    suppressClick = true;
    openActions(chat, event, origin);
  }, 450);
}
function moveGesture(event: PointerEvent) {
  if (!gesture || gesture.pointer !== event.pointerId) return;
  if (
    Math.abs(event.clientX - gesture.x) >= 12 ||
    Math.abs(event.clientY - gesture.y) >= 12
  )
    cancelGesture();
}
function finishGesture(event: PointerEvent) {
  if (gesture?.pointer === event.pointerId) cancelGesture();
}
function cancelGesture() {
  cancelHold();
  gesture = undefined;
}
function guardClick(event: MouseEvent) {
  if (!suppressClick || event.detail === 0) return;
  suppressClick = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}
function openActions(
  chat: Conversation,
  event: MouseEvent | KeyboardEvent,
  origin = event.currentTarget,
) {
  actionOrigin =
    origin instanceof HTMLElement
      ? origin.matches(".recent-main")
        ? origin
        : origin.querySelector<HTMLElement>(".recent-main") || origin
      : undefined;
  actionChat.value = chat.id;
  void nextTick(async () => {
    positionActions();
    await nextTick();
    actionMenu.value?.querySelector<HTMLButtonElement>("button")?.focus();
  });
}
function positionActions() {
  if (!actionChat.value || !actionOrigin || !actionMenu.value) return;
  const anchor = actionOrigin.getBoundingClientRect();
  const menu = actionMenu.value.getBoundingClientRect();
  const viewport = window.visualViewport;
  const viewLeft = viewport?.offsetLeft || 0;
  const viewTop = viewport?.offsetTop || 0;
  const viewWidth = viewport?.width || window.innerWidth;
  const viewHeight = viewport?.height || window.innerHeight;
  const width = menu.width || 224;
  const height = menu.height || 44;
  const anchorX = anchor.left + anchor.width / 2;
  const left = Math.max(
    viewLeft + 12,
    Math.min(anchorX - width / 2, viewLeft + viewWidth - width - 12),
  );
  const above = anchor.top - height - 10;
  menuBelow.value =
    above < viewTop + 12 &&
    anchor.bottom + height + 10 <= viewTop + viewHeight - 12;
  menuPosition.value = {
    left: `${left}px`,
    top: `${Math.max(viewTop + 12, Math.min(menuBelow.value ? anchor.bottom + 10 : above, viewTop + viewHeight - height - 12))}px`,
    "--menu-arrow-left": `${Math.max(18, Math.min(anchorX - left, width - 18))}px`,
  };
}
function closeActions() {
  cancelGesture();
  const wasOpen = !!actionChat.value;
  actionChat.value = "";
  if (wasOpen) actionOrigin?.focus({ preventScroll: true });
}
function showActions(event: MouseEvent, chat: Conversation) {
  if (window.getSelection()?.toString()) return;
  event.preventDefault();
  // Some WebViews dispatch the native contextmenu before the hold timer.
  suppressClick ||=
    !!gesture || ["touch", "pen"].includes((event as PointerEvent).pointerType);
  cancelGesture();
  openActions(chat, event);
}
function chatKeydown(event: KeyboardEvent, chat: Conversation) {
  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
    return;
  event.preventDefault();
  cancelGesture();
  openActions(chat, event);
}
function menuKeydown(event: KeyboardEvent) {
  const buttons = [
    ...(actionMenu.value?.querySelectorAll<HTMLButtonElement>("button") || []),
  ];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  const direction = ["ArrowRight", "ArrowDown"].includes(event.key)
    ? 1
    : ["ArrowLeft", "ArrowUp"].includes(event.key)
      ? -1
      : 0;
  if (direction || event.key === "Home" || event.key === "End") {
    event.preventDefault();
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? buttons.length - 1
          : (index + direction + buttons.length) % buttons.length;
    buttons[next]?.focus();
  } else if (event.key === "Tab") {
    event.preventDefault();
    closeActions();
  }
}
function escapeActions(event: KeyboardEvent) {
  if (event.key !== "Escape" || !actionChat.value) return;
  const dialog =
    event.target instanceof Element
      ? event.target.closest('[role="dialog"],[role="alertdialog"]')
      : null;
  if (dialog && !dialog.classList.contains("chat-context-backdrop")) return;
  event.preventDefault();
  event.stopPropagation();
  closeActions();
}
onMounted(() => {
  document.addEventListener("keydown", escapeActions, true);
  window.addEventListener("resize", positionActions);
  window.visualViewport?.addEventListener("resize", positionActions);
});
onBeforeUnmount(() => {
  cancelGesture();
  document.removeEventListener("keydown", escapeActions, true);
  window.removeEventListener("resize", positionActions);
  window.visualViewport?.removeEventListener("resize", positionActions);
});
watch(() => route.fullPath, closeActions);
const tabs = [
  { value: "all" as const, label: "全部" },
  { value: "private" as const, label: "私聊" },
  { value: "group" as const, label: "群聊" },
];
const keyword = computed(() => query.value.trim().toLocaleLowerCase());
const chats = computed(() =>
  store.conversations
    .filter(
      (chat) =>
        filter.value === "all" ||
        (filter.value === "group" ? !!chat.spaceId : !chat.spaceId),
    )
    .filter((chat) =>
      [chat.title, personaFor(chat)?.name, spaceFor(chat)?.name].some((value) =>
        value?.toLocaleLowerCase().includes(keyword.value),
      ),
    )
    .slice()
    .sort(
      (a, b) =>
        Number(!!b.pinnedAt) - Number(!!a.pinnedAt) ||
        b.lastMessageAt - a.lastMessageAt ||
        a.id.localeCompare(b.id),
    ),
);
function personaFor(chat: Conversation) {
  return store.personas.find((persona) => persona.id === chat.personaId);
}
function spaceFor(chat: Conversation) {
  return store.spaces.find((space) => space.id === chat.spaceId);
}
function chatTitle(chat: Conversation) {
  const persona = personaFor(chat);
  // 自动会话标题在列表中简写为伙伴名字，用户自定标题保持原样。
  return persona && chat.title === `与${persona.name}的对话`
    ? persona.name
    : chat.title;
}
function chatDetails(chat: Conversation) {
  const preview = store.conversationPreviews?.[chat.id];
  if (preview) return preview.replace(/\s+/g, " ").trim();
  if (chat.spaceId) {
    return (
      store.members
        .filter((member) => member.spaceId === chat.spaceId)
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map(
          (member) =>
            store.personas.find((persona) => persona.id === member.personaId)
              ?.name,
        )
        .filter(Boolean)
        .join("、") || "暂无成员"
    );
  }
  return personaFor(chat)?.model || "尚未配置模型";
}
function dateText(timestamp: number) {
  const date = new Date(timestamp);
  return date.toDateString() === new Date().toDateString()
    ? date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" });
}
function dateGroup(chat: Conversation) {
  if (chat.pinnedAt) return "置顶";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(chat.lastMessageAt);
  day.setHours(0, 0, 0, 0);
  const difference = Math.round((today.getTime() - day.getTime()) / 86_400_000);
  return difference <= 0
    ? "今天"
    : difference === 1
      ? "昨天"
      : difference < 7
        ? "最近七天"
        : "更早";
}
async function remove(chat: Conversation) {
  try {
    await ElMessageBox.confirm("删除此聊天及其中的消息？", "删除聊天", {
      confirmButtonText: "删除对话",
      cancelButtonText: "取消",
      type: "warning",
    });
    await repository.deleteConversation(chat.id);
    closeActions();
    await store.refresh();
    if (route.params.id === chat.id) await router.push("/chats");
    store.notify("对话已删除", "success");
  } catch (error) {
    if (error instanceof Error) store.notify(error.message, "error");
  }
}
async function setPinned(chat: Conversation) {
  try {
    const origin = actionOrigin;
    await repository.setConversationPinned(chat.id, !chat.pinnedAt);
    closeActions();
    await store.refresh();
    await nextTick();
    if (!actionChat.value && document.activeElement === document.body)
      origin?.focus({ preventScroll: true });
  } catch (error) {
    if (error instanceof Error) store.notify(error.message, "error");
  }
}
async function toggleUnread(chat: Conversation) {
  try {
    await repository.markConversationUnread(chat.id, !chat.unread);
    closeActions();
    await store.refresh();
  } catch (error) {
    if (error instanceof Error) store.notify(error.message, "error");
  }
}
</script>

<template>
  <section
    class="chat-list-panel"
    :class="{ headerless }"
    aria-label="会话列表"
  >
    <div v-if="!headerless" class="list-heading">
      <h2>对话</h2>
      <button
        class="new-conversation"
        aria-label="新建聊天"
        data-onboarding="new-chat"
        @click="emit('new-chat')"
      >
        <Plus :size="16" />新对话
      </button>
    </div>
    <div class="list-toolbar">
      <label class="list-search"
        ><Search :size="15" /><input
          v-model="query"
          aria-label="搜索对话"
          type="search"
          placeholder="搜索"
      /></label>
    </div>
    <nav class="chat-filters" aria-label="聊天类型">
      <button
        v-for="tab in tabs"
        :key="tab.value"
        :class="{ active: filter === tab.value }"
        :aria-pressed="filter === tab.value"
        @click="filter = tab.value"
      >
        {{ tab.label }}
      </button>
      <span class="chat-count">{{ chats.length }}</span>
    </nav>
    <div v-if="chats.length" class="recent-list" @scroll.passive="closeActions">
      <template v-for="(chat, index) in chats" :key="chat.id">
        <h3
          v-if="index === 0 || dateGroup(chat) !== dateGroup(chats[index - 1]!)"
          class="chat-date-group"
        >
          {{ dateGroup(chat) }}
        </h3>
        <article
          class="recent-row"
          :class="{
            selected: route.params.id === chat.id,
            pinned: !!chat.pinnedAt,
            unread: chat.unread,
          }"
          @pointerdown="startGesture($event, chat)"
          @pointermove="moveGesture"
          @pointerup="finishGesture"
          @pointercancel="cancelGesture"
          @lostpointercapture="cancelGesture"
          @selectstart.prevent
          @click.capture="guardClick"
          @contextmenu="showActions($event, chat)"
          @keydown="chatKeydown($event, chat)"
        >
          <RouterLink
            :to="'/chats/' + chat.id"
            class="recent-main"
            :aria-current="route.params.id === chat.id ? 'page' : undefined"
            aria-haspopup="menu"
            :aria-expanded="actionChat === chat.id"
          >
            <UserAvatar
              :avatar="
                chat.spaceId ? spaceFor(chat)?.icon : personaFor(chat)?.avatar
              "
              :name="
                chat.spaceId
                  ? spaceFor(chat)?.name || chat.title
                  : personaFor(chat)?.name || chat.title
              "
              :size="42"
            />
            <div class="chat-row-content">
              <div class="chat-row-top">
                <strong>{{ chatTitle(chat) }}</strong
                ><time :datetime="new Date(chat.lastMessageAt).toISOString()">{{
                  dateText(chat.lastMessageAt)
                }}</time>
              </div>
              <div class="chat-row-details">
                <span>{{ chatDetails(chat) }}</span>
                <Pin
                  v-if="chat.pinnedAt"
                  class="chat-pin"
                  :size="12"
                  aria-label="已置顶"
                />
                <span
                  v-if="chat.unread"
                  class="chat-unread"
                  aria-label="未读消息"
                  >未读</span
                >
              </div>
            </div>
          </RouterLink>
        </article>
      </template>
    </div>
    <div v-else class="chat-empty">
      <MessageCircle :size="32" :stroke-width="1.4" aria-hidden="true" />
      <p>
        {{
          query
            ? "没有匹配的聊天"
            : filter === "group"
              ? "暂无群聊"
              : filter === "private"
                ? "暂无私聊"
                : "暂无聊天"
        }}
      </p>
      <button v-if="!query" class="empty-action" @click="emit('new-chat')">
        新建聊天
      </button>
    </div>
    <Teleport to="body">
      <div
        v-if="activeChat"
        class="chat-context-backdrop"
        role="dialog"
        aria-modal="true"
        :aria-label="chatTitle(activeChat) + '的操作'"
        @pointerdown="suppressClick = false"
        @pointerdown.self="closeActions"
        @click.capture="guardClick"
        @click.self="closeActions"
        @contextmenu.prevent
        @selectstart.prevent
      >
        <div
          ref="actionMenu"
          class="chat-context-menu"
          :class="{ 'menu-below': menuBelow }"
          role="menu"
          aria-orientation="horizontal"
          :aria-label="chatTitle(activeChat) + '的操作'"
          :style="menuPosition"
          @keydown="menuKeydown"
        >
          <button role="menuitem" @click="setPinned(activeChat)">
            {{ activeChat.pinnedAt ? "取消置顶" : "置顶" }}
          </button>
          <button role="menuitem" @click="toggleUnread(activeChat)">
            {{ activeChat.unread ? "标为已读" : "标为未读" }}
          </button>
          <button
            role="menuitem"
            class="menu-delete"
            @click="remove(activeChat)"
          >
            删除
          </button>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.chat-list-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--list-bg);
}
.list-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 24px 18px 0;
}
.list-heading h2 {
  font-size: 22px;
  letter-spacing: -0.03em;
}
.new-conversation {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 38px;
  padding: 0 12px;
  border: 0;
  border-radius: 999px;
  background: var(--accent);
  color: var(--on-accent);
  font: inherit;
  font-size: 12px;
}
.chat-date-group {
  margin: 12px 12px 6px;
  color: var(--muted);
  font-size: 11px;
  font-weight: 500;
}
.list-toolbar {
  display: flex;
  align-items: center;
  flex: 0 0 calc(32px + 32px * var(--ui-space-scale, 1));
  height: calc(32px + 32px * var(--ui-space-scale, 1));
  gap: calc(10px * var(--ui-space-scale, 1));
  padding: calc(17px * var(--ui-space-scale, 1))
    calc(15px * var(--ui-space-scale, 1)) calc(13px * var(--ui-space-scale, 1));
}
.new-chat {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--ink);
  background: var(--soft);
}
.new-chat:hover {
  background: var(--soft);
}
.list-search {
  display: flex;
  align-items: center;
  flex: 0 0 auto;
  gap: calc(8px * var(--ui-space-scale, 1));
  height: 40px;
  min-width: 0;
  padding: 0 calc(9px * var(--ui-space-scale, 1));
  border: 1px solid transparent;
  border-radius: 999px;
  color: var(--muted);
  background: color-mix(in srgb, var(--panel) 80%, transparent);
}
.list-toolbar > .list-search {
  flex: 1 1 auto;
  min-height: 40px;
  max-height: 40px;
}
.list-search:focus-within {
  border-color: var(--accent);
}
.list-search input {
  width: 100%;
  min-width: 0;
  padding: 0;
  font: inherit;
  height: 30px;
  font-size: calc(13px * var(--ui-font-scale, 1));
  border: 0;
  outline: 0;
  color: var(--ink);
  background: transparent;
}
.chat-filters {
  display: flex;
  align-items: center;
  gap: calc(4px * var(--ui-space-scale, 1));
  padding: 0 calc(14px * var(--ui-space-scale, 1))
    calc(12px * var(--ui-space-scale, 1));
  border-bottom: 0;
}
.chat-filters button {
  border: 0;
  border-radius: 999px;
  min-height: 36px;
  padding: 6px 12px;
  font: inherit;
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
  background: transparent;
}
.chat-filters button.active {
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  font-weight: 500;
}
.chat-count {
  margin-left: auto;
  font-size: calc(10px * var(--ui-font-scale, 1));
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.recent-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 10px 18px;
}
.recent-row,
.chat-context-backdrop {
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.recent-row {
  display: flex;
  align-items: center;
  position: relative;
  border-radius: 16px;
  padding: 0 12px;
  margin-bottom: 4px;
  touch-action: pan-y;
}
.recent-row:hover,
.recent-row:focus-within {
  background: var(--surface-hover);
}
.recent-row.selected {
  background: color-mix(in srgb, var(--accent) 11%, var(--list-bg));
}
.recent-main {
  display: flex;
  align-items: center;
  flex: 1;
  gap: calc(12px * var(--ui-space-scale, 1));
  min-width: 0;
  padding: calc(13px * var(--ui-space-scale, 1)) 0;
  text-decoration: none;
}
.chat-row-content {
  flex: 1;
  min-width: 0;
}
.chat-row-top {
  display: flex;
  align-items: center;
  gap: calc(7px * var(--ui-space-scale, 1));
}
.chat-row-top strong {
  flex: 1;
  min-width: 0;
  font-size: calc(15px * var(--ui-font-scale, 1));
  font-weight: 500;
  color: var(--ink);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.chat-row-top time {
  flex-shrink: 0;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.chat-row-details {
  display: flex;
  align-items: center;
  gap: calc(6px * var(--ui-space-scale, 1));
  min-width: 0;
  margin-top: 5px;
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.chat-row-details > span:first-child {
  flex: 1;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.task-tag {
  font-size: calc(9px * var(--ui-font-scale, 1));
  flex-shrink: 0;
}
.chat-pin {
  flex-shrink: 0;
  color: var(--accent);
}
.chat-unread {
  flex-shrink: 0;
  border-radius: 10px;
  padding: calc(2px * var(--ui-space-scale, 1))
    calc(6px * var(--ui-space-scale, 1));
  font-size: calc(10px * var(--ui-font-scale, 1));
  line-height: 1.3;
  color: #fff;
  background: var(--danger);
}
.recent-row.unread .chat-row-top strong {
  font-weight: 650;
}
.recent-main :deep(.user-avatar) {
  border-radius: 50%;
}
.chat-context-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2000;
  background: transparent;
}
.chat-context-menu {
  position: absolute;
  display: flex;
  width: max-content;
  max-width: calc(100vw - 24px);
  padding: 0 4px;
  border-radius: 8px;
  color: #f5f5f5;
  background: #4b4d50;
  box-shadow: 0 4px 16px rgb(0 0 0 / 15%);
}
.chat-context-menu::after {
  content: "";
  position: absolute;
  top: 100%;
  left: var(--menu-arrow-left, 50%);
  border: 8px solid transparent;
  border-top-color: #4b4d50;
  border-bottom: 0;
  transform: translateX(-50%);
  pointer-events: none;
}
.chat-context-menu.menu-below::after {
  top: auto;
  bottom: 100%;
  border-top: 0;
  border-bottom: 8px solid #4b4d50;
}
.chat-context-menu button {
  position: relative;
  flex: 1 0 auto;
  min-width: 64px;
  min-height: 44px;
  border: 0;
  border-radius: 5px;
  padding: 10px 14px;
  font: inherit;
  font-size: calc(13px * var(--ui-font-scale, 1));
  line-height: 1.4;
  text-align: center;
  white-space: nowrap;
  color: inherit;
  background: transparent;
}
.chat-context-menu button + button::before {
  content: "";
  position: absolute;
  top: 12px;
  bottom: 12px;
  left: 0;
  width: 1px;
  background: rgb(255 255 255 / 10%);
}
.chat-context-menu button:hover,
.chat-context-menu button:focus-visible {
  outline: 0;
  background: rgb(255 255 255 / 12%);
}
.chat-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  flex: 1;
  min-height: 160px;
  gap: calc(11px * var(--ui-space-scale, 1));
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.chat-empty p {
  margin: 0;
}
.empty-action {
  border: 0;
  padding: 5px 8px;
  border-radius: 5px;
  font: inherit;
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--ink);
  background: var(--soft);
}
@media (max-width: 760px) {
  .chat-list-panel {
    background: var(--list-bg);
  }
  .list-toolbar {
    flex-basis: calc(42px + 17px * var(--ui-space-scale, 1));
    height: calc(42px + 17px * var(--ui-space-scale, 1));
    padding: calc(2px * var(--ui-space-scale, 1))
      calc(18px * var(--ui-space-scale, 1))
      calc(15px * var(--ui-space-scale, 1));
  }
  .list-toolbar > .list-search {
    height: 42px;
    min-height: 42px;
    max-height: 42px;
    padding: 0 calc(13px * var(--ui-space-scale, 1));
    border-radius: 999px;
    background: var(--panel);
  }
  .list-search input {
    height: 40px;
    font-size: max(16px, calc(16px * var(--ui-font-scale, 1)));
  }
  .chat-filters {
    display: none;
  }
  .recent-list {
    padding: 0 10px 14px;
  }
  .recent-row {
    padding: 0 10px;
  }
  .recent-main {
    min-height: calc(84px * var(--ui-space-scale, 1));
    padding: calc(15px * var(--ui-space-scale, 1)) 0;
    gap: calc(13px * var(--ui-space-scale, 1));
  }
  .recent-main :deep(.user-avatar) {
    width: 46px !important;
    height: 46px !important;
  }
  .chat-row-top strong {
    font-size: calc(16px * var(--ui-font-scale, 1));
  }
  .chat-row-top time,
  .chat-row-details {
    font-size: calc(13px * var(--ui-font-scale, 1));
  }
  .chat-row-top time {
    font-size: calc(11px * var(--ui-font-scale, 1));
  }
}

/* The wide layout keeps the original flat conversation list. */
@media (min-width: 761px) {
  .chat-list-panel {
    position: relative;
  }
  .list-heading {
    position: absolute;
    top: calc(17px * var(--ui-space-scale, 1) - 6px);
    right: calc(15px * var(--ui-space-scale, 1) - 6px);
    padding: 0;
  }
  .list-heading h2,
  .chat-date-group {
    display: none;
  }
  .new-conversation {
    display: inline-flex;
    gap: 0;
    width: 44px;
    height: 44px;
    min-height: 44px;
    padding: 0;
    border-radius: 12px;
    background: transparent;
    color: var(--ink);
    font-size: 0;
  }
  .new-conversation:hover {
    color: var(--accent);
  }
  .new-conversation svg {
    width: 21px;
    height: 21px;
  }
  .list-toolbar {
    padding-right: calc(25px * var(--ui-space-scale, 1) + 44px);
  }
  .list-toolbar > .list-search {
    height: 32px;
    min-height: 32px;
    max-height: 32px;
    border-radius: 6px;
    background: var(--soft);
  }
  .chat-filters {
    border-bottom: 1px solid var(--line);
  }
  .chat-filters button {
    min-height: 28px;
    padding: 5px 10px;
    border-radius: 5px;
  }
  .chat-filters button.active {
    color: var(--ink);
    background: var(--soft);
  }
  .recent-list {
    padding: 4px 0 18px;
  }
  .recent-row {
    padding: 0 14px;
    margin-bottom: 0;
    border-radius: 0;
  }
  .recent-row.selected {
    background: var(--soft);
  }
  .recent-main {
    padding-top: calc(15px * var(--ui-space-scale, 1));
    padding-bottom: calc(15px * var(--ui-space-scale, 1));
  }
}
</style>
