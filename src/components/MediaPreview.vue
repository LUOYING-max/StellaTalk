<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { Capacitor } from "@capacitor/core";
import {
  ArrowLeft,
  Download,
  LoaderCircle,
  Share2,
  ZoomIn,
  ZoomOut,
} from "lucide-vue-next";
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
const stage = ref<HTMLElement>();
const image = ref<HTMLImageElement>();
const closeButton = ref<HTMLButtonElement>();
const scale = ref(1);
const offset = ref({ x: 0, y: 0 });
const imageFailed = ref(false);
const pointers = new Map<number, { x: number; y: number }>();
let tap: { x: number; y: number; moved: boolean } | undefined;
let lastTap: { x: number; y: number; time: number } | undefined;
let lastTouchZoom = 0;
let resizeObserver: ResizeObserver | undefined;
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

function resetView() {
  scale.value = 1;
  offset.value = { x: 0, y: 0 };
  pointers.clear();
  tap = undefined;
  lastTap = undefined;
}

function constrainOffset(x: number, y: number, zoom = scale.value) {
  const bounds = stage.value?.getBoundingClientRect();
  if (!bounds?.width || !bounds.height) return { x: 0, y: 0 };
  const width =
    image.value?.naturalWidth || props.attachment.width || bounds.width;
  const height =
    image.value?.naturalHeight || props.attachment.height || bounds.height;
  const fit = Math.min(bounds.width / width, bounds.height / height);
  const limitX = Math.max(0, (width * fit * zoom - bounds.width) / 2);
  const limitY = Math.max(0, (height * fit * zoom - bounds.height) / 2);
  return {
    x: Math.max(-limitX, Math.min(limitX, x)),
    y: Math.max(-limitY, Math.min(limitY, y)),
  };
}

function zoomTo(zoom: number, clientX?: number, clientY?: number) {
  const bounds = stage.value?.getBoundingClientRect();
  const next = Math.max(1, Math.min(4, zoom));
  if (!bounds || !props.source || imageFailed.value) return;
  const x =
    clientX === undefined ? 0 : clientX - bounds.left - bounds.width / 2;
  const y =
    clientY === undefined ? 0 : clientY - bounds.top - bounds.height / 2;
  const ratio = next / scale.value;
  offset.value = constrainOffset(
    x - (x - offset.value.x) * ratio,
    y - (y - offset.value.y) * ratio,
    next,
  );
  scale.value = next;
}

function toggleZoom(event: MouseEvent) {
  // Touch double taps also synthesize dblclick on some WebViews.
  if (Date.now() - lastTouchZoom < 500) return;
  zoomTo(scale.value > 1 ? 1 : 2, event.clientX, event.clientY);
}

function pointerDown(event: PointerEvent) {
  if (event.pointerType === "mouse" && event.button !== 0) return;
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  tap =
    pointers.size === 1
      ? { x: event.clientX, y: event.clientY, moved: false }
      : undefined;
  try {
    stage.value?.setPointerCapture(event.pointerId);
  } catch {
    // Synthetic events and interrupted native gestures may have no active pointer.
  }
}

function pointerMove(event: PointerEvent) {
  const previous = pointers.get(event.pointerId);
  if (!previous) return;
  if (tap && Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > 8)
    tap.moved = true;
  const before = [...pointers.values()].slice(0, 2);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const after = [...pointers.values()].slice(0, 2);
  if (before.length === 2 && after.length === 2) {
    const a = before[0]!;
    const b = before[1]!;
    const c = after[0]!;
    const d = after[1]!;
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    const nextDistance = Math.hypot(d.x - c.x, d.y - c.y);
    if (distance > 0) {
      const x = (a.x + b.x) / 2;
      const y = (a.y + b.y) / 2;
      zoomTo((scale.value * nextDistance) / distance, x, y);
      offset.value = constrainOffset(
        offset.value.x + (c.x + d.x) / 2 - x,
        offset.value.y + (c.y + d.y) / 2 - y,
      );
    }
  } else if (scale.value > 1) {
    offset.value = constrainOffset(
      offset.value.x + event.clientX - previous.x,
      offset.value.y + event.clientY - previous.y,
    );
  }
}

