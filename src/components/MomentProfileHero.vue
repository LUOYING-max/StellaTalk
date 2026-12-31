<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Camera } from "lucide-vue-next";
import UserAvatar from "./UserAvatar.vue";
import { isBackgroundMedia as isCoverImage } from "../core/media/background";
import BackgroundMedia from "./BackgroundMedia.vue";

const props = defineProps<{
  name: string;
  avatar: string;
  personaId?: string;
  signature?: string;
  emptySignature?: string;
  cover?: string;
  editable?: boolean;
  stats?: { postCount: number; imageCount: number; commentCount: number };
  statsLoading?: boolean;
}>();
const emit = defineEmits<{ editCover: [] }>();
const coverFailed = ref(false);
const coverVisible = computed(
  () => !coverFailed.value && isCoverImage(props.cover),
);
watch(
  () => props.cover,
  () => {
    coverFailed.value = false;
  },
);
</script>

<template>
  <section class="moment-profile-hero" aria-label="主页资料">
    <div class="moment-profile-cover" :class="{ custom: coverVisible }">
      <BackgroundMedia
        v-if="coverVisible"
        :src="cover || ''"
        alt="个人主页封面"
        @error="coverFailed = true"
      />
      <span v-else class="moment-cover-decoration" aria-hidden="true"></span>
      <button
        v-if="editable"
        class="moment-cover-edit"
        aria-label="更换主页封面"
        @click="emit('editCover')"
      >
        <Camera :size="15" /><span>更换封面</span>
      </button>
    </div>
    <div class="moment-profile-content">
      <div class="moment-profile-top">
        <UserAvatar
          :avatar="avatar"
          :name="name"
          :size="76"
          :moment-persona-id="personaId"
        />
        <div class="moment-profile-actions"><slot name="actions" /></div>
      </div>
      <h1>{{ name }}</h1>
      <p class="moment-profile-signature">
        {{ signature || emptySignature || "还没有填写个性签名" }}
      </p>
      <dl
        class="moment-profile-stats"
        aria-label="真实动态统计"
        :aria-busy="statsLoading"
      >
        <div>
          <dt>动态</dt>
          <dd>{{ stats ? stats.postCount : "—" }}</dd>
        </div>
        <div>
          <dt>照片与表情</dt>
          <dd>{{ stats ? stats.imageCount : "—" }}</dd>
        </div>
        <div>
          <dt>回应</dt>
          <dd>{{ stats ? stats.commentCount : "—" }}</dd>
        </div>
      </dl>
    </div>
  </section>
</template>

<style scoped>
.moment-profile-hero {
  overflow: hidden;
  min-width: 0;
  border: 1px solid color-mix(in srgb, var(--line) 70%, transparent);
  border-radius: 24px;
  background: var(--panel);
}
.moment-profile-cover {
  position: relative;
  height: clamp(135px, 23vw, 200px);
  overflow: hidden;
  background:
    radial-gradient(
      ellipse at 20% 20%,
      color-mix(in srgb, #acdbe1 55%, var(--panel)),
      transparent 65%
    ),
    radial-gradient(
      ellipse at 85% 65%,
      color-mix(in srgb, var(--accent) 15%, var(--panel)),
      transparent 70%
    ),
    var(--soft);
}
.moment-profile-cover > :is(img, video) {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.moment-cover-decoration {
  position: absolute;
  inset: auto -10% -130px 45%;
  height: 230px;
  border: 1px solid #ffffff65;
  border-radius: 50%;
  transform: rotate(-20deg);
  box-shadow:
    0 -25px 0 -24px #ffffff80,
    0 -60px 0 -59px #ffffff50;
}
.moment-cover-edit {
  position: absolute;
  top: 13px;
  right: 13px;
  display: flex;
  align-items: center;
  gap: 6px;
  border: 1px solid #ffffff80;
  padding: 7px 10px;
  border-radius: 999px;
  background: #ffffffd9;
  color: #41464c;
  font-size: 11px;
  cursor: pointer;
}
.moment-profile-cover.custom .moment-cover-edit {
  background: #181d2b7a;
  color: white;
  border-color: #ffffff50;
}
.moment-profile-content {
  position: relative;
  padding: 0 clamp(18px, 4vw, 30px) 24px;
}
.moment-profile-top {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 10px;
  margin-top: -35px;
}
.moment-profile-top :deep(.user-avatar) {
  position: relative;
  border: 4px solid var(--panel);
  border-radius: 50%;
  box-shadow: 0 3px 13px #0000000b;
}
.moment-profile-actions {
  display: flex;
  gap: 8px;
  padding-top: 44px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.moment-profile-actions :deep(.btn) {
  min-height: 36px;
  font-size: 12px;
}
.moment-profile-content h1 {
  margin: 14px 0 5px;
  font-size: clamp(21px, 4vw, 27px);
  line-height: 1.4;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.moment-profile-signature {
  max-width: 600px;
  margin: 0;
  color: var(--muted);
  line-height: 1.75;
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.moment-profile-stats {
  display: flex;
  align-items: center;
  gap: clamp(25px, 7vw, 60px);
  margin: 22px 0 0;
}
.moment-profile-stats > div {
  display: flex;
  flex-direction: column-reverse;
  gap: 2px;
}
.moment-profile-stats dt {
  font-size: 11px;
  color: var(--muted);
}
.moment-profile-stats dd {
  margin: 0;
  font-size: 20px;
  line-height: 1.4;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
@media (max-width: 380px) {
  .moment-profile-actions {
    gap: 5px;
  }
  .moment-profile-actions :deep(.btn) {
    padding-inline: 9px;
  }
}
</style>
