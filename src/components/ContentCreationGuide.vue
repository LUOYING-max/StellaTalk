<script setup lang="ts">
import { ref } from "vue";
import { Download } from "lucide-vue-next";
import guide from "../../docs/admin-animation-guide.md?raw";
import { exportTextFile } from "../core/platform/files";
defineProps<{ admin?: boolean }>();
const busy = ref(false);
const status = ref("");
async function download() {
  if (busy.value) return;
  busy.value = true;
  status.value = "";
  try {
    const result = await exportTextFile({
      content: guide,
      filename: "樱绊-管理员主题与动效制作说明.md",
      mimeType: "text/markdown;charset=utf-8",
    });
    status.value =
      result === "cancelled"
        ? ""
        : result === "shared"
          ? "已分享。"
          : "已导出。";
  } catch (cause) {
    status.value =
      cause instanceof Error ? cause.message : "制作说明导出失败，请重试。";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <div class="content-creation-guide">
    <button
      :class="admin ? 'admin-button' : 'btn'"
      type="button"
      :disabled="busy"
      @click="download"
    >
      <Download :size="15" />{{ busy ? "导出中…" : "动效制作说明" }}</button
    ><small v-if="status" role="status">{{ status }}</small>
  </div>
</template>
<style scoped>
.content-creation-guide {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.content-creation-guide small {
  font-size: 11px;
  color: var(--muted, #747780);
}
</style>