function pointerEnd(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return;
  if (
    event.type === "pointerup" &&
    event.pointerType === "touch" &&
    tap &&
    !tap.moved
  ) {
    const now = Date.now();
    if (
      lastTap &&
      now - lastTap.time < 300 &&
      Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) < 24
    ) {
      zoomTo(scale.value > 1 ? 1 : 2, event.clientX, event.clientY);
      lastTouchZoom = now;
      lastTap = undefined;
    } else lastTap = { x: event.clientX, y: event.clientY, time: now };
  } else lastTap = undefined;
  tap = undefined;
  pointers.delete(event.pointerId);
}

function wheelZoom(event: WheelEvent) {
  if (!event.deltaY) return;
  const delta =
    event.deltaY *
    (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 200 : 1);
  zoomTo(
    scale.value * Math.exp(-Math.max(-500, Math.min(500, delta)) / 400),
    event.clientX,
    event.clientY,
  );
}

watch(
  () => props.source,
  () => {
    resetView();
    imageFailed.value = false;
    error.value = "";
    status.value = "";
  },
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
  } else if (["+", "=", "-", "0"].includes(event.key)) {
    event.preventDefault();
    zoomTo(
      event.key === "0" ? 1 : scale.value * (event.key === "-" ? 0.8 : 1.25),
    );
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
  window.addEventListener("resize", resetView);
  if (typeof ResizeObserver !== "undefined" && stage.value) {
    resizeObserver = new ResizeObserver(resetView);
    resizeObserver.observe(stage.value);
  }
  await nextTick();
  if (active) closeButton.value?.focus({ preventScroll: true });
});
onUnmounted(() => {
  active = false;
  document.removeEventListener("keydown", onKey, true);
  window.removeEventListener("resize", resetView);
  resizeObserver?.disconnect();
  pointers.clear();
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
      @touchmove.prevent.stop
      @gesturestart.prevent.stop
      @gesturechange.prevent.stop
      @gestureend.prevent.stop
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
      <div
        ref="stage"
        class="media-viewer-stage"
        :class="{ zoomed: scale > 1 }"
        @pointerdown="pointerDown"
        @pointermove="pointerMove"
        @pointerup="pointerEnd"
        @pointercancel="pointerEnd"
        @lostpointercapture="pointerEnd"
        @dblclick.prevent="toggleZoom"
        @wheel.prevent.stop="wheelZoom"
      >
        <img
          v-if="source"
          ref="image"
          class="media-full-preview"
          :src="source"
          :alt="attachment.name || '聊天图片'"
          :style="{
            transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
          }"
          draggable="false"
          @load="resetView"
          @error="imageFailed = true"
        />
      </div>
      <div class="media-viewer-zoom">
        <button
          type="button"
          aria-label="缩小图片"
          title="缩小图片"
          :disabled="scale <= 1 || !source || imageFailed"
          @click="zoomTo(scale / 1.5)"
        >
          <ZoomOut :size="22" :stroke-width="1.7" />
        </button>
        <button
          type="button"
          aria-label="放大图片"
          title="放大图片"
          :disabled="scale >= 4 || !source || imageFailed"
          @click="zoomTo(scale * 1.5)"
        >
          <ZoomIn :size="22" :stroke-width="1.7" />
        </button>
      </div>
      <p
        v-if="error || loadError || imageFailed"
        class="media-viewer-status error"
        role="alert"
      >
        {{ error || loadError || "图片加载失败，请关闭后重试。" }}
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
  touch-action: none;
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
  overflow: hidden;
  touch-action: none;
  cursor: zoom-in;
}
.media-viewer-stage.zoomed {
  cursor: grab;
}
.media-viewer-stage.zoomed:active {
  cursor: grabbing;
}
.media-full-preview {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  user-select: none;
  -webkit-touch-callout: none;
}
.media-viewer-close,
.media-viewer-zoom button,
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
.media-viewer-zoom {
  position: absolute;
  top: max(12px, env(safe-area-inset-top));
  right: max(12px, env(safe-area-inset-right));
  display: flex;
  gap: 10px;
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
.media-viewer-zoom button:hover,
.media-viewer-actions button:hover {
  background: rgb(255 255 255 / 22%);
}
.media-viewer button:disabled {
  opacity: 0.4;
  cursor: default;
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
