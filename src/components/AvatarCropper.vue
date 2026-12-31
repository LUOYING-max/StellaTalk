<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RotateCcw, X } from "lucide-vue-next";
import { avatarCropRect, type AvatarCrop } from "../core/media/avatar-crop";

const props = defineProps<{ image: HTMLImageElement }>();
const emit = defineEmits<{ close: []; save: [crop: AvatarCrop] }>();
const canvas = ref<HTMLCanvasElement>();
const panel = ref<HTMLElement>();
const zoom = ref(1);
const x = ref(0.5);
const y = ref(0.5);
const error = ref("");
const prior = document.activeElement as HTMLElement | null;
type Point = { x: number; y: number };
const pointers = new Map<number, Point>();
let gesture: { anchor: Point; zoom: number; distance: number } | undefined;
const clamp = (value: number, min = 0, max = 1) =>
  Math.max(min, Math.min(max, value));

function render() {
  if (!canvas.value) return;
  try {
    const context = canvas.value.getContext("2d");
    if (!context) throw new Error("当前设备无法裁剪图片。");
    const area = avatarCropRect(
      props.image.naturalWidth,
      props.image.naturalHeight,
      {
        zoom: zoom.value,
        x: x.value,
        y: y.value,
      },
    );
    context.clearRect(0, 0, 512, 512);
    context.drawImage(
      props.image,
      area.x,
      area.y,
      area.side,
      area.side,
      0,
      0,
      512,
      512,
    );
    error.value = "";
  } catch (cause) {
    error.value =
      cause instanceof Error ? cause.message : "头像预览失败，请重新选择图片。";
  }
}
watch([zoom, x, y], render);

function reset() {
  zoom.value = 1;
  x.value = y.value = 0.5;
  rebaseGesture();
}
function currentArea() {
  return avatarCropRect(props.image.naturalWidth, props.image.naturalHeight, {
    zoom: zoom.value,
    x: x.value,
    y: y.value,
  });
}
function pointerPosition(clientX: number, clientY: number): Point {
  const bounds = canvas.value!.getBoundingClientRect();
  return {
    x: (clientX - bounds.left) / bounds.width,
    y: (clientY - bounds.top) / bounds.height,
  };
}
function pointerLayout() {
  const [first, second] = [...pointers.values()];
  if (!first) return;
  return {
    center: second
      ? pointerPosition((first.x + second.x) / 2, (first.y + second.y) / 2)
      : pointerPosition(first.x, first.y),
    distance: second
      ? Math.max(1, Math.hypot(first.x - second.x, first.y - second.y))
      : 1,
  };
}
function rebaseGesture() {
  const layout = pointerLayout();
  if (!layout) {
    gesture = undefined;
    return;
  }
  const area = currentArea();
  gesture = {
    anchor: {
      x: area.x + layout.center.x * area.side,
      y: area.y + layout.center.y * area.side,
    },
    zoom: zoom.value,
    distance: layout.distance,
  };
}
// Keep the image point underneath the fingers (or wheel cursor) in place.
function placeAnchor(nextZoom: number, anchor: Point, center: Point) {
  zoom.value = clamp(nextZoom, 1, 4);
  const side =
    Math.min(props.image.naturalWidth, props.image.naturalHeight) / zoom.value;
  const rangeX = props.image.naturalWidth - side;
  const rangeY = props.image.naturalHeight - side;
  x.value = rangeX ? clamp((anchor.x - center.x * side) / rangeX) : 0.5;
  y.value = rangeY ? clamp((anchor.y - center.y * side) / rangeY) : 0.5;
}
function beginGesture(event: PointerEvent) {
  if (event.button !== 0) return;
  event.preventDefault();
  canvas.value?.focus({ preventScroll: true });
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  canvas.value?.setPointerCapture?.(event.pointerId);
  rebaseGesture();
}
function moveGesture(event: PointerEvent) {
  if (!pointers.has(event.pointerId) || !gesture) return;
  event.preventDefault();
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  const layout = pointerLayout()!;
  placeAnchor(
    (gesture.zoom * layout.distance) / gesture.distance,
    gesture.anchor,
    layout.center,
  );
  rebaseGesture();
}
function endGesture(event: PointerEvent) {
  if (!pointers.delete(event.pointerId)) return;
  if (canvas.value?.hasPointerCapture?.(event.pointerId))
    canvas.value.releasePointerCapture(event.pointerId);
  rebaseGesture();
}
function zoomAt(nextZoom: number, center: Point) {
  const area = currentArea();
  placeAnchor(
    nextZoom,
    {
      x: area.x + center.x * area.side,
      y: area.y + center.y * area.side,
    },
    center,
  );
  rebaseGesture();
}
function onWheel(event: WheelEvent) {
  const bounds = canvas.value!.getBoundingClientRect();
  const delta =
    event.deltaY *
    (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1);
  zoomAt(
    zoom.value * Math.exp(-delta * 0.002),
    pointerPosition(event.clientX, event.clientY),
  );
}
function onCanvasKey(event: KeyboardEvent) {
  if (["+", "=", "-", "_"].includes(event.key)) {
    zoomAt(zoom.value * (["+", "="].includes(event.key) ? 1.1 : 1 / 1.1), {
      x: 0.5,
      y: 0.5,
    });
  } else if (event.key === "0") {
    reset();
  } else if (event.key.startsWith("Arrow")) {
    const area = currentArea();
    const step = event.shiftKey ? 40 : 12;
    const bounds = canvas.value!.getBoundingClientRect();
    placeAnchor(
      zoom.value,
      {
        x: area.x + area.side / 2,
        y: area.y + area.side / 2,
      },
      {
        x:
          0.5 +
          (event.key === "ArrowLeft"
            ? -step
            : event.key === "ArrowRight"
              ? step
              : 0) /
            bounds.width,
        y:
          0.5 +
          (event.key === "ArrowUp"
            ? -step
            : event.key === "ArrowDown"
              ? step
              : 0) /
            bounds.height,
      },
    );
    rebaseGesture();
  } else return;
  event.preventDefault();
  event.stopPropagation();
}
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    emit("close");
  }
  if (event.key !== "Tab" || !panel.value) return;
  event.stopPropagation();
  const controls = [
    ...panel.value.querySelectorAll<HTMLElement>(
      "button:not([disabled]),[tabindex='0']",
    ),
  ];
  const first = controls[0],
    last = controls.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
