<script setup lang="ts">
import { computed } from "vue";
import { X } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";

const props = defineProps<{
  event: {
    id: string;
    conversationId: string;
    senderName: string;
    avatar?: string | null;
    content: string;
  } | null;
}>();
const emit = defineEmits<{ open: []; dismiss: [] }>();
const preview = computed(() =>
  (props.event?.content ?? "")
    .replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240),
);
</script>

<template>
  <Transition name="incoming-banner">
    <section
      v-if="event"
      :key="event.id"
      class="incoming-message-banner"
      aria-label="新消息提醒"
    >
      <button
        class="incoming-message-open"
        type="button"
        :aria-label="`查看 ${event.senderName} 的新消息`"
        @click="emit('open')"
      >
        <UserAvatar
          :avatar="event.avatar ?? undefined"
          :name="event.senderName"
          :size="40"
        />
        <span class="incoming-message-copy" role="status" aria-live="polite">
          <strong>{{ event.senderName }}</strong>
          <span>{{ preview || "收到一条新消息" }}</span>
        </span>
      </button>
      <button
        class="incoming-message-dismiss"
        type="button"
        aria-label="关闭新消息提醒"
        @click="emit('dismiss')"
      >
        <X :size="17" />
      </button>
    </section>
  </Transition>
</template>

<style scoped>
.incoming-message-banner {
  position: fixed;
  z-index: 1500;
  top: calc(16px + env(safe-area-inset-top));
  left: 50%;
  display: flex;
  width: min(420px, calc(100vw - 24px));
  max-width: 100%;
  transform: translateX(-50%);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 10px 36px #0003;
}
.incoming-message-open {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  gap: 12px;
  padding: 14px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.incoming-message-copy {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}
.incoming-message-copy strong {
  overflow: hidden;
  color: var(--ink);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.incoming-message-copy > span {
  display: -webkit-box;
  overflow: hidden;
  color: var(--muted);
  font-size: 12px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.incoming-message-dismiss {
  display: grid;
  flex-shrink: 0;
  width: 40px;
  align-self: stretch;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--muted);
  cursor: pointer;
}
.incoming-message-open:focus-visible,
.incoming-message-dismiss:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -3px;
}
.incoming-banner-enter-active,
.incoming-banner-leave-active {
  transition:
    opacity 160ms ease,
    margin-top 160ms ease;
}
.incoming-banner-enter-from,
.incoming-banner-leave-to {
  opacity: 0;
  margin-top: -12px;
}
@media (prefers-reduced-motion: reduce) {
  .incoming-banner-enter-active,
  .incoming-banner-leave-active {
    transition: none;
  }
}
</style>
