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
let alive = true;
let inView = true;
let nativeActive = true;
let observer: IntersectionObserver | undefined;
let listener: PluginListenerHandle | undefined;
function observe() {
  observer?.disconnect();
  if (video.value && typeof IntersectionObserver !== "undefined") {
    inView = false;
    observer = new IntersectionObserver((entries) => {
      inView = entries[0]?.isIntersecting ?? false;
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
  )
    element.pause();
  else void element.play()?.catch(() => {});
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
    emit("error");
    return;
  }
  metadataReady.value = true;
  sync();
}
watch(
  () => props.src,
  () => {
    metadataReady.value = false;
    invalidVideo.value = false;
  },
  { flush: "sync" },
);
watch(
  () => [props.src, props.paused],
  async () => {
    await nextTick();
    sync();
  },
);
onMounted(() => {
  document.addEventListener("visibilitychange", sync);
  observe();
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
  video.value?.pause();
  observer?.disconnect();
  document.removeEventListener("visibilitychange", sync);
  void listener?.remove();
});
</script>

<template>
  <video
    v-if="isVideo"
    ref="video"
    v-bind="$attrs"
    :src="invalidVideo ? undefined : src"
    :aria-label="alt || undefined"
    :aria-hidden="!alt || undefined"
    muted
    loop
    playsinline
    preload="metadata"
    disablepictureinpicture
    disableremoteplayback
    @loadedmetadata="checkMetadata"
    @durationchange="checkMetadata"
    @loadeddata="sync"
    @error="emit('error')"
  />
  <img
    v-else
    v-bind="$attrs"
    :src="mime ? src : undefined"
    :alt="alt"
    decoding="async"
    @error="emit('error')"
  />
</template>
