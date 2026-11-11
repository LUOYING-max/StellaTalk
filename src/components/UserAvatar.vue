<script setup lang="ts">
import { computed } from "vue";
import { isAvatarImage, validateAvatar } from "../core/media/avatar";
const props = withDefaults(
  defineProps<{ avatar?: string; name?: string; size?: number }>(),
  { avatar: "", name: "", size: 40 },
);
const picture = computed(() => isAvatarImage(props.avatar));
const label = computed(
  () =>
    (props.avatar && !picture.value && validateAvatar(props.avatar)
      ? props.avatar
      : props.name.slice(0, 1)) || "我",
);
</script>
<template>
  <span
    class="user-avatar"
    :style="{
      width: size + 'px',
      height: size + 'px',
      fontSize: Math.max(14, size * 0.48) + 'px',
    }"
  >
    <img
      v-if="picture"
      :src="avatar"
      :alt="name ? name + '的头像' : '头像'"
      loading="lazy"
      decoding="async"
      draggable="false"
    />
    <span v-else>{{ label }}</span>
  </span>
</template>
<style scoped>
.user-avatar {
  display: inline-grid;
  place-items: center;
  flex-shrink: 0;
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 28%;
  background: var(--soft);
  color: var(--accent);
  line-height: 1;
  vertical-align: middle;
}
.user-avatar img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.user-avatar > span {
  max-width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: clip;
}
</style>
