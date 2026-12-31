<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type CSSProperties,
} from "vue";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { App } from "@capacitor/app";
import {
  DEFAULT_CONVERSATION_PET_ID,
  getConversationPet,
  type ConversationPetId,
} from "../core/pet/catalog";
import type { PetActivity, PetSignal } from "../core/pet/interactions";
import {
  isCustomConversationPet,
  type CustomConversationPet,
} from "../core/pet/custom";
import {
  clampPetPoint,
  petArea,
  restingPetPoint,
  walkingPetPoint,
  type PetPoint,
} from "../core/pet/geometry";

const props = withDefaults(
  defineProps<{
    suspended?: boolean;
    paused?: boolean;
    petId?: ConversationPetId;
    customPet?: CustomConversationPet;
    activity?: PetActivity;
    signal?: PetSignal;
  }>(),
  {
    suspended: false,
    paused: false,
    petId: DEFAULT_CONVERSATION_PET_ID,
    customPet: undefined,
    activity: "idle",
    signal: undefined,
  },
);
const emit = defineEmits<{ unavailable: []; visibility: [boolean] }>();
const customPet = computed(() =>
  isCustomConversationPet(props.customPet) ? props.customPet : undefined,
);
const pet = computed(() =>
  customPet.value
    ? {
        id: `custom-${customPet.value.catalogId || "local"}`,
        name: customPet.value.name,
        spriteUrl: customPet.value.image,
        layout: customPet.value.layout || "single",
      }
    : getConversationPet(props.petId),
);
const singleImage = computed(() => pet.value.layout !== "atlas");
type PetState = "idle" | "walk" | "sit" | "drag" | "react";
const stage = ref<HTMLElement>();
const handle = ref<HTMLButtonElement>();
const atlasImage = ref<HTMLImageElement>();
const area = ref(petArea(0, 0));
const position = ref<PetPoint>({ x: 0, y: 0 });
const state = ref<PetState>("sit");
const loaded = ref(false);
const failed = ref(false);
const pageVisible = ref(!document.hidden);
const nativeActive = ref(true);
const reducedMotion = ref(false);
const dragging = ref(false);
const facingRight = ref(false);
const travelMs = ref(0);
const visible = computed(
  () =>
    area.value.visible &&
    !props.suspended &&
    pageVisible.value &&
    nativeActive.value &&
    !failed.value,
);
const animate = computed(
  () =>
    loaded.value &&
    visible.value &&
    !props.paused &&
    !reducedMotion.value &&
    !dragging.value,
);
const handleStyle = computed<CSSProperties>(() => ({
  "--pet-size": `${area.value.size}px`,
  transform: `translate3d(${position.value.x}px, ${position.value.y}px, 0)`,
  transitionDuration: `${travelMs.value}ms`,
}));
const frame = computed(() => {
  if (state.value === "walk") return { column: 0, row: 0 };
  return {
    column: { idle: 0, sit: 1, drag: 2, react: 3 }[state.value],
    row: 1,
  };
});
const atlasStyle = computed<CSSProperties>(() => ({
  left: `${-frame.value.column * 100}%`,
  top: `${-frame.value.row * 100}%`,
}));
let disposed = false;
let placed = false;
let userPositioned = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let observer: ResizeObserver | undefined;
let media: MediaQueryList | undefined;
let nativeListener: PluginListenerHandle | undefined;
let nativeRevision = 0;
let drag:
  | {
      pointerId: number;
      clientX: number;
      clientY: number;
      origin: PetPoint;
      moved: boolean;
    }
  | undefined;
let pendingPoint: PetPoint | undefined;
let dragFrame: number | undefined;
let suppressClick = false;

