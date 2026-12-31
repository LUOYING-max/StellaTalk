<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from "vue";
import MediaPreview from "./MediaPreview.vue";
import { repository } from "../data/repositories";
import { db, type StellaDatabase } from "../data/db";
import {
  acquireMessageMedia,
  type CachedMessageMedia,
  type MessageMediaLease,
} from "../data/message-media-cache";
import type { MessageAttachment } from "../data/models";

const props = defineProps<{
  attachments: MessageAttachment[];
  compact?: boolean;
}>();
const sources = ref<Record<string, string>>({});
const blobs = ref<Record<string, Blob>>({});
const dimensions = ref<Record<string, CachedMessageMedia>>({});
const missing = ref<string[]>([]);
const preview = ref<MessageAttachment>();
let version = 0;
let leases: MessageMediaLease[] = [];
function release() {
  for (const lease of leases) lease.release();
  leases = [];
}
function refresh() {
  const current = ++version;
  const database = db.media.db as StellaDatabase;
  const previous = leases;
  leases = [];
  const nextSources: Record<string, string> = {};
  const nextBlobs: Record<string, Blob> = {};
  const nextDimensions: Record<string, CachedMessageMedia> = {};
  missing.value = [];
  preview.value = undefined;
  const active = () => current === version && db.media.db === database;
  const use = (id: string, media: CachedMessageMedia) => {
    sources.value = { ...sources.value, [id]: media.source };
    blobs.value = { ...blobs.value, [id]: media.blob };
    dimensions.value = { ...dimensions.value, [id]: media };
  };
  for (const attachment of props.attachments) {
    const lease = acquireMessageMedia(database, attachment.id, (reason) => {
      if (!active()) return;
      if (reason === "changed") refresh();
      else {
        version++;
        sources.value = {};
        blobs.value = {};
        dimensions.value = {};
        missing.value = props.attachments.map((item) => item.id);
        preview.value = undefined;
        release();
      }
    });
    leases.push(lease);
    if (lease.current) {
      nextSources[attachment.id] = lease.current.source;
      nextBlobs[attachment.id] = lease.current.blob;
      nextDimensions[attachment.id] = lease.current;
    } else {
      void lease
        .read(() =>
          active()
            ? repository.getMedia(attachment.id)
            : Promise.resolve(undefined),
        )
        .then((media) => {
          if (!active()) return;
          if (media) use(attachment.id, media);
          else missing.value.push(attachment.id);
        })
        .catch(() => {
          if (active()) missing.value.push(attachment.id);
        });
    }
  }
  // A hot cache is projected synchronously during setup: a revisit's first
  // render already has its original URL and never renders a loading tile.
  sources.value = nextSources;
  blobs.value = nextBlobs;
  dimensions.value = nextDimensions;
  for (const lease of previous) lease.release();
}
watch(() => JSON.stringify(props.attachments), refresh, { immediate: true });

function frameStyle(attachment: MessageAttachment) {
  if (attachment.kind === "audio") return;
  const width = dimensions.value[attachment.id]?.width ?? attachment.width;
  const height = dimensions.value[attachment.id]?.height ?? attachment.height;
  if (
    !width ||
    !height ||
    !Number.isFinite(width / height) ||
    width <= 0 ||
    height <= 0
  )
    return;
  return {
    "--media-width": `${width}px`,
    "--media-ratio": String(width / height),
  };
}
function openPreview(attachment: MessageAttachment, event: Event) {
  if (!sources.value[attachment.id] || !blobs.value[attachment.id]) return;
  (event.currentTarget as HTMLElement).focus({ preventScroll: true });
  preview.value = attachment;
}
onBeforeUnmount(() => {
  version++;
  release();
});
</script>

<template>
  <div class="message-media" :class="{ compact }">
    <div
      v-for="attachment in attachments"
      :key="attachment.id"
      class="media-item"
      :class="[attachment.kind, { 'has-dimensions': frameStyle(attachment) }]"
      :style="frameStyle(attachment)"
    >
      <span v-if="missing.includes(attachment.id)" class="media-placeholder"
        >附件不可用</span
      >
      <span v-else-if="!sources[attachment.id]" class="media-placeholder"
        >正在加载…</span
      >
      <audio
        v-else-if="attachment.kind === 'audio'"
        :src="sources[attachment.id]"
        controls
        preload="metadata"
        :aria-label="attachment.name || 'AI 语音'"
        @pointerdown.stop
      />
      <img
        v-else
        :src="sources[attachment.id]"
        :alt="
          attachment.name || (attachment.kind === 'sticker' ? '表情包' : '图片')
        "
        :width="attachment.width"
        :height="attachment.height"
        loading="lazy"
        draggable="false"
        tabindex="0"
        role="button"
        :aria-label="
          '预览' + (attachment.kind === 'sticker' ? '表情包' : '图片')
        "
        @click="openPreview(attachment, $event)"
        @keydown.enter.prevent="openPreview(attachment, $event)"
        @keydown.space.prevent="openPreview(attachment, $event)"
      />
    </div>
    <MediaPreview
      v-if="preview && sources[preview.id] && blobs[preview.id]"
      :attachment="preview"
      :source="sources[preview.id]!"
      :blob="blobs[preview.id]!"
      @close="preview = undefined"
    />
  </div>
</template>

<style scoped>
.message-media {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 0;
}
.media-item {
  min-width: 48px;
  /* WeChat-like thumbnails: ~half the chat width instead of filling it. */
  max-width: min(100%, 58vw, 250px);
}
.media-item.has-dimensions {
  --media-width-limit: min(250px, 58vw);
  --media-height-limit: min(300px, 38vh);
  position: relative;
  align-self: flex-start;
  min-width: 0;
  width: min(
    var(--media-width),
    var(--media-width-limit),
    calc(var(--media-height-limit) * var(--media-ratio))
  );
  aspect-ratio: var(--media-ratio);
}
.media-item.sticker.has-dimensions {
  --media-width-limit: min(150px, 58vw);
  --media-height-limit: 150px;
}
.media-item.has-dimensions img {
  width: 100%;
  height: 100%;
}
.media-item.has-dimensions .media-placeholder {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  box-sizing: border-box;
}
.media-item img {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: min(300px, 38vh);
  border-radius: 10px;
  object-fit: contain;
  cursor: zoom-in;
  -webkit-touch-callout: none;
  user-select: none;
}
.media-item.sticker img {
  max-width: 150px;
  max-height: 150px;
}
.media-item audio {
  max-width: 100%;
  width: 270px;
  height: 42px;
}
.media-item.audio {
  position: relative;
  width: 270px;
  height: 42px;
}
.media-item.audio .media-placeholder {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  box-sizing: border-box;
  padding: 0 12px;
}
.media-placeholder {
  display: block;
  padding: 20px 12px;
  font-size: 12px;
  color: var(--muted);
  background: var(--soft);
  border-radius: 8px;
}
.compact {
  padding: 0;
}
.compact .media-item img {
  max-width: 72px;
  max-height: 72px;
}
.compact .media-item.has-dimensions {
  --media-width-limit: 72px;
  --media-height-limit: 72px;
}
.compact .media-placeholder {
  padding: 10px 4px;
  font-size: 10px;
}
</style>
