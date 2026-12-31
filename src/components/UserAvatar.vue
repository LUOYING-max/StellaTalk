<script setup lang="ts">
import { computed } from "vue";
import { isAvatarImage, validateAvatar } from "../core/media/avatar";
import { hasUnreadMoments } from "../core/moments/unread";
const props = withDefaults(
  defineProps<{
    avatar?: string;
    name?: string;
    size?: number;
    momentPersonaId?: string;
  }>(),
  { avatar: "", name: "", size: 40, momentPersonaId: undefined },
);
const picture = computed(() => isAvatarImage(props.avatar));
const unread = computed(() => hasUnreadMoments(props.momentPersonaId));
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
    :class="{ 'has-moment-unread': unread }"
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
    <i
      v-if="unread"
      class="avatar-moment-dot"
      role="img"
      aria-label="有未读动态"
    />
  </span>
</template>
<style scoped>
.user-avatar {
  position: relative;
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
.user-avatar.has-moment-unread {
  overflow: visible;
}
.has-moment-unread img {
  border-radius: inherit;
}
.avatar-moment-dot {
  position: absolute;
  top: -3px;
  right: -3px;
  width: 8px;
  height: 8px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--danger, #ed5c67);
  box-sizing: content-box;
  pointer-events: none;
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
