<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { ImagePlus, LoaderCircle, Smile } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import { useWorkspaceStore } from "../stores/workspace";
import { repository } from "../data/repositories";
import { uid, type MessageAttachment } from "../data/models";
import {
  prepareImageAttachment,
  releaseAttachmentMedia,
  retainAttachmentMedia,
} from "../core/media/attachments";
import {
  queueSharedDraft,
  pruneSharedDrafts,
} from "../core/media/shared-draft";
import {
  installSharedMedia,
  sharedImageToFile,
  type SharedImageBatch,
} from "../core/platform/shared-media";

const store = useWorkspaceStore();
const route = useRoute();
const router = useRouter();
const batches = ref<SharedImageBatch[]>([]);
const target = ref("");
const busy = ref(false);
const error = ref("");
const owner = `shared-inbox:${uid()}`;
let stop: (() => void) | undefined;
let active = true;
function receive(batch: SharedImageBatch) {
  if (!active) return;
  if (batch.images.length) {
    const pending = batches.value.flatMap((item) => item.images);
    const total = [...pending, ...batch.images];
    if (
      total.length > 9 ||
      total.reduce((size, image) => size + (image.base64.length * 3) / 4, 0) >
        30 * 1024 * 1024
    ) {
      store.notify("还有图片等待处理，请先完成当前导入，再重新分享。", "error");
      return;
    }
    batches.value.push(batch);
    if (!target.value)
      target.value = String(
        route.params.id || store.conversations[0]?.id || "",
      );
  } else if (batch.errors.length) store.notify(batch.errors.join(" "), "error");
}
watch(
  () => store.conversations.map((conversation) => conversation.id),
  (ids) => {
    const removed = pruneSharedDrafts(ids);
    if (removed.length) void repository.cleanupMedia(removed).catch(() => {});
  },
);
onMounted(async () => {
  try {
    const cleanup = await installSharedMedia(receive);
    if (active) stop = cleanup;
    else cleanup();
  } catch {
    if (active)
      store.notify("图片分享入口暂未就绪，可先使用聊天中的图片导入。", "error");
  }
});
function dismiss() {
  if (busy.value) return;
  batches.value.shift();
  error.value = "";
}
async function importBatch(kind: "image" | "sticker") {
  const batch = batches.value[0];
  if (!batch || busy.value) return;
  const conversationId = target.value;
  if (
    kind === "image" &&
    !store.conversations.some(
      (conversation) => conversation.id === conversationId,
    )
  ) {
    error.value = "请先创建并选择一个聊天，再将图片放入草稿。";
    return;
  }
  if (kind === "image" && batch.images.length > 4) {
    error.value =
      "单条消息最多 4 张图片。此次分享可先全部加入表情库，再分批发送。";
    return;
  }
  busy.value = true;
  error.value = "";
  const attachments: MessageAttachment[] = [];
  try {
    for (const image of batch.images) {
      const attachment = await prepareImageAttachment(
        sharedImageToFile(image),
        kind,
      );
      attachments.push(attachment);
      retainAttachmentMedia(owner, attachments);
      if (!active) throw new Error("导入已取消。");
    }
    if (kind === "sticker") {
      for (const attachment of attachments) {
        if (!active) throw new Error("导入已取消。");
        await repository.addSticker(
          attachment,
          attachment.name.replace(/\.[^.]+$/, "").slice(0, 100) || "表情",
        );
      }
      if (!active) throw new Error("导入已取消。");
      store.notify(
        `已将 ${attachments.length} 张图片加入本地表情库。`,
        "success",
      );
    } else {
      if (
        !store.conversations.some(
          (conversation) => conversation.id === conversationId,
        )
      )
        throw new Error("目标聊天已被删除，请重新选择聊天。");
      queueSharedDraft(conversationId, attachments);
      await router.push("/chats/" + conversationId);
      if (!active) return;
      store.notify("图片已准备好，请在聊天中确认并发送。", "success");
    }
    batches.value.shift();
  } catch (cause) {
    if (active)
      error.value =
        cause instanceof Error ? cause.message : "图片导入失败，请重试。";
  } finally {
    releaseAttachmentMedia(owner);
    await repository
      .cleanupMedia(attachments.map((attachment) => attachment.id))
      .catch(() => {});
    if (active) busy.value = false;
  }
}
onBeforeUnmount(() => {
  active = false;
  stop?.();
  // An in-flight import releases its owner in finally, after its write finishes.
  if (!busy.value) releaseAttachmentMedia(owner);
  const removed = pruneSharedDrafts([]);
  if (removed.length) void repository.cleanupMedia(removed).catch(() => {});
});
</script>

<template>
  <AppDialog v-if="batches[0]" title="收到分享的图片" @close="dismiss">
    <div class="shared-media-inbox">
      <p>
        收到
        {{ batches[0].images.length }} 张图片。可以收藏为表情，或放入聊天草稿。
      </p>
      <div class="shared-preview">
        <div
          v-for="(image, index) in batches[0].images"
          :key="index"
          class="shared-file"
        >
          <ImagePlus :size="26" /><span :title="image.name">{{
            image.name
          }}</span>
        </div>
      </div>
      <p v-if="batches[0].errors.length" class="shared-warning" role="status">
        {{ batches[0].errors.join(" ") }}
      </p>
      <label for="shared-media-conversation">发送到聊天</label>
      <select id="shared-media-conversation" v-model="target" :disabled="busy">
        <option value="">请选择聊天</option>
        <option
          v-for="conversation in store.conversations"
          :key="conversation.id"
          :value="conversation.id"
        >
          {{ conversation.title }}
        </option>
      </select>
      <small v-if="!store.conversations.length"
        >先关闭弹窗并创建聊天，也可以直接收藏为表情。</small
      >
      <p v-if="error" class="shared-warning" role="alert">{{ error }}</p>
    </div>
    <template #footer>
      <button
        type="button"
        class="btn secondary"
        :disabled="busy"
        @click="importBatch('sticker')"
      >
        <Smile :size="16" />加入表情库
      </button>
      <button
        type="button"
        class="btn primary"
        :disabled="busy || !target"
        @click="importBatch('image')"
      >
        <LoaderCircle v-if="busy" :size="16" class="spin" /><ImagePlus
          v-else
          :size="16"
        />放入草稿
      </button>
    </template>
  </AppDialog>
</template>

<style scoped>
.shared-media-inbox {
  display: grid;
  gap: 12px;
  font-size: 12px;
  line-height: 1.7;
}
.shared-media-inbox > p,
.shared-media-inbox > small {
  color: var(--muted);
}
.shared-preview {
  display: flex;
  gap: 9px;
  overflow-x: auto;
  padding: 4px 0;
}
.shared-file {
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 8px;
  width: 86px;
  min-width: 86px;
  height: 86px;
  color: var(--muted);
  background: var(--soft);
  border-radius: 8px;
}
.shared-file span {
  max-width: 74px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 10px;
}
.shared-media-inbox .shared-warning {
  color: var(--danger);
}
.shared-media-inbox select {
  width: 100%;
  min-height: 38px;
}
</style>