function clearTimer() {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
}
function freezeWalk() {
  if (state.value === "walk" && handle.value && stage.value) {
    const pet = handle.value.getBoundingClientRect();
    const bounds = stage.value.getBoundingClientRect();
    if (pet.width && bounds.width)
      position.value = clampPetPoint(
        { x: pet.left - bounds.left, y: pet.top - bounds.top },
        area.value,
      );
  }
  travelMs.value = 0;
}
function clearDrag() {
  if (dragFrame !== undefined) cancelAnimationFrame(dragFrame);
  dragFrame = undefined;
  pendingPoint = undefined;
  const pointerId = drag?.pointerId;
  drag = undefined;
  dragging.value = false;
  if (pointerId !== undefined && handle.value?.hasPointerCapture?.(pointerId))
    handle.value.releasePointerCapture(pointerId);
}
function stop() {
  clearTimer();
  freezeWalk();
  clearDrag();
  state.value = "sit";
}
function scheduleWalk() {
  clearTimer();
  if (!animate.value || disposed) return;
  timer = setTimeout(walk, 4000 + Math.random() * 4000);
}
function walk() {
  timer = undefined;
  if (!animate.value || disposed) return;
  const target = walkingPetPoint(position.value, area.value, Math.random());
  const distance = Math.abs(target.x - position.value.x);
  if (distance < 12) return scheduleWalk();
  facingRight.value = target.x > position.value.x;
  travelMs.value = Math.round((distance / 26) * 1000);
  state.value = "walk";
  position.value = target;
  timer = setTimeout(() => {
    timer = undefined;
    travelMs.value = 0;
    state.value = "sit";
    scheduleWalk();
  }, travelMs.value);
}
function measure() {
  if (!stage.value || disposed) return;
  const next = petArea(
    stage.value.clientWidth,
    stage.value.clientHeight,
    pet.value.id.startsWith("character-") || customPet.value?.layout === "atlas"
      ? "character"
      : "compact",
  );
  if (
    next.width === area.value.width &&
    next.height === area.value.height &&
    next.size === area.value.size
  )
    return;
  stop();
  area.value = next;
  // A keyboard can briefly collapse the area; keep the last useful position.
  if (!next.visible) return;
  position.value =
    placed && userPositioned
      ? clampPetPoint(position.value, next)
      : restingPetPoint(next);
  if (next.visible) placed = true;
  scheduleWalk();
}
function isCurrentImage(event: Event) {
  return (
    event.target === atlasImage.value &&
    (event.target as HTMLImageElement).getAttribute("src") ===
      pet.value.spriteUrl
  );
}
function imageReady(event: Event) {
  if (!isCurrentImage(event)) return;
  loaded.value = true;
}
function imageFailed(event: Event) {
  if (!isCurrentImage(event)) return;
  failed.value = true;
  stop();
  emit("unavailable");
}
function syncPageVisibility() {
  pageVisible.value = !document.hidden;
}
function pageHide() {
  pageVisible.value = false;
}
function syncMotion() {
  reducedMotion.value = !!media?.matches;
}
function flushDrag() {
  if (dragFrame !== undefined) cancelAnimationFrame(dragFrame);
  dragFrame = undefined;
  if (pendingPoint) position.value = pendingPoint;
  pendingPoint = undefined;
}
function pointerDown(event: PointerEvent) {
  if (
    !visible.value ||
    !loaded.value ||
    event.button !== 0 ||
    !event.isPrimary ||
    drag
  )
    return;
  event.preventDefault();
  event.stopPropagation();
  clearTimer();
  freezeWalk();
  suppressClick = false;
  drag = {
    pointerId: event.pointerId,
    clientX: event.clientX,
    clientY: event.clientY,
    origin: { ...position.value },
    moved: false,
  };
  dragging.value = true;
  state.value = "drag";
  handle.value?.setPointerCapture?.(event.pointerId);
}
function pointerMove(event: PointerEvent) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  const dx = event.clientX - drag.clientX;
  const dy = event.clientY - drag.clientY;
  if (!drag.moved && Math.hypot(dx, dy) < 6) return;
  drag.moved = true;
  userPositioned = true;
  pendingPoint = clampPetPoint(
    { x: drag.origin.x + dx, y: drag.origin.y + dy },
    area.value,
  );
  if (dragFrame === undefined)
    dragFrame = requestAnimationFrame(() => {
      dragFrame = undefined;
      if (pendingPoint) position.value = pendingPoint;
      pendingPoint = undefined;
    });
}
function pointerUp(event: PointerEvent) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  suppressClick = drag.moved;
  flushDrag();
  clearDrag();
  state.value = "sit";
  scheduleWalk();
}
function pointerCancel(event: PointerEvent) {
  if (!drag || drag.pointerId !== event.pointerId) return;
  suppressClick = true;
  flushDrag();
  clearDrag();
  state.value = "sit";
  scheduleWalk();
}
function interact(event: MouseEvent) {
  if (suppressClick && event.detail !== 0) {
    suppressClick = false;
    return;
  }
  suppressClick = false;
  if (!visible.value || !loaded.value) return;
  clearTimer();
  freezeWalk();
  state.value = "react";
  timer = setTimeout(() => {
    timer = undefined;
    state.value = "sit";
    scheduleWalk();
  }, 1100);
}
function keyMove(event: KeyboardEvent) {
  const steps: Record<string, PetPoint> = {
    ArrowLeft: { x: -24, y: 0 },
    ArrowRight: { x: 24, y: 0 },
    ArrowUp: { x: 0, y: -24 },
    ArrowDown: { x: 0, y: 24 },
  };
  const step = steps[event.key];
  if (!step && event.key !== "Home") return;
  event.preventDefault();
  event.stopPropagation();
  stop();
  userPositioned = !!step;
  position.value = step
    ? clampPetPoint(
        { x: position.value.x + step.x, y: position.value.y + step.y },
        area.value,
      )
    : restingPetPoint(area.value);
  scheduleWalk();
}

watch(
  () => pet.value.spriteUrl,
  () => {
    stop();
    loaded.value = false;
    failed.value = false;
    measure();
  },
  { flush: "sync" },
);
watch([loaded, visible, () => props.paused, reducedMotion], () => {
  stop();
  scheduleWalk();
});
watch(
  () => visible.value && loaded.value,
  (shown) => emit("visibility", shown),
  { flush: "post" },
);

