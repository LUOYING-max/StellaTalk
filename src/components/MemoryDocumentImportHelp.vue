<script setup lang="ts">
import { computed, ref } from "vue";
import { Download } from "lucide-vue-next";
import memoryTemplate from "../assets/templates/persona-memory.md?raw";
import personalityTemplate from "../assets/templates/persona-personality.md?raw";
import { exportTextFile } from "../core/platform/files";

const props = defineProps<{
  target: "memory" | "systemPrompt";
  disabled?: boolean;
}>();
const downloading = ref(false);
const error = ref("");
const template = computed(() =>
  props.target === "memory"
    ? { label: "记忆", content: memoryTemplate, filename: "樱绊-记忆模板.md" }
    : {
        label: "性格",
        content: personalityTemplate,
        filename: "樱绊-性格模板.md",
      },
);

async function downloadTemplate() {
  if (props.disabled || downloading.value) return;
  downloading.value = true;
  error.value = "";
  try {
    await exportTextFile({
      content: template.value.content,
      filename: template.value.filename,
      mimeType: "text/markdown;charset=utf-8",
    });
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "模板下载失败，请重试。";
  } finally {
    downloading.value = false;
  }
}
</script>

<template>
  <button
    class="btn small memory-template-download"
    type="button"
    :aria-label="`下载${template.label}模板`"
    :disabled="disabled || downloading"
    @click="downloadTemplate"
  >
    <Download :size="14" />{{ downloading ? "准备中…" : "下载模板" }}
  </button>
  <p v-if="error" class="memory-template-error" role="alert">{{ error }}</p>
</template>

<style scoped>
.memory-template-download {
  min-height: 44px;
  white-space: nowrap;
}
.memory-template-error {
  flex-basis: 100%;
  margin: 0;
  color: var(--danger);
  font-size: calc(12px * var(--ui-font-scale, 1));
  line-height: 1.65;
  overflow-wrap: anywhere;
}
</style>
