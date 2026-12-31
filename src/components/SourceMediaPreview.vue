<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import MediaPreview from "./MediaPreview.vue";
import type { MessageAttachment } from "../data/models";
import {
  IMAGE_MIME_TYPES,
  MAX_GIF_BYTES,
  mediaHeaderMatches,
  mediaSizeLimit,
  readBlobBytes,
} from "../core/media/attachments";

const props = defineProps<{ source: string; name?: string }>();
const emit = defineEmits<{ close: [] }>();
const blob = ref<Blob>();
const loading = ref(false);
const error = ref("");
let generation = 0;
let controller: AbortController | undefined;
const previewSource = computed(() => {
  if (
    /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z\d+/=\r\n]+$/i.test(
      props.source,
    )
  )
    return props.source;
  try {
    const url = new URL(props.source);
    return url.protocol === "https:" && !url.username && !url.password
      ? url.href
      : "";
  } catch {
    return "";
  }
});
const attachment = computed<MessageAttachment>(() => ({
  id: "moment-image-preview",
  kind: "image",
  name: props.name?.trim() || "动态图片",
  mimeType: blob.value?.type || "image/png",
  size: blob.value?.size || 0,
}));

async function originalImage(source: string, signal: AbortSignal) {
  const data =
    /^data:(image\/(?:png|jpe?g|webp|gif));base64,([a-z\d+/=\r\n]+)$/i.exec(
      source,
    );
  let result: Blob;
  if (data) {
    if (data[2]!.length > Math.ceil(MAX_GIF_BYTES / 3) * 4 + 16)
      throw new Error("原图过大，暂时无法保存。");
    const bytes = Uint8Array.from(
      atob(data[2]!.replace(/[\r\n]/g, "")),
      (value) => value.charCodeAt(0),
    );
    result = new Blob([bytes], {
      type: data[1]!.toLowerCase().replace("image/jpg", "image/jpeg"),
    });
  } else {
    const url = new URL(source);
    if (url.protocol !== "https:" || url.username || url.password)
      throw new Error("图片地址不可用。");
    const response = await fetch(url.href, {
      signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    });
    if (!response.ok) throw new Error("原图暂时无法保存，请稍后重新打开。");
    const mime =
      response.headers
        .get("content-type")
        ?.split(";")[0]
        ?.trim()
        .toLowerCase() || "";
    if (!IMAGE_MIME_TYPES.some((type) => type === mime))
      throw new Error("原图格式暂不支持保存。");
    const limit = mediaSizeLimit(mime);
    if (Number(response.headers.get("content-length")) > limit)
      throw new Error("原图过大，暂时无法保存。");
    if (response.body) {
      const reader = response.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let size = 0;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > limit) throw new Error("原图过大，暂时无法保存。");
          chunks.push(new Uint8Array(value));
        }
      } finally {
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
      }
      result = new Blob(chunks, { type: mime });
    } else result = await response.blob();
  }
  if (!result.size || result.size > mediaSizeLimit(result.type))
    throw new Error("原图过大或不可用，暂时无法保存。");
  if (!mediaHeaderMatches(result.type, await readBlobBytes(result)))
    throw new Error("原图内容不可用，暂时无法保存。");
  if (signal.aborted)
    throw new DOMException("Image preparation aborted", "AbortError");
  return result;
}

watch(
  () => props.source,
  async (source, _previous, onCleanup) => {
    controller?.abort();
    const current = ++generation;
    const request = new AbortController();
    controller = request;
    blob.value = undefined;
    loading.value = true;
    error.value = "";
    const timeout = setTimeout(() => request.abort(), 15000);
    onCleanup(() => {
      clearTimeout(timeout);
      request.abort();
    });
    try {
      const original = await originalImage(source, request.signal);
      if (current === generation) blob.value = original;
    } catch (cause) {
      if (current === generation)
        error.value =
          cause instanceof Error &&
          cause.name !== "AbortError" &&
          !(cause instanceof TypeError)
            ? cause.message
            : "原图暂时无法保存，请重新打开后重试。";
    } finally {
      clearTimeout(timeout);
      if (current === generation) loading.value = false;
    }
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation++;
  controller?.abort();
});
</script>

<template>
  <MediaPreview
    :attachment="attachment"
    :source="previewSource"
    :blob="blob"
    :loading="loading"
    :load-error="error"
    return-label="返回动态"
    @close="emit('close')"
  />
</template>
