<script setup lang="ts">
import { defineAsyncComponent, provide } from "vue";
import {
  routeLocationKey,
  useRouter,
  type RouteLocationNormalizedLoaded,
} from "vue-router";

const props = defineProps<{ path: string }>();
const router = useRouter();
// A preview has its own route context: it must never consume the active page's
// query.new command or switch the visible page while the finger is still down.
const previewRoute = router.resolve(props.path);
provide(
  routeLocationKey,
  previewRoute as unknown as RouteLocationNormalizedLoaded,
);
provide("stellatalk:swipe-preview", true);
const component = defineAsyncComponent(
  previewRoute.path === "/chats"
    ? () => import("../views/chat/ChatsView.vue")
    : previewRoute.meta.conversationInfo
      ? () => import("../views/chat/ConversationInfoView.vue")
      : previewRoute.path === "/settings/computer"
        ? () => import("../views/remote/DshHostsView.vue")
        : () => import("../views/settings/DataView.vue"),
);
</script>

<template>
  <header
    v-if="
      !previewRoute.meta.conversationInfo &&
      !['/chats', '/settings/computer', '/settings/data'].includes(
        previewRoute.path,
      )
    "
    class="topbar"
  >
    <span class="wordmark">T-link</span
    ><span>{{ previewRoute.meta.title }}</span>
  </header>
  <div class="swipe-preview-content"><component :is="component" /></div>
</template>
