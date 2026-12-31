<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import {
  isCompleteReplyBubble,
  replyBubbleDelay,
  type ReplySpeed,
} from "../../core/network/reply-pacing";

const props = withDefaults(
  defineProps<{
    bubbles: string[];
    animate?: boolean;
    streaming?: boolean;
    continuous?: boolean;
    stopped?: boolean;
    speed?: ReplySpeed;
  }>(),
  { animate: false, streaming: false, stopped: false, speed: "natural" },
);
const emit = defineEmits<{ reveal: []; pending: [value: boolean] }>();
const visibleCount = ref(0);
let animated = false;
let startedAt: number | undefined;
let lastRevealedAt: number | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let pending: boolean | undefined;
function reportPending() {
  const next = !props.stopped && visibleCount.value < props.bubbles.length;
  if (next !== pending) emit("pending", (pending = next));
}

function cancelTimer() {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}

function revealNext() {
  cancelTimer();
  const available =
    props.bubbles.length -
    Number(
      props.streaming &&
        !props.continuous &&
        !isCompleteReplyBubble(props.bubbles.at(-1) ?? ""),
    );
  if (visibleCount.value >= available) {
    reportPending();
    return;
  }
  startedAt ??= Date.now();
  const remaining = Math.max(
    0,
    replyBubbleDelay(
      props.bubbles[visibleCount.value] ?? "",
      props.speed,
      lastRevealedAt === undefined,
    ) -
      (Date.now() - (lastRevealedAt ?? startedAt)),
  );
  if (remaining > 0) {
    timer = setTimeout(revealNext, remaining);
    reportPending();
    return;
  }
  visibleCount.value++;
  lastRevealedAt = Date.now();
  emit("reveal");
  reportPending();
  if (visibleCount.value < available) revealNext();
}

watch(
  [
    () => props.bubbles,
    () => props.animate,
    () => props.streaming,
    () => props.continuous,
    () => props.stopped,
    () => props.speed,
  ],
  () => {
    cancelTimer();
    // A completed stream still needs to finish revealing its queued bubbles.
    animated ||= props.animate;
    if (!props.bubbles.length) {
      visibleCount.value = 0;
      startedAt = undefined;
      lastRevealedAt = undefined;
      animated = props.animate;
      reportPending();
      return;
    }
    if (!animated || props.stopped) {
      const increased = visibleCount.value < props.bubbles.length;
      visibleCount.value = props.bubbles.length;
      if (increased) emit("reveal");
      reportPending();
      return;
    }
    visibleCount.value = Math.min(visibleCount.value, props.bubbles.length);
    revealNext();
  },
  { immediate: true },
);

onBeforeUnmount(cancelTimer);
</script>

<template>
  <div class="message-bubbles">
    <template
      v-for="(html, index) in bubbles.slice(0, visibleCount)"
      :key="index"
    >
      <slot :html="html" :index="index" />
    </template>
  </div>
</template>
