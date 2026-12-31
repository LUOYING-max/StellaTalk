<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from "vue";
import { Maximize2, PlayCircle, RotateCw, X } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import { tutorialVideoUrl, type ApiTutorial } from "../core/app/tutorial";

defineProps<{ tutorial?: ApiTutorial | null }>();
const opened = ref(false);
const failed = ref(false);
const attempt = ref(0);
const frame = ref<HTMLElement | null>(null);
const fullscreen = ref(false);
const landscape = ref(false);
let nativeFullscreen = false;
let orientationRequested = false;

type FullscreenFrame = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type LockableOrientation = ScreenOrientation & {
  lock?: (orientation: "landscape" | "portrait") => Promise<void>;
  unlock?: () => void;
};

function orientationApi() {
  if (typeof screen === "undefined") return undefined;
  return screen.orientation as LockableOrientation | undefined;
}

function fullscreenElement() {
  return (
    document.fullscreenElement ||
    (document as FullscreenDocument).webkitFullscreenElement
  );
}

async function toggleOrientation() {
  if (!fullscreen.value) return;
  landscape.value = !landscape.value;
  const orientation = orientationApi();
  if (!orientation?.lock || fullscreenElement() !== frame.value) return;
  orientationRequested = true;
  try {
    await orientation.lock(landscape.value ? "landscape" : "portrait");
    // Exiting while a lock is pending must not leave the app rotated.
    if (!fullscreen.value) {
      orientationRequested = true;
      unlockOrientation();
    }
  } catch {
    /* The fullscreen player also rotates when device locking is unavailable. */
  }
}

function unlockOrientation() {
  if (!orientationRequested) return;
  orientationRequested = false;
  try {
    orientationApi()?.unlock?.();
  } catch {
    /* orientation lock is optional */
  }
}

async function enterFullscreen() {
  const target = frame.value as FullscreenFrame | null;
  if (!target || fullscreen.value) return;
  fullscreen.value = true;
  landscape.value = false;
  nativeFullscreen = false;
  void nextTick(() => {
    target.querySelector<HTMLButtonElement>(".api-tutorial-direction")?.focus();
  });
  try {
    // Fullscreen the frame so the direction control stays with the video.
    if (target.requestFullscreen) await target.requestFullscreen();
    else await target.webkitRequestFullscreen?.();
    if (!fullscreen.value && fullscreenElement() === target)
      exitNativeFullscreen();
  } catch {
    /* Keep the same fullscreen frame in WebViews without fullscreen support. */
  }
}

function exitNativeFullscreen() {
  try {
    const result = document.exitFullscreen
      ? document.exitFullscreen()
      : (document as FullscreenDocument).webkitExitFullscreen?.();
    void result?.catch(() => undefined);
  } catch {
    /* The browser may already have left fullscreen. */
  }
}

function exitFullscreen() {
  const ownsFullscreen = !!frame.value && fullscreenElement() === frame.value;
  fullscreen.value = false;
  landscape.value = false;
  nativeFullscreen = false;
  unlockOrientation();
  if (ownsFullscreen) exitNativeFullscreen();
  void nextTick(() => {
    frame.value
      ?.querySelector<HTMLButtonElement>(".api-tutorial-expand")
      ?.focus();
  });
}

function onFullscreenChange() {
  if (frame.value && fullscreenElement() === frame.value)
    nativeFullscreen = true;
  else if (nativeFullscreen) exitFullscreen();
}

function onKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || !fullscreen.value) return;
  event.preventDefault();
  event.stopPropagation();
  exitFullscreen();
}

function open() {
  failed.value = false;
  opened.value = true;
}

function close() {
  exitFullscreen();
  opened.value = false;
}

function onVideoError() {
  exitFullscreen();
  failed.value = true;
}

function retry() {
  failed.value = false;
  attempt.value++;
}

