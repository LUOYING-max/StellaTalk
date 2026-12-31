<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { ImagePlus, RotateCcw, X } from "lucide-vue-next";
import BackgroundMedia from "./BackgroundMedia.vue";
import { BACKGROUND_ACCEPT, isDynamicBackground, prepareBackground } from "../core/media/background";
import {
  drawChatBackground,
  exportChatBackground,
  loadChatBackground,
} from "../core/media/chat-background";

const props = withDefaults(
  defineProps<{ hasBackground?: boolean; saving?: boolean }>(),
  { hasBackground: false, saving: false },
);
const emit = defineEmits<{ close: []; save: [background: string] }>();
const canvas = ref<HTMLCanvasElement>();
const panel = ref<HTMLElement>();
const image = ref<HTMLImageElement>();
const dynamic = ref("");
const loading = ref(false);
const error = ref("");
const zoom = ref(1);
const x = ref(0.5);
const y = ref(0.5);
const prior = document.activeElement as HTMLElement | null;
let sequence = 0;
let drag:
  | { pointerId: number; x: number; y: number; cropX: number; cropY: number }
  | undefined;

function render() {
  if (!canvas.value || !image.value) return;
  try {
    drawChatBackground(canvas.value, image.value, {
      zoom: zoom.value,
      x: x.value,
      y: y.value,
    });
    error.value = "";
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "裁剪失败，请重试。";
  }
}
watch([zoom, x, y], render);
async function select(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const current = ++sequence;
  loading.value = true;
  error.value = "";
  dynamic.value = "";
  image.value = undefined;
  try {
    if (await isDynamicBackground(file)) {
      const source = await prepareBackground(file);
      if (current === sequence) dynamic.value = source;
      return;
    }
    const decoded = await loadChatBackground(file);
    if (current !== sequence) return;
    image.value = decoded;
    zoom.value = 1;
    x.value = y.value = 0.5;
    await nextTick();
    if (current === sequence) render();
  } catch (cause) {
    if (current === sequence) {
      image.value = undefined;
      error.value = cause instanceof Error ? cause.message : "图片载入失败。";
    }
  } finally {
    if (current === sequence) loading.value = false;
  }
}
function beginDrag(event: PointerEvent) {
  if (!image.value || event.button !== 0) return;
  drag = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    cropX: x.value,
    cropY: y.value,
  };
  canvas.value?.setPointerCapture?.(event.pointerId);
}
function moveDrag(event: PointerEvent) {
  if (
    !drag ||
    drag.pointerId !== event.pointerId ||
    !canvas.value ||
    !image.value
  )
    return;
  const bounds = canvas.value.getBoundingClientRect();
  const scale =
    Math.max(900 / image.value.naturalWidth, 1200 / image.value.naturalHeight) *
    zoom.value;
  const overflowX = image.value.naturalWidth * scale - 900;
  const overflowY = image.value.naturalHeight * scale - 1200;
  if (overflowX > 0 && bounds.width)
    x.value = Math.min(
      1,
      Math.max(
        0,
        drag.cropX -
          ((event.clientX - drag.x) * 900) / bounds.width / overflowX,
      ),
    );
  if (overflowY > 0 && bounds.height)
    y.value = Math.min(
      1,
      Math.max(
        0,
        drag.cropY -
          ((event.clientY - drag.y) * 1200) / bounds.height / overflowY,
      ),
    );
}
function endDrag() {
  drag = undefined;
}
function save() {
  if (dynamic.value && !loading.value && !props.saving && !error.value) { emit("save", dynamic.value); return; }
  if (
    !canvas.value ||
    !image.value ||
    loading.value ||
    props.saving ||
    error.value
  )
    return;
  try {
    emit("save", exportChatBackground(canvas.value));
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "背景保存失败。";
  }
}
function reset() {
  if (!props.hasBackground || props.saving) return;
  sequence++;
  drag = undefined;
  image.value = undefined;
  dynamic.value = "";
  loading.value = false;
  error.value = "";
  emit("save", "");
}
function onKey(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.stopPropagation();
    event.preventDefault();
    emit("close");
  }
  if (event.key !== "Tab" || !panel.value) return;
  const controls = [
    ...panel.value.querySelectorAll<HTMLElement>(
      "button:not([disabled]),input:not([disabled])",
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
onMounted(() => panel.value?.querySelector<HTMLElement>("button")?.focus());
onBeforeUnmount(() => {
  sequence++;
  prior?.focus();
});
</script>

<template>
  <Teleport to="body">
    <div class="background-crop-backdrop" @click.self="emit('close')">
      <section
        ref="panel"
        class="background-crop-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="background-crop-title"
        @keydown="onKey"
      >
        <header>
          <h2 id="background-crop-title">聊天背景</h2>
          <button
            class="btn icon"
            aria-label="取消背景裁剪"
            @click="emit('close')"
          >
            <X :size="20" />
          </button>
        </header>
        <label class="background-file"
          ><ImagePlus :size="18" /><span>{{
            loading ? "正在处理…" : "选择背景图片"
          }}</span
          ><input
            type="file"
            :accept="BACKGROUND_ACCEPT"
            aria-label="聊天背景图片"
            :disabled="loading || saving"
            @change="select"
        /></label>
        <div class="crop-preview">
          <BackgroundMedia v-if="dynamic" :src="dynamic" class="dynamic-background-preview" alt="动态背景预览" />
          <canvas
            v-else-if="image"
            ref="canvas"
            aria-label="背景裁剪预览"
            @pointerdown="beginDrag"
            @pointermove="moveDrag"
            @pointerup="endDrag"
            @pointercancel="endDrag"
          />
          <p v-else>选择背景</p>
        </div>
        <div v-if="image" class="crop-controls">
          <label
            >缩放<input
              v-model.number="zoom"
              type="range"
              min="1"
              max="3"
              step="0.01"
              aria-label="背景缩放"
          /></label>
          <label
            >水平位置<input
              v-model.number="x"
              type="range"
              min="0"
              max="1"
              step="0.01"
              aria-label="背景水平位置"
          /></label>
          <label
            >垂直位置<input
              v-model.number="y"
              type="range"
              min="0"
              max="1"
              step="0.01"
              aria-label="背景垂直位置"
          /></label>
        </div>
        <p v-if="error" class="crop-error" role="alert">{{ error }}</p>
        <footer>
          <button
            class="btn reset-background"
            :disabled="!hasBackground || saving"
            @click="reset"
          >
            <RotateCcw :size="15" />恢复默认背景
          </button>
          <button class="btn" @click="emit('close')">取消</button
          ><button
            class="btn primary"
            :disabled="(!image && !dynamic) || loading || saving || !!error"
            @click="save"
          >
            使用此背景
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.background-crop-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: grid;
  place-items: center;
  padding: 18px;
  background: #0009;
}
.background-crop-dialog {
  width: min(100%, 430px);
  max-height: calc(100dvh - 36px);
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--panel);
  color: var(--ink);
  padding: 18px;
}
header,
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
h2 {
  margin: 0;
  font-size: 17px;
}
footer {
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;
}
.reset-background {
  margin-right: auto;
  font-size: 12px;
}
.background-file {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  position: relative;
  min-height: 40px;
  margin: 12px 0;
  border: 1px solid var(--line);
  border-radius: 6px;
  font-size: 13px;
  cursor: pointer;
}
.background-file input {
  position: absolute;
  inset: 0;
  width: 100%;
  opacity: 0;
  cursor: pointer;
}
.background-file:focus-within {
  outline: 2px solid var(--accent);
}
.crop-preview {
  display: grid;
  place-items: center;
  min-height: 130px;
  background: var(--soft);
  border-radius: 6px;
  overflow: hidden;
}
.crop-preview canvas {
  display: block;
  width: min(100%, 240px, 28.5dvh);
  height: auto;
  aspect-ratio: 3 / 4;
  touch-action: none;
  cursor: grab;
}
.dynamic-background-preview { display: block; width: min(100%, 240px, 28.5dvh); aspect-ratio: 3 / 4; object-fit: cover; }
.crop-preview p {
  font-size: 12px;
  color: var(--muted);
}
.crop-controls {
  display: grid;
  gap: 8px;
  margin-top: 14px;
}
.crop-controls label {
  display: flex;
  align-items: center;
  gap: 14px;
  font-size: 12px;
}
.crop-controls input {
  flex: 1;
  min-width: 0;
  accent-color: var(--accent);
}
.crop-error {
  font-size: 12px;
  color: var(--danger);
}
@media (max-width: 360px) {
  .reset-background {
    width: 100%;
    margin-right: 0;
  }
}
</style>
