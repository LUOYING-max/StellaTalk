<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from "vue";
import { Capacitor } from "@capacitor/core";
import { ArrowLeft, Download, LoaderCircle, Share2 } from "lucide-vue-next";
import type { MessageAttachment } from "../data/models";
import { canShareMediaFile, exportMediaFile } from "../core/platform/files";

const props = withDefaults(
  defineProps<{
    attachment: MessageAttachment;
    source: string;
    blob?: Blob;
    loading?: boolean;
    loadError?: string;
    returnLabel?: string;
  }>(),
  { blob: undefined, loading: false, loadError: "", returnLabel: "返回聊天" },
);
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement>();
const closeButton = ref<HTMLButtonElement>();
const busy = ref(false);
const status = ref("");
const error = ref("");
const prior = document.activeElement as HTMLElement | null;
const appRoot = document.getElementById("app");
const wasInert = appRoot?.inert || false;
const native = Capacitor.isNativePlatform();
let active = true;
const filename = computed(() => {
  const name = props.attachment.name.trim() || "聊天图片";
  if (/\.(png|jpe?g|gif|webp)$/i.test(name)) return name;
  const extension = props.attachment.mimeType.split("/")[1] || "png";
  return `${name}.${extension === "jpeg" ? "jpg" : extension}`;
});
const shareAvailable = computed(() =>
  props.blob ? canShareMediaFile(props.blob, filename.value) : false,
);

function onKey(event: KeyboardEvent) {
  const dialogs = document.querySelectorAll('[aria-modal="true"]');
  if (dialogs[dialogs.length - 1] !== panel.value) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    emit("close");
  } else if (event.key === "Tab") {
    const buttons = [
      ...(panel.value?.querySelectorAll<HTMLButtonElement>(
        "button:not([disabled])",
      ) || []),
    ];
    const first = buttons[0];
    const last = buttons.at(-1);
    if (
      event.shiftKey &&
      (document.activeElement === first ||
        document.activeElement === panel.value)
    ) {
      event.preventDefault();
      last?.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first?.focus();
    }
  }
}

async function exportImage(action: "save" | "share") {
  if (busy.value || !props.blob || props.loading) return;
  busy.value = true;
  error.value = "";
  status.value = "";
  try {
    const result = await exportMediaFile({
      blob: props.blob,
      filename: filename.value,
      action,
    });
    if (active)
      status.value =
        result === "downloaded"
          ? "已开始下载图片"
          : result === "shared"
            ? "已交给所选应用"
            : "";
  } catch (cause) {
    if (active)
      error.value =
        cause instanceof Error ? cause.message : "图片导出失败，请重试。";
  } finally {
    if (active) busy.value = false;
  }
}

onMounted(async () => {
  if (appRoot) appRoot.inert = true;
  document.addEventListener("keydown", onKey, true);
  await nextTick();
  if (active) closeButton.value?.focus({ preventScroll: true });
});
onUnmounted(() => {
  active = false;
  document.removeEventListener("keydown", onKey, true);
  if (appRoot) appRoot.inert = wasInert;
  if (prior?.isConnected) prior.focus({ preventScroll: true });
});
</script>

<template>
  <Teleport to="body">
    <section
      ref="panel"
      class="media-viewer"
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      tabindex="-1"
      @pointerdown.stop
      @contextmenu.prevent
    >
      <button
        ref="closeButton"
        class="media-viewer-close"
        type="button"
        aria-label="关闭图片预览"
        :title="returnLabel"
        @click="emit('close')"
      >
        <ArrowLeft :size="24" :stroke-width="1.7" />
      </button>
      <div class="media-viewer-stage">
        <img
          v-if="source"
          class="media-full-preview"
          :src="source"
          :alt="attachment.name || '聊天图片'"
          draggable="false"
        />
      </div>
      <p
        v-if="error || loadError"
        class="media-viewer-status error"
        role="alert"
      >
        {{ error || loadError }}
      </p>
      <p v-else-if="loading" class="media-viewer-status" role="status">
        正在准备原图…
      </p>
      <p v-else-if="status" class="media-viewer-status" role="status">
        {{ status }}
      </p>
      <div class="media-viewer-actions">
        <button
          type="button"
          :aria-label="native ? '保存或分享图片' : '保存图片'"
          :title="native ? '保存或分享图片' : '保存图片'"
          :disabled="busy || loading || !blob"
          @click="exportImage('save')"
        >
          <LoaderCircle v-if="busy" class="spin" :size="22" />
          <Download v-else :size="22" :stroke-width="1.7" />
        </button>
        <button
          v-if="!native && shareAvailable"
          type="button"
          aria-label="分享图片"
          title="分享图片"
          :disabled="busy || loading || !blob"
          @click="exportImage('share')"
        >
          <Share2 :size="21" :stroke-width="1.7" />
        </button>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.media-viewer {
  position: fixed;
  inset: 0;
  z-index: 2200;
  height: var(--app-height, 100dvh);
  overflow: hidden;
  background: #000;
  color: #fff;
  outline: none;
  overscroll-behavior: contain;
}
.media-viewer-stage {
  position: absolute;
  inset: max(68px, calc(env(safe-area-inset-top) + 56px))
    max(12px, env(safe-area-inset-right))
    max(96px, calc(env(safe-area-inset-bottom) + 80px))
    max(12px, env(safe-area-inset-left));
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
}
.media-full-preview {
  display: block;
  width: 100%;
  height: 100%;
  max-width: 1600px;
  object-fit: contain;
  user-select: none;
  -webkit-touch-callout: none;
}
.media-viewer-close,
.media-viewer-actions button {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  padding: 0;
  border: 1px solid rgb(255 255 255 / 10%);
  border-radius: 50%;
  background: rgb(255 255 255 / 12%);
  color: #fff;
}
.media-viewer-close {
  position: absolute;
  z-index: 1;
  top: max(12px, env(safe-area-inset-top));
  left: max(12px, env(safe-area-inset-left));
}
.media-viewer-actions {
  position: absolute;
  display: flex;
  gap: 14px;
  right: max(22px, env(safe-area-inset-right));
  bottom: max(24px, calc(env(safe-area-inset-bottom) + 12px));
}
.media-viewer-close:hover,
.media-viewer-actions button:hover {
  background: rgb(255 255 255 / 22%);
}
.media-viewer button:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 4px;
}
.media-viewer-status {
  position: absolute;
  left: max(20px, env(safe-area-inset-left));
  right: 156px;
  bottom: max(36px, calc(env(safe-area-inset-bottom) + 24px));
  font-size: 12px;
  color: #d6d6d6;
}
.media-viewer-status.error {
  color: #ffb8b8;
}
.spin {
  animation: media-viewer-spin 1s linear infinite;
}
@keyframes media-viewer-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