onMounted(() => {
  document.addEventListener("fullscreenchange", onFullscreenChange);
  document.addEventListener("webkitfullscreenchange", onFullscreenChange);
  window.addEventListener("keydown", onKeydown, true);
});
onBeforeUnmount(() => {
  document.removeEventListener("fullscreenchange", onFullscreenChange);
  document.removeEventListener("webkitfullscreenchange", onFullscreenChange);
  window.removeEventListener("keydown", onKeydown, true);
  exitFullscreen();
});
</script>
<template>
  <template v-if="tutorial">
    <button class="btn api-tutorial-button" type="button" @click="open">
      <PlayCircle :size="15" />观看教程
    </button>
    <AppDialog v-if="opened" :title="tutorial.title" centered @close="close">
      <div class="api-tutorial-player">
        <p v-if="tutorial.description">{{ tutorial.description }}</p>
        <div
          v-if="!failed"
          ref="frame"
          class="api-tutorial-frame"
          :class="{ 'is-fullscreen': fullscreen, 'is-landscape': landscape }"
          :role="fullscreen ? 'dialog' : undefined"
          :aria-modal="fullscreen ? true : undefined"
          :aria-label="fullscreen ? '全屏教学视频' : undefined"
        >
          <div class="api-tutorial-screen">
            <video
              :key="attempt"
              :src="tutorialVideoUrl(tutorial.videoUrl)"
              controls
              controlslist="nofullscreen"
              playsinline
              preload="metadata"
              aria-label="API 配置教学视频"
              @error="onVideoError"
            />
            <div v-if="fullscreen" class="api-tutorial-fullscreen-controls">
              <button
                class="api-tutorial-control api-tutorial-direction"
                type="button"
                :aria-label="landscape ? '切换到竖屏' : '切换到横屏'"
                :aria-pressed="landscape"
                @click="toggleOrientation"
              >
                <RotateCw :size="18" />{{ landscape ? "竖屏" : "横屏" }}
              </button>
              <button
                class="api-tutorial-control"
                type="button"
                aria-label="退出全屏"
                @click="exitFullscreen"
              >
                <X :size="22" />
              </button>
            </div>
            <button
              v-else
              class="api-tutorial-control api-tutorial-expand"
              type="button"
              aria-label="全屏观看"
              @click="enterFullscreen"
            >
              <Maximize2 :size="20" />
            </button>
          </div>
        </div>
        <div v-else class="api-tutorial-error" role="alert">
          <p>视频暂时无法播放，请检查网络后重试。</p>
          <button class="btn" type="button" @click="retry">重新加载视频</button>
        </div>
      </div>
    </AppDialog>
  </template>
</template>
<style scoped>
.api-tutorial-button {
  white-space: nowrap;
  align-self: flex-start;
  margin: 0 12px 10px;
  min-height: 34px;
  padding: 6px 10px;
  font-size: 11px;
}
.api-tutorial-player {
  display: grid;
  gap: 16px;
}
.api-tutorial-player > p {
  color: var(--muted);
  font-size: 13px;
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  margin: 0;
}
.api-tutorial-frame,
.api-tutorial-screen {
  position: relative;
  min-width: 0;
}
.api-tutorial-player video {
  display: block;
  width: 100%;
  max-height: 65dvh;
  background: #101114;
  border-radius: 14px;
}
.api-tutorial-frame video::-webkit-media-controls-fullscreen-button {
  display: none;
}
.api-tutorial-frame.is-fullscreen {
  position: fixed;
  inset: 0;
  z-index: 30;
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  gap: 0;
  padding: 0;
  background: #000;
  overflow: hidden;
}
.api-tutorial-frame::backdrop {
  background: #000;
}
.api-tutorial-frame.is-fullscreen .api-tutorial-screen {
  position: absolute;
  inset: 0;
  width: 100dvw;
  height: 100dvh;
}
.api-tutorial-frame.is-fullscreen video {
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  border-radius: 0;
  object-fit: contain;
}
@media (orientation: portrait) {
  .api-tutorial-frame.is-landscape .api-tutorial-screen {
    inset: auto;
    top: 50%;
    left: 50%;
    width: 100dvh;
    height: 100dvw;
    transform: translate(-50%, -50%) rotate(90deg);
  }
}
.api-tutorial-fullscreen-controls {
  position: absolute;
  top: max(12px, env(safe-area-inset-top));
  right: max(12px, env(safe-area-inset-right));
  display: flex;
  gap: 8px;
}
.api-tutorial-control {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 44px;
  min-height: 44px;
  padding: 8px;
  border: 0;
  border-radius: 22px;
  color: #fff;
  background: #0009;
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}
.api-tutorial-control:hover {
  background: #000c;
}
.api-tutorial-control:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 2px;
}
.api-tutorial-direction {
  padding-inline: 14px;
}
.api-tutorial-expand {
  position: absolute;
  top: 8px;
  right: 8px;
}
.api-tutorial-error {
  padding: 16px;
  border-radius: 14px;
  background: var(--panel);
  font-size: 13px;
}
</style>
