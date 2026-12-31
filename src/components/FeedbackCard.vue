<script setup lang="ts">
import { computed, inject, onBeforeUnmount, useId } from "vue";
import { useRouter } from "vue-router";
import { ChevronRight, MessageSquareText } from "lucide-vue-next";
import { authState } from "../core/auth/session";
import { feedbackState, startFeedbackPolling } from "../core/feedback";

const router = useRouter();
const descriptionId = useId();
const state = feedbackState;
const authenticated = computed(
  () =>
    authState.status === "authenticated" &&
    !!authState.user &&
    !!authState.accessToken,
);
const unread = computed(() => state.result?.unreadCount ?? 0);
const stopPolling = inject("stellatalk:swipe-preview", false)
  ? () => {}
  : startFeedbackPolling();
onBeforeUnmount(stopPolling);

function openConversation() {
  if (!authenticated.value) return;
  void router.push("/chats/official-feedback");
}
</script>

<template>
  <button
    class="feedback-card"
    type="button"
    aria-label="联系官方"
    :aria-describedby="descriptionId"
    :disabled="!authenticated"
    @click="openConversation"
  >
    <span class="feedback-card-copy">
      <span class="feedback-card-icon"
        ><MessageSquareText :size="19" aria-hidden="true"
      /></span>
      <span class="feedback-card-text">
        <strong>联系官方</strong>
        <span :id="descriptionId" class="feedback-card-description"
          >问题、建议和想说的话，都可以告诉我们。</span
        >
        <span v-if="!authenticated" class="feedback-signin"
          >登录后可提交反馈并查看官方回复。</span
        >
      </span>
    </span>
    <span
      v-if="unread"
      class="feedback-badge"
      :aria-label="`${unread} 条未读回复`"
      >{{ unread > 99 ? "99+" : unread }}</span
    >
    <ChevronRight class="feedback-card-chevron" :size="17" aria-hidden="true" />
  </button>
</template>

<style scoped>
.feedback-card {
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  padding: calc(16px * var(--ui-space-scale, 1));
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
  text-align: left;
}
.feedback-card:hover:not(:disabled) {
  background: var(--surface-hover);
}
.feedback-card:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.feedback-card-copy {
  display: flex;
  align-items: center;
  gap: 11px;
  flex: 1;
  min-width: 0;
}
.feedback-card-text {
  min-width: 0;
}
.feedback-card-chevron {
  flex-shrink: 0;
  color: var(--muted);
}
.feedback-card-icon {
  display: grid;
  place-items: center;
  color: var(--muted);
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 11px;
  background: var(--soft);
}
.feedback-card strong {
  font-size: calc(13px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.feedback-card-description,
.feedback-signin {
  display: block;
  margin-top: 5px;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.7;
}
.feedback-card > .feedback-badge {
  flex-shrink: 0;
}
.feedback-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 19px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--accent);
  color: var(--on-accent);
  font-size: 10px;
  font-weight: 600;
  line-height: 1.4;
}
@media (max-width: 480px) {
  .feedback-card {
    padding: 16px;
  }
}
</style>
