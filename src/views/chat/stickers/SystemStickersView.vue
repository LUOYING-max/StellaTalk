<script setup lang="ts">
import { computed, ref } from "vue";
import {
  systemStickerPack,
  type SystemStickerCategoryId,
} from "../../../core/media/system-stickers";

defineProps<{ disabled?: boolean }>();
const emit = defineEmits<{ emoji: [string] }>();
const selectedCategory = ref<SystemStickerCategoryId>("frequent");
const category = computed(
  () =>
    systemStickerPack.categories.find(
      (item) => item.id === selectedCategory.value,
    ) ?? systemStickerPack.categories[0],
);
</script>

<template>
  <section class="system-stickers" aria-label="系统表情">
    <div class="sticker-emojis" :aria-label="category.name + '表情'">
      <button
        v-for="sticker in category.stickers"
        :key="sticker.id"
        type="button"
        :data-sticker-id="sticker.id"
        :aria-label="'插入 ' + sticker.emoji"
        :title="sticker.name"
        :disabled="disabled"
        @click="emit('emoji', sticker.emoji)"
      >
        {{ sticker.emoji }}
      </button>
    </div>
    <nav class="sticker-categories" aria-label="系统表情分类">
      <button
        v-for="item in systemStickerPack.categories"
        :key="item.id"
        type="button"
        :data-sticker-category="item.id"
        :class="{ selected: item.id === selectedCategory }"
        :aria-pressed="item.id === selectedCategory"
        @click="selectedCategory = item.id"
      >
        <span aria-hidden="true">{{ item.icon }}</span
        >{{ item.name }}
      </button>
    </nav>
  </section>
</template>

<style scoped>
.system-stickers {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: 100%;
  color: var(--ink);
}
.sticker-emojis {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  align-content: start;
  gap: 5px 2px;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 10px 8px;
}
.sticker-emojis button {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 44px;
  padding: 5px 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  font-size: 27px;
  line-height: 1.2;
  touch-action: manipulation;
}
.sticker-emojis button:hover,
.sticker-emojis button:focus-visible {
  background: var(--soft);
}
.sticker-emojis button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.sticker-categories {
  display: flex;
  flex-shrink: 0;
  gap: 4px;
  padding: 8px 10px;
  border-top: 1px solid var(--line);
}
.sticker-categories button {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 1;
  gap: 5px;
  min-height: 34px;
  padding: 4px 5px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
}
.sticker-categories button.selected {
  color: var(--ink);
  background: var(--soft);
}
.sticker-categories span {
  font-size: 17px;
}
@media (max-width: 380px) {
  .sticker-emojis {
    grid-template-columns: repeat(7, minmax(0, 1fr));
  }
}
</style>
