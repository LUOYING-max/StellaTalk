<script setup lang="ts">
import { nextTick, reactive, ref, watch } from "vue";
import { X } from "lucide-vue-next";
import type { FeedbackAttachment } from "../core/feedback/types";

const props = defineProps<{
  attachments: FeedbackAttachment[];
  loader: (id: string) => Promise<string>;
}>();
const sources = reactive<Record<string, string>>({});
const failed = reactive<Record<string, boolean>>({});
const preview = ref("");
let version = 0;

watch(
  () => props.attachments.map((item) => item.id).join(","),
  async () => {
    const current = ++version;
    for (const attachment of props.attachments) {
      if (sources[attachment.id] || failed[attachment.id]) continue;
      try {
        const source = await props.loader(attachment.id);
        if (current === version) sources[attachment.id] = source;
      } catch {
        if (current === version) failed[attachment.id] = true;
      }
    }
  },
  { immediate: true },
);

function openPreview(id: string) {
  const source = sources[id];
  if (!source) return;
  preview.value = source;
  void nextTick(() => {
    document
      .querySelector<HTMLButtonElement>(".feedback-attachment-close")
      ?.focus({ preventScroll: true });
  });
}
</script>

<template>
  <div class="feedback-attachments">
    <button
      v-for="attachment in attachments"
      :key="attachment.id"
      type="button"
      class="feedback-attachment"
      :aria-label="'查看反馈图片'"
      @click="openPreview(attachment.id)"
    >
      <img
        v-if="sources[attachment.id]"
        :src="sources[attachment.id]"
        :width="attachment.width"
        :height="attachment.height"
        alt="反馈图片"
        loading="lazy"
        decoding="async"
      />
      <span v-else-if="failed[attachment.id]" class="feedback-attachment-state"
        >图片不可用</span
      >
      <span v-else class="feedback-attachment-state">加载中…</span>
    </button>
    <Teleport to="body">
      <div
        v-if="preview"
        class="feedback-attachment-viewer"
        role="dialog"
        aria-modal="true"
        aria-label="反馈图片预览"
        @click="preview = ''"
      >
        <img :src="preview" alt="反馈图片预览" />
        <button
          type="button"
          class="feedback-attachment-close"
          aria-label="关闭图片预览"
          @click.stop="preview = ''"
        >
          <X :size="22" />
        </button>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.feedback-attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}
.feedback-attachment {
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: var(--soft, #eeecef);
  overflow: hidden;
  cursor: zoom-in;
}
.feedback-attachment img {
  display: block;
  width: auto;
  height: auto;
  max-width: min(150px, 42vw);
  max-height: 150px;
  object-fit: cover;
}
.feedback-attachment-state {
  padding: 18px 14px;
  color: var(--muted, #747780);
  font-size: 11px;
}
.feedback-attachment-viewer {
  position: fixed;
  inset: 0;
  z-index: 2600;
  display: grid;
  place-items: center;
  padding: 24px;
  background: rgb(0 0 0 / 82%);
}
.feedback-attachment-viewer img {
  max-width: min(94vw, 1400px);
  max-height: 86vh;
  object-fit: contain;
  border-radius: 8px;
}
.feedback-attachment-close {
  position: absolute;
  top: max(16px, env(safe-area-inset-top));
  right: max(16px, env(safe-area-inset-right));
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid rgb(255 255 255 / 22%);
  border-radius: 50%;
  background: rgb(0 0 0 / 45%);
  color: #fff;
  cursor: pointer;
}
</style>