onMounted(() => {
  media = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  syncMotion();
  media?.addEventListener?.("change", syncMotion);
  document.addEventListener("visibilitychange", syncPageVisibility);
  window.addEventListener("pagehide", pageHide);
  window.addEventListener("pageshow", syncPageVisibility);
  window.addEventListener("resize", measure);
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(measure);
    if (stage.value) observer.observe(stage.value);
  }
  measure();
  if (Capacitor.isNativePlatform()) {
    void App.addListener("appStateChange", ({ isActive }) => {
      nativeRevision++;
      if (!disposed) nativeActive.value = isActive;
    })
      .then((listener) => {
        if (disposed) void listener.remove().catch(() => {});
        else nativeListener = listener;
      })
      .catch(() => {});
    const initialRevision = nativeRevision;
    void App.getState()
      .then(({ isActive }) => {
        if (!disposed && nativeRevision === initialRevision)
          nativeActive.value = isActive;
      })
      .catch(() => {});
  }
});
onBeforeUnmount(() => {
  disposed = true;
  stop();
  observer?.disconnect();
  media?.removeEventListener?.("change", syncMotion);
  document.removeEventListener("visibilitychange", syncPageVisibility);
  window.removeEventListener("pagehide", pageHide);
  window.removeEventListener("pageshow", syncPageVisibility);
  window.removeEventListener("resize", measure);
  void nativeListener?.remove().catch(() => {});
});
</script>

<template>
  <div
    ref="stage"
    class="conversation-pet"
    :data-pet-id="pet.id"
    :data-activity="activity"
    :data-paused="String(!animate)"
    :data-state="state"
    :data-visible="String(visible && loaded)"
    :aria-hidden="!visible || !loaded"
  >
    <button
      v-show="visible && loaded"
      ref="handle"
      type="button"
      class="conversation-pet-handle"
      :class="{ 'is-dragging': dragging }"
      :style="handleStyle"
      :data-state="state"
      aria-label="会话宠物，轻点互动，拖动换位置"
      title="轻点互动，拖动换位置"
      draggable="false"
      @pointerdown="pointerDown"
      @pointermove="pointerMove"
      @pointerup="pointerUp"
      @pointercancel="pointerCancel"
      @lostpointercapture="pointerCancel"
      @click.stop="interact"
      @keydown="keyMove"
      @dragstart.prevent
      @contextmenu.prevent
    >
      <span class="pet-shadow" aria-hidden="true" />
      <span
        class="pet-sprite"
        :class="{
          'is-walking': state === 'walk' && animate && !singleImage,
          'is-single': singleImage,
          'faces-left': !facingRight,
        }"
        aria-hidden="true"
      >
        <img
          :key="pet.spriteUrl"
          ref="atlasImage"
          class="pet-atlas"
          data-atlas="base"
          :src="pet.spriteUrl"
          :style="singleImage ? undefined : atlasStyle"
          alt=""
          draggable="false"
          decoding="async"
          @load="imageReady"
          @error="imageFailed"
        />
      </span>
      <span v-if="state === 'react'" class="pet-reaction" aria-hidden="true"
        >♥</span
      >
    </button>
  </div>
</template>

<style scoped>
.conversation-pet {
  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
  pointer-events: none;
  contain: layout style;
}
.conversation-pet-handle {
  position: absolute;
  top: 0;
  left: 0;
  display: block;
  width: var(--pet-size);
  height: var(--pet-size);
  min-width: 0;
  min-height: 0;
  padding: 0;
  border: 0;
  border-radius: 14px;
  background: transparent;
  box-shadow: none;
  color: var(--accent);
  pointer-events: auto;
  cursor: grab;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-user-drag: none;
  -webkit-touch-callout: none;
  transition-property: transform;
  transition-timing-function: linear;
}
.conversation-pet-handle:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.conversation-pet-handle.is-dragging {
  cursor: grabbing;
}
.pet-shadow {
  position: absolute;
  right: 14%;
  bottom: 2%;
  left: 14%;
  height: 6%;
  border-radius: 50%;
  background: color-mix(in srgb, var(--ink) 12%, transparent);
}
.pet-sprite {
  position: absolute;
  inset: 0;
  display: block;
  overflow: hidden;
}
.pet-sprite.faces-left {
  transform: scaleX(-1);
}
.pet-atlas {
  position: absolute;
  display: block;
  width: 400%;
  height: 200%;
  max-width: none;
  pointer-events: none;
  -webkit-user-drag: none;
}
.pet-sprite.is-walking .pet-atlas {
  animation: pet-walk-frames 0.5s steps(4, end) infinite;
}
.pet-sprite.is-single .pet-atlas {
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.pet-reaction {
  position: absolute;
  top: -5px;
  right: 10%;
  font-size: 16px;
  line-height: 1;
  color: var(--accent);
  animation: pet-affection 1.1s ease-out both;
  pointer-events: none;
}
@keyframes pet-walk-frames {
  from {
    left: 0;
  }
  to {
    left: -400%;
  }
}
@keyframes pet-affection {
  0% {
    opacity: 0;
    transform: translateY(5px) scale(0.85);
  }
  25%,
  70% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translateY(-10px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .conversation-pet-handle {
    transition: none;
  }
  .pet-sprite.is-walking .pet-atlas,
  .pet-reaction {
    animation: none;
  }
}
</style>
