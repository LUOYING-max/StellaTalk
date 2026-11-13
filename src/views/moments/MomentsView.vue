<script setup lang="ts">
import { computed, inject, ref, watch } from "vue";
import { useRoute } from "vue-router";
import { ArrowLeft, ImagePlus, Settings2 } from "lucide-vue-next";
import MomentFeed from "../../components/MomentFeed.vue";
import MomentComposer from "../../components/MomentComposer.vue";
import type { MomentPost } from "../../core/moments/types";
import UserAvatar from "../../components/UserAvatar.vue";
import { isCoverImage } from "../../core/media/cover";
import { useWorkspaceStore } from "../../stores/workspace";
const store = useWorkspaceStore();
const route = useRoute();
const preview = inject("stellatalk:swipe-preview", false);
const composing = ref(false);
const feed = ref<InstanceType<typeof MomentFeed>>();
const coverFailed = ref(false);
const coverVisible = computed(
  () => !coverFailed.value && isCoverImage(store.settings.userCover),
);
watch(
  () => store.settings.userCover,
  () => {
    coverFailed.value = false;
  },
);
function published(post: MomentPost) {
  feed.value?.insert(post);
}
const postId = computed(() =>
  typeof route.params.id === "string" ? route.params.id : undefined,
);
watch(
  () => route.fullPath,
  () => {
    composing.value = false;
  },
);
</script>

<template>
  <section class="page moments-page">
    <header v-if="!postId" class="moments-space" aria-label="我的动态空间">
      <div class="moments-space-cover" :class="{ custom: coverVisible }">
        <img
          v-if="coverVisible"
          :src="store.settings.userCover"
          alt="我的空间封面"
          @error="coverFailed = true"
        />
        <div class="moments-space-topbar">
          <h1>动态</h1>
          <RouterLink
            to="/chats?profile=1"
            class="moments-space-settings"
            aria-label="编辑空间资料"
            ><Settings2 :size="19"
          /></RouterLink>
        </div>
      </div>
      <div class="moments-space-identity">
        <RouterLink to="/chats?profile=1" aria-label="查看我的资料"
          ><UserAvatar
            :avatar="store.settings.userAvatar"
            :name="store.settings.userName"
            :size="72"
        /></RouterLink>
        <div>
          <RouterLink to="/chats?profile=1" class="moments-space-name"
            ><h2>{{ store.settings.userName || "我" }}</h2></RouterLink
          >
          <p>
            {{ store.settings.userSignature || "把日常的小美好，留在这里。" }}
          </p>
        </div>
      </div>
    </header>
    <div class="moments-flow-content">
      <nav v-if="postId" class="moments-detail-nav" aria-label="动态导航">
        <RouterLink class="moment-back" to="/moments"
          ><ArrowLeft :size="16" />返回动态</RouterLink
        >
      </nav>
      <button
        v-if="!postId"
        class="moment-compose-entry"
        aria-label="发动态"
        :disabled="preview"
        @click="composing = true"
      >
        <span>分享新鲜事…</span><ImagePlus :size="20" aria-hidden="true" />
      </button>
      <MomentFeed ref="feed" :post-id="postId" />
      <MomentComposer
        v-if="composing && !preview"
        @close="composing = false"
        @published="published"
      />
      <div v-if="!postId && !store.personas.length" class="moment-create-hint">
        <p>添加 AI 伙伴，开始积累你们的陪伴日常。</p>
        <RouterLink to="/settings/personas" class="btn small"
          >添加伙伴</RouterLink
        >
      </div>
    </div>
  </section>
</template>

<style scoped>
.moments-page {
  max-width: 800px;
  padding: 0 0 36px;
  background: var(--bg);
}
.moments-space {
  padding-bottom: 22px;
}
.moments-space-cover {
  position: relative;
  height: clamp(230px, 32vw, 300px);
  overflow: hidden;
  background:
    radial-gradient(ellipse at 12% 15%, #b7d0db 0%, transparent 60%),
    radial-gradient(ellipse at 88% 45%, #e8ccd0 0%, transparent 58%),
    linear-gradient(145deg, #a1b9ca, #d5d9db 65%, var(--bg));
}
.moments-space-cover > img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.moments-space-cover::after {
  content: "";
  position: absolute;
  inset: 35% 0 0;
  background: linear-gradient(
    transparent,
    color-mix(in srgb, var(--bg) 25%, transparent) 38%,
    var(--bg)
  );
  pointer-events: none;
}
.moments-space-topbar {
  position: absolute;
  inset: 18px 22px auto;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #263849;
}
.moments-space-topbar h1 {
  font-size: 22px;
  font-weight: 600;
  letter-spacing: 0.04em;
}
.moments-space-cover.custom .moments-space-topbar {
  color: white;
  text-shadow: 0 1px 8px #0008;
}
.moments-space-settings {
  display: grid;
  place-items: center;
  width: 37px;
  height: 37px;
  border-radius: 50%;
  background: #ffffff38;
  color: inherit;
  backdrop-filter: blur(12px);
}
.moments-space-identity {
  position: relative;
  display: flex;
  align-items: center;
  gap: 15px;
  margin-top: -55px;
  padding: 0 clamp(18px, 4vw, 28px);
}
.moments-space-identity :deep(.user-avatar) {
  border: 3px solid var(--bg);
  border-radius: 50%;
  box-shadow: 0 3px 14px #0000000c;
}
.moments-space-identity > div {
  min-width: 0;
}
.moments-space-name {
  color: var(--ink);
  text-decoration: none;
}
.moments-space-name h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.moments-space-identity p {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.moments-flow-content {
  padding: 0 clamp(18px, 4vw, 28px);
}
.moments-detail-nav {
  padding-top: 24px;
}
.moment-compose-entry {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 48px;
  padding: 10px 14px;
  margin-bottom: 18px;
  border: 0;
  border-radius: 15px;
  background: color-mix(in srgb, var(--soft) 85%, var(--bg));
  color: var(--muted);
  font: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}
.moment-compose-entry > svg {
  color: var(--ink);
  flex-shrink: 0;
}
.moment-back {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 13px;
  font-size: 12px;
  color: var(--muted);
}
@media (min-width: 761px) {
  .moments-page {
    padding-top: 24px;
  }
  .moments-space-cover {
    border-radius: 22px 22px 0 0;
  }
}
.moment-create-hint {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 20px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}
</style>
