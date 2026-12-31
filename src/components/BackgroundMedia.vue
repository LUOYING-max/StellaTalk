<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { App } from "@capacitor/app";
import { Capacitor, type PluginListenerHandle } from "@capacitor/core";
import { backgroundMime } from "../core/media/background";
import { MAX_BACKGROUND_SECONDS } from "../core/media/background-duration";
import {
  cachedBackgroundVideoPoster,
  loadBackgroundVideoPoster,
} from "../core/media/background-video-poster";
defineOptions({ inheritAttrs: false });
const props = withDefaults(
  defineProps<{ src: string; alt?: string; paused?: boolean }>(),
  { alt: "", paused: false },
);
const emit = defineEmits<{ error: [] }>();
const video = ref<HTMLVideoElement>();
const mime = computed(() => backgroundMime(props.src));
const isVideo = computed(() => mime.value?.startsWith("video/") === true);
const metadataReady = ref(false);
const invalidVideo = ref(false);
const poster = ref(cachedBackgroundVideoPoster(props.src));
const presenting = ref(false);
let alive = true;
let inView = true;
let nativeActive = true;
let sourceRevision = 0;
let posterRevision = -1;
let presentationFrame = 0;
let presentationVideo: HTMLVideoElement | undefined;
let animationFrame = 0;
let observer: IntersectionObserver | undefined;
let listener: PluginListenerHandle | undefined;
function observe() {
  observer?.disconnect();
  if (video.value && typeof IntersectionObserver !== "undefined") {
    inView = false;
    observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? false;
      if (inView) requestPoster();
      sync();
    });
    observer.observe(video.value);
  }
}
watch(video, () => {
  observe();
  sync();
});
function sync() {
  const element = video.value;
  if (!element) return;
  element.muted = true;
  if (
    !alive ||
    !metadataReady.value ||
    invalidVideo.value ||
    props.paused ||
    document.hidden ||
    !nativeActive ||
    !inView
  ) {
    stopPresenting();
    element.pause();
  } else {
    const revision = sourceRevision;
    try {
      void element.play()?.catch(() => {
        if (alive && revision === sourceRevision) stopPresenting();
      });
    } catch {
      stopPresenting();
    }
  }
}
function stopPresenting() {
  presenting.value = false;
  if (presentationFrame)
    presentationVideo?.cancelVideoFrameCallback?.(presentationFrame);
  presentationFrame = 0;
  presentationVideo = undefined;
  cancelAnimationFrame(animationFrame);
  animationFrame = 0;
}
function showPlayingFrame() {
  stopPresenting();
  const element = video.value;
  if (!element) return;
  const revision = sourceRevision;
  const reveal = () => {
    presentationFrame = animationFrame = 0;
    if (
      alive &&
      revision === sourceRevision &&
      metadataReady.value &&
      !invalidVideo.value &&
      !element.paused &&
      !props.paused &&
      !document.hidden &&
      nativeActive &&
      inView
    )
      presenting.value = true;
  };
  if (typeof element.requestVideoFrameCallback === "function") {
    presentationVideo = element;
    presentationFrame = element.requestVideoFrameCallback(reveal);
  } else animationFrame = requestAnimationFrame(reveal);
}
function requestPoster() {
  if (
    !alive ||
    !isVideo.value ||
    invalidVideo.value ||
    !inView ||
    posterRevision === sourceRevision
  )
    return;
  const revision = sourceRevision;
  posterRevision = revision;
  void loadBackgroundVideoPoster(props.src).then((result) => {
    if (alive && revision === sourceRevision && !invalidVideo.value)
      poster.value = result;
  });
}
function checkMetadata(event: Event) {
  const element = video.value;
  if (
    !element ||
    invalidVideo.value ||
    (event.type === "durationchange" && element.readyState < 1)
  )
    return;
  if (
    !Number.isFinite(element.duration) ||
    element.duration <= 0 ||
    element.duration > MAX_BACKGROUND_SECONDS
  ) {
    element.pause();
    invalidVideo.value = true;
    metadataReady.value = false;
    poster.value = undefined;
    stopPresenting();
    emit("error");
    return;
  }
  metadataReady.value = true;
  sync();
}
watch(
  () => props.src,
  () => {
    sourceRevision++;
    posterRevision = -1;
    stopPresenting();
    poster.value = cachedBackgroundVideoPoster(props.src);
    metadataReady.value = false;
    invalidVideo.value = false;
  },
  { flush: "sync" },
);
watch(
  () => [props.src, props.paused],
  async () => {
    await nextTick();
    requestPoster();
    sync();
  },
);
onMounted(() => {
  document.addEventListener("visibilitychange", sync);
  observe();
  requestPoster();
  if (Capacitor.isNativePlatform())
    void App.addListener("appStateChange", (state) => {
      nativeActive = state.isActive;
      sync();
    })
      .then((handle) => {
        if (alive) listener = handle;
        else void handle.remove();
      })
      .catch(() => {});
  sync();
});
onBeforeUnmount(() => {
  alive = false;
  stopPresenting();
  video.value?.pause();
  observer?.disconnect();
  document.removeEventListener("visibilitychange", sync);
  void listener?.remove();
});
</script>

<template>
  <span v-if="isVideo" v-bind="$attrs" class="background-video">
    <video
      ref="video"
      class="background-video-player"
      :class="{ 'is-presenting': presenting }"
      :src="invalidVideo ? undefined : src"
      :poster="poster"
      :aria-label="alt || undefined"
      :aria-hidden="!alt || undefined"
      :controls="false"
      tabindex="-1"
      muted
      loop
      playsinline
      preload="metadata"
      disablepictureinpicture
      disableremoteplayback
      @loadedmetadata="checkMetadata"
      @durationchange="checkMetadata"
      @loadeddata="sync"
      @playing="showPlayingFrame"
      @pause="stopPresenting"
      @waiting="stopPresenting"
      @emptied="stopPresenting"
      @error="
        stopPresenting();
        emit('error');
      "
    />
    <img
      v-if="poster && !presenting && !invalidVideo"
      class="background-video-poster"
      :src="poster"
      alt=""
      aria-hidden="true"
      draggable="false"
    />
  </span>
  <img
    v-else
    v-bind="$attrs"
    :src="mime ? src : undefined"
    :alt="alt"
    decoding="async"
    @error="emit('error')"
  />
</template>

<style scoped>
.background-video {
  /* Callers may set display:block on the media; the two internal layers still overlap. */
  display: grid !important;
}
:where(.background-video) {
  position: relative;
  display: grid;
  width: 100%;
  height: 100%;
  overflow: hidden;
  object-fit: cover;
}
.background-video-player,
.background-video-poster {
  grid-area: 1 / 1;
  display: block;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  object-fit: inherit;
  object-position: inherit;
  border-radius: inherit;
  pointer-events: none;
}
.background-video-player {
  opacity: 0;
}
.background-video-player.is-presenting {
  opacity: 1;
}
.background-video-player::-webkit-media-controls,
.background-video-player::-webkit-media-controls-enclosure,
.background-video-player::-webkit-media-controls-panel,
.background-video-player::-webkit-media-controls-start-playback-button,
.background-video-player::-webkit-media-controls-overlay-play-button {
  display: none !important;
  -webkit-appearance: none;
}
</style>