onMounted(() => {
  render();
  panel.value?.querySelector<HTMLElement>("button")?.focus();
});
onBeforeUnmount(() => {
  pointers.clear();
  gesture = undefined;
  void nextTick(
    () => prior?.isConnected && prior.focus({ preventScroll: true }),
  );
});
</script>

<template>
  <Teleport to="body">
    <div
      class="avatar-crop-backdrop"
      @click.self="emit('close')"
      @keydown="onKey"
    >
      <section
        ref="panel"
        class="avatar-crop-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="avatar-crop-title"
      >
        <header>
          <h2 id="avatar-crop-title">裁剪头像</h2>
          <button
            type="button"
            class="btn icon"
            aria-label="取消头像裁剪"
            @click="emit('close')"
          >
            <X :size="20" />
          </button>
        </header>
        <div class="avatar-crop-body">
          <p id="avatar-crop-help" class="muted">
            双指缩放，单指拖动；电脑可用滚轮缩放。
          </p>
          <div class="avatar-crop-preview">
            <canvas
              ref="canvas"
              width="512"
              height="512"
              tabindex="0"
              aria-label="头像裁剪预览"
              aria-describedby="avatar-crop-help"
              aria-keyshortcuts="ArrowUp ArrowDown ArrowLeft ArrowRight + - 0"
              @pointerdown="beginGesture"
              @pointermove="moveGesture"
              @pointerup="endGesture"
              @pointercancel="endGesture"
              @lostpointercapture="endGesture"
              @wheel.prevent="onWheel"
              @keydown="onCanvasKey"
            />
            <span class="avatar-crop-mask" aria-hidden="true" />
          </div>
          <button type="button" class="btn small" @click="reset">
            <RotateCcw :size="15" />重置位置
          </button>
          <p v-if="error" class="error-text" role="alert">{{ error }}</p>
        </div>
        <footer>
          <button type="button" class="btn" @click="emit('close')">取消</button>
          <button
            type="button"
            class="btn primary"
            :disabled="!!error"
            @click="emit('save', { zoom, x, y })"
          >
            使用此头像
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.avatar-crop-backdrop {
  position: fixed;
  inset: 0;
  z-index: 2300;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 12px;
  background: rgb(0 0 0 / 58%);
}
.avatar-crop-dialog {
  display: flex;
  flex-direction: column;
  width: min(100%, 420px);
  max-height: calc(var(--app-height, 100dvh) - 24px);
  min-width: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 20px;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 20px 80px rgb(0 0 0 / 25%);
}
.avatar-crop-dialog header,
.avatar-crop-dialog footer {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
}
.avatar-crop-dialog header {
  justify-content: space-between;
  border-bottom: 1px solid var(--line);
}
.avatar-crop-dialog h2 {
  margin: 0;
  font-size: 18px;
}
.avatar-crop-dialog .btn {
  min-height: 44px;
}
.avatar-crop-body {
  min-height: 0;
  padding: 14px 16px;
  overflow: auto;
  overscroll-behavior: contain;
}
.avatar-crop-body > p {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 1.65;
}
.avatar-crop-preview {
  position: relative;
  width: min(100%, 260px);
  aspect-ratio: 1;
  margin: 0 auto 16px;
  border-radius: 12px;
  overflow: hidden;
  background: var(--soft);
}
.avatar-crop-preview canvas {
  display: block;
  width: 100%;
  height: 100%;
  touch-action: none;
  cursor: grab;
  user-select: none;
}
.avatar-crop-preview canvas:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: -3px;
}
.avatar-crop-preview canvas:active {
  cursor: grabbing;
}
.avatar-crop-mask {
  position: absolute;
  inset: 0;
  border: 1px solid rgb(255 255 255 / 85%);
  border-radius: 50%;
  box-shadow: 0 0 0 60px rgb(0 0 0 / 40%);
  pointer-events: none;
}
.avatar-crop-dialog footer {
  justify-content: flex-end;
  border-top: 1px solid var(--line);
  padding-bottom: max(12px, env(safe-area-inset-bottom));
}
.avatar-crop-dialog footer .primary {
  flex: 1;
}
</style>
