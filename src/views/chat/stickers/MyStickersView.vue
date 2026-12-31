<script setup lang="ts">
import { computed } from "vue";
import {
  ImagePlus,
  LoaderCircle,
  Plus,
  Share2,
  Smile,
  Trash2,
} from "lucide-vue-next";
import MessageMedia from "../../../components/MessageMedia.vue";
import { mediaCharacterName } from "../../../core/media/characters";
import type {
  MessageAttachment,
  PersonaMedia,
  Sticker,
} from "../../../data/models";

const props = defineProps<{
  library: {
    sticker: Sticker;
    attachment: MessageAttachment;
    sourceUrl?: string;
  }[];
  disabled: boolean;
  importing: boolean;
  notice: string;
  sharedMedia?: PersonaMedia[];
  canShare?: boolean;
}>();
const emit = defineEmits<{
  select: [attachment: MessageAttachment, stickerId: string];
  remove: [stickerId: string];
  import: [];
  sharedSelect: [item: PersonaMedia];
  share: [stickerId: string];
}>();
const localTiles = computed(() => {
  const seen = new Set<string>();
  return props.library.filter((item) => {
    const key = item.sourceUrl || item.attachment.id;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
});
const sharedStickerIndex = computed(() => {
  const byId = new Map<string, PersonaMedia>();
  const byUrl = new Map<string, PersonaMedia>();
  for (const item of props.sharedMedia ?? []) {
    if (item.kind !== "sticker") continue;
    byId.set(item.id, item);
    if (!byUrl.has(item.url)) byUrl.set(item.url, item);
  }
  return { byId, byUrl };
});
function sharedItem(item: (typeof props.library)[number]) {
  return (
    sharedStickerIndex.value.byId.get(`local-sticker:${item.sticker.id}`) ??
    (item.sourceUrl
      ? sharedStickerIndex.value.byUrl.get(item.sourceUrl)
      : undefined)
  );
}
function isShared(item: (typeof props.library)[number]) {
  return !!sharedItem(item);
}
const sharedTiles = computed(() => {
  const seen = new Set<string>();
  return (props.sharedMedia ?? []).filter((item) => {
    const key = `${item.kind}:${item.characterId ?? ""}:${item.url}`;
    if (
      seen.has(key) ||
      (item.kind === "sticker" &&
        localTiles.value.some(
          (local) =>
            sharedItem(local)?.characterId === item.characterId &&
            (item.id === `local-sticker:${local.sticker.id}` ||
              item.url === local.sourceUrl),
        ))
    )
      return false;
    seen.add(key);
    return true;
  });
});
</script>

<template>
  <section class="my-stickers" aria-label="我的表情">
    <div class="sticker-header">
      <strong
        >我的表情
        <span>{{ localTiles.length + sharedTiles.length }}</span></strong
      >
      <button
        class="sticker-import"
        type="button"
        :disabled="disabled || importing"
        @click="emit('import')"
      >
        <LoaderCircle v-if="importing" :size="15" class="spin" />
        <Plus v-else :size="15" />{{ importing ? "正在导入" : "导入表情" }}
      </button>
    </div>
    <p v-if="notice" class="sticker-notice" role="status">{{ notice }}</p>
    <div v-if="localTiles.length || sharedTiles.length" class="sticker-grid">
      <div
        v-for="item in sharedTiles"
        :key="'shared:' + item.id"
        class="sticker-tile shared-media-tile"
      >
        <button
          type="button"
          class="sticker-select"
          :aria-label="`添加共享${item.kind === 'sticker' ? '表情' : '图片'} ${item.name}`"
          :disabled="disabled || importing"
          @click="emit('sharedSelect', item)"
        >
          <div class="sticker-preview">
            <img :src="item.url" :alt="item.name" loading="lazy" />
          </div>
          <span>{{ item.name }}</span
          ><small
            >{{ mediaCharacterName(item.characterId) }} · 共享{{
              item.kind === "sticker" ? "表情" : "图片"
            }}</small
          >
        </button>
      </div>
      <div
        v-for="item in localTiles"
        :key="item.sticker.id"
        class="sticker-tile"
      >
        <button
          class="sticker-select"
          type="button"
          :aria-label="'添加表情 ' + item.sticker.name"
          :disabled="disabled || importing"
          @click="emit('select', item.attachment, item.sticker.id)"
        >
          <div class="sticker-preview" inert aria-hidden="true">
            <MessageMedia :attachments="[item.attachment]" compact />
          </div>
          <span>{{ item.sticker.name }}</span>
          <small v-if="item.sticker.packName" class="sticker-shared-label">{{
            item.sticker.packName
          }}</small>
          <small v-if="isShared(item)" class="sticker-shared-label"
            >{{ mediaCharacterName(sharedItem(item)?.characterId) }} ·
            伙伴共享</small
          >
        </button>
        <button
          v-if="canShare && !isShared(item)"
          class="sticker-share"
          type="button"
          :aria-label="'共享表情给伙伴 ' + item.sticker.name"
          :disabled="disabled || importing"
          @click="emit('share', item.sticker.id)"
        >
          <Share2 :size="12" />共享给伙伴
        </button>
        <button
          class="sticker-remove"
          type="button"
          :aria-label="'移除表情 ' + item.sticker.name"
          :disabled="disabled || importing"
          @click="emit('remove', item.sticker.id)"
        >
          <Trash2 :size="13" />
        </button>
      </div>
    </div>
    <div v-else class="sticker-empty">
      <Smile :size="30" :stroke-width="1.4" aria-hidden="true" />
      <p>把常用的表情放进来吧</p>
      <button
        class="sticker-import"
        type="button"
        :disabled="disabled || importing"
        @click="emit('import')"
      >
        <ImagePlus :size="16" />从相册导入
      </button>
      <small>{{
        canShare
          ? "支持图片和 GIF，导入后会加入本机与伙伴共享表情库。"
          : "支持图片和 GIF，表情保存在本机。"
      }}</small>
    </div>
  </section>
</template>

<style scoped>
.my-stickers {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  color: var(--ink);
}
.sticker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-shrink: 0;
  gap: 10px;
  padding: 10px 12px 7px;
}
.sticker-header strong {
  font-size: 12px;
  font-weight: 500;
}
.sticker-header strong span {
  margin-left: 4px;
  color: var(--muted);
  font-size: 11px;
}
.sticker-import {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 32px;
  padding: 5px 9px;
  border: 1px solid var(--line);
  border-radius: 6px;
  color: var(--ink);
  background: var(--panel);
  font-size: 11px;
}
.sticker-notice {
  flex-shrink: 0;
  margin: 0;
  padding: 0 12px 7px;
  color: var(--accent);
  font-size: 11px;
  line-height: 1.5;
}
.sticker-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(76px, 1fr));
  align-content: start;
  gap: 8px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 5px 12px 12px;
}
.sticker-tile {
  position: relative;
  min-width: 0;
  border-radius: 7px;
}
.sticker-select {
  display: grid;
  justify-items: center;
  width: 100%;
  padding: 6px 3px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--ink);
  touch-action: manipulation;
}
.sticker-select:hover,
.sticker-select:focus-visible {
  background: var(--soft);
}
.sticker-preview {
  display: grid;
  place-items: center;
  min-width: 0;
  width: 100%;
  height: 66px;
  pointer-events: none;
}
.sticker-preview > img {
  max-width: 64px;
  max-height: 64px;
  object-fit: contain;
}
.shared-media-tile small {
  color: var(--muted);
  font-size: 9px;
  line-height: 1.5;
}
.sticker-shared-label {
  color: var(--muted);
  font-size: 9px;
  line-height: 1.5;
}
.sticker-share {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  width: 100%;
  padding: 4px 2px;
  border: 0;
  border-radius: 5px;
  color: var(--muted);
  background: transparent;
  font-size: 9px;
}
.sticker-share:hover {
  color: var(--accent);
  background: var(--soft);
}
.sticker-preview :deep(.message-media) {
  justify-content: center;
  max-width: 100%;
}
.sticker-preview :deep(.media-item) {
  min-width: 0;
}
.sticker-preview :deep(img) {
  max-width: 64px;
  max-height: 64px;
}
.sticker-select > span {
  width: 100%;
  padding-top: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
}
.sticker-remove {
  position: absolute;
  top: 0;
  right: 0;
  display: grid;
  place-items: center;
  width: 25px;
  height: 25px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: var(--muted);
  background: var(--panel);
}
.sticker-remove:hover {
  color: var(--danger);
}
.sticker-empty {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 10px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 15px;
  color: var(--muted);
  font-size: 12px;
}
.sticker-empty p {
  margin: 0;
}
.sticker-empty small {
  font-size: 10px;
}
button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
