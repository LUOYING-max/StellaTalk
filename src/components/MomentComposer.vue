<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, useId, watch } from "vue";
import { ImagePlus, X } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import UserAvatar from "./UserAvatar.vue";
import { publishUserMoment } from "../core/moments";
import { MAX_MOMENT_IMAGES, prepareMomentImages } from "../core/moments/media";
import type { MomentMedia, MomentPost } from "../core/moments/types";
import { authState } from "../core/auth/session";
import { activeAccountId, db } from "../data/db";
import { useWorkspaceStore } from "../stores/workspace";

const emit = defineEmits<{ close: []; published: [post: MomentPost] }>();
const store = useWorkspaceStore();
const preview = inject("stellatalk:swipe-preview", false);
const formId = useId();
const content = ref("");
const images = ref<MomentMedia[]>([]);
const input = ref<HTMLInputElement>();
const busy = ref("");
const error = ref("");
const canPublish = computed(
  () =>
    !preview &&
    !busy.value &&
    (!!content.value.trim() || !!images.value.length),
);
const owner = {
  status: authState.status,
  userId: authState.user?.id,
  token: authState.accessToken,
  accountId: activeAccountId(),
  database: db.settings.db,
};
let alive = true;
let generation = 0;
let controller: AbortController | undefined;
let submitted = "";
let requestId = crypto.randomUUID();
function current(ticket = generation) {
  return (
    !preview &&
    alive &&
    ticket === generation &&
    owner.status === authState.status &&
    owner.userId === authState.user?.id &&
    owner.token === authState.accessToken &&
    owner.accountId === activeAccountId() &&
    owner.database === db.settings.db
  );
}
function close(force = false) {
  if (!alive || (!force && busy.value === "publish")) return;
  alive = false;
  generation++;
  controller?.abort();
  emit("close");
}
watch(
  () => [authState.status, authState.user?.id, authState.accessToken],
  () => {
    if (!current()) close(true);
  },
  { flush: "sync" },
);
async function selectImages(event: Event) {
  const target = event.target as HTMLInputElement;
  const files = [...(target.files ?? [])];
  target.value = "";
  if (!files.length || busy.value || !current()) return;
  const ticket = ++generation;
  controller = new AbortController();
  busy.value = "images";
  error.value = "";
  try {
    const prepared = await prepareMomentImages(files, {
      existing: images.value,
      signal: controller.signal,
    });
    if (current(ticket)) images.value.push(...prepared);
  } catch (cause) {
    if (current(ticket))
      error.value =
        cause instanceof Error ? cause.message : "图片处理失败，请重试。";
  } finally {
    if (current(ticket)) busy.value = "";
  }
}
async function publish() {
  if (!canPublish.value || !current()) return;
  const payload = {
    content: content.value.trim(),
    media: images.value.map((image) => ({ ...image })),
  };
  const fingerprint = JSON.stringify(payload);
  if (fingerprint !== submitted) {
    submitted = fingerprint;
    requestId = crypto.randomUUID();
  }
  const ticket = ++generation;
  controller = new AbortController();
  busy.value = "publish";
  error.value = "";
  try {
    const post = await publishUserMoment(
      { ...payload, clientRequestId: requestId },
      controller.signal,
    );
    if (current(ticket)) {
      emit("published", post);
      close(true);
    }
  } catch (cause) {
    if (current(ticket))
      error.value =
        cause instanceof Error
          ? cause.message
          : "发布失败，内容已保留，请重试。";
  } finally {
    if (current(ticket)) busy.value = "";
  }
}
onBeforeUnmount(() => {
  alive = false;
  generation++;
  controller?.abort();
});
</script>

<template>
  <AppDialog
    title="分享这一刻"
    compact
    :dismissible="busy !== 'publish'"
    @close="close()"
  >
    <form :id="formId" class="moment-composer" @submit.prevent="publish">
      <div class="composer-author">
        <UserAvatar
          :avatar="store.settings.userAvatar"
          :name="store.settings.userName"
          :size="38"
        /><span>{{ store.settings.userName }}</span>
      </div>
      <label class="sr-only" :for="`${formId}-content`">动态内容</label>
      <textarea
        :id="`${formId}-content`"
        v-model="content"
        aria-label="动态内容"
        placeholder="想和伙伴分享什么？"
        rows="6"
        maxlength="2000"
        :disabled="busy === 'publish'"
      />
      <div
        v-if="images.length"
        class="composer-images"
        aria-label="待发布的图片"
      >
        <div
          v-for="(image, index) in images"
          :key="image.url"
          class="composer-image"
        >
          <img :src="image.url" :alt="`待发布的图片 ${index + 1}`" />
          <button
            type="button"
            :aria-label="`移除图片 ${index + 1}`"
            :disabled="!!busy"
            @click="images.splice(index, 1)"
          >
            <X :size="15" />
          </button>
        </div>
      </div>
      <div class="composer-tools">
        <button
          type="button"
          class="btn small"
          :disabled="!!busy || images.length >= MAX_MOMENT_IMAGES"
          @click="input?.click()"
        >
          <ImagePlus :size="17" />{{
            busy === "images" ? "处理图片中…" : "添加图片"
          }}<span class="composer-count"
            >{{ images.length }}/{{ MAX_MOMENT_IMAGES }}</span
          >
        </button>
        <small>{{ content.length }}/2000</small>
      </div>
      <input
        ref="input"
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        hidden
        aria-label="动态图片文件"
        @change="selectImages"
      />
      <p v-if="error" class="composer-error" role="alert">{{ error }}</p>
    </form>
    <template #footer
      ><button class="btn" :disabled="busy === 'publish'" @click="close()">
        取消</button
      ><button
        class="btn primary"
        type="submit"
        :form="formId"
        :disabled="!canPublish"
      >
        {{ busy === "publish" ? "正在发布…" : "发布" }}
      </button></template
    >
  </AppDialog>
</template>

<style scoped>
.moment-composer {
  display: grid;
  gap: 15px;
  min-width: 0;
}
.composer-author {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.composer-author :deep(.user-avatar) {
  border-radius: 50%;
}
.moment-composer textarea {
  width: 100%;
  min-width: 0;
  resize: vertical;
  min-height: 136px;
  max-height: 40dvh;
  border: 0;
  border-radius: 12px;
  padding: 12px;
  background: var(--soft);
  color: var(--ink);
  line-height: 1.8;
}
.composer-images {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.composer-image {
  position: relative;
  overflow: hidden;
  aspect-ratio: 1;
  border-radius: 12px;
  background: var(--soft);
}
.composer-image img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.composer-image button {
  position: absolute;
  display: grid;
  place-items: center;
  top: 5px;
  right: 5px;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #0008;
  color: white;
}
.composer-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.composer-count,
.composer-tools > small {
  font-size: 11px;
  color: var(--muted);
}
.composer-error {
  margin: 0;
  font-size: 12px;
  color: var(--danger);
  overflow-wrap: anywhere;
}
</style>
