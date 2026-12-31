<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { authState } from "../core/auth/session";
import {
  loadBuiltinPersonaMediaImage,
  type AvailablePersonaMedia,
} from "../core/media/builtin-packs";

const props = defineProps<{ item: AvailablePersonaMedia }>();
const element = ref<HTMLImageElement>();
const source = ref("");
const state = ref("idle");
let observer: IntersectionObserver | undefined;
let request: AbortController | undefined;
let generation = 0;
let alive = false;

function prepare() {
  observer?.disconnect();
  request?.abort();
  source.value = "";
  state.value = "idle";
  const ticket = ++generation;
  const load = async () => {
    if (!alive || ticket !== generation || state.value !== "idle") return;
    const current = new AbortController();
    request = current;
    state.value = "loading";
    const timeout = setTimeout(() => current.abort(), 15_000);
    try {
      const item = await loadBuiltinPersonaMediaImage(
        props.item,
        current.signal,
      );
      if (alive && ticket === generation && !current.signal.aborted) {
        source.value = item.url;
        state.value = "ready";
      }
    } catch {
      if (alive && ticket === generation) state.value = "error";
    } finally {
      clearTimeout(timeout);
    }
  };
  if (typeof IntersectionObserver === "undefined" || !element.value)
    void load();
  else {
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer?.disconnect();
          void load();
        }
      },
      { rootMargin: "120px" },
    );
    observer.observe(element.value);
  }
}
onMounted(() => {
  alive = true;
  prepare();
});
watch(
  () => [
    props.item.url,
    props.item.id,
    props.item.kind,
    authState.user?.id,
    authState.accessToken,
  ],
  () => {
    if (alive) prepare();
  },
);
onBeforeUnmount(() => {
  alive = false;
  generation++;
  observer?.disconnect();
  request?.abort();
});
</script>

<template>
  <img
    ref="element"
    :src="source || undefined"
    :alt="item.name"
    :data-cache-state="state"
    :title="state === 'error' ? '图片暂未读取成功，可刷新后重试' : undefined"
    loading="lazy"
  />
</template>
