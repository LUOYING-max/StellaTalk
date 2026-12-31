<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, useId, watch } from "vue";
import { Camera } from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import UserAvatar from "./UserAvatar.vue";
import AvatarCropper from "./AvatarCropper.vue";
import {
  isAvatarCropCancelled,
  useAvatarCropper,
} from "../composables/useAvatarCropper";
import { prepareAvatar } from "../core/media/avatar";
import { prepareBackground as prepareCover, BACKGROUND_ACCEPT } from "../core/media/background";
import BackgroundMedia from "./BackgroundMedia.vue";
import { authState } from "../core/auth/session";
import { activeAccountId, db } from "../data/db";
import { useWorkspaceStore } from "../stores/workspace";

const emit = defineEmits<{ close: [] }>();
const store = useWorkspaceStore();
const formId = useId();
const formElement = ref<HTMLFormElement>();
const avatarInput = ref<HTMLInputElement>();
const coverInput = ref<HTMLInputElement>();
const busy = ref("");
const error = ref("");
const {
  avatarCropImage,
  selectAvatarCrop,
  cancelAvatarCrop,
  confirmAvatarCrop,
} = useAvatarCropper();
const form = reactive({
  name: store.settings.userName,
  signature: store.settings.userSignature,
  avatar: store.settings.userAvatar,
  cover: store.settings.userCover,
});
const owner = {
  status: authState.status,
  userId: authState.user?.id,
  token: authState.accessToken,
  accountId: activeAccountId(),
  database: db.settings.db,
};
let alive = true;
let generation = 0;
function current(operation = generation) {
  return (
    alive &&
    operation === generation &&
    owner.status === authState.status &&
    owner.userId === authState.user?.id &&
    owner.token === authState.accessToken &&
    owner.accountId === activeAccountId() &&
    owner.database === db.settings.db
  );
}
function close(force = false) {
  if (!alive || (!force && busy.value === "save")) return;
  cancelAvatarCrop();
  alive = false;
  generation++;
  emit("close");
}
watch(
  () => [authState.status, authState.user?.id, authState.accessToken],
  () => {
    if (!current()) close(true);
  },
  { flush: "sync" },
);
async function upload(kind: "avatar" | "cover", event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || busy.value || !current()) return;
  const operation = ++generation;
  busy.value = kind;
  error.value = "";
  try {
    const value = await (kind === "avatar"
      ? prepareAvatar(file, (image) =>
          selectAvatarCrop(image, () => current(operation)),
        )
      : prepareCover(file));
    if (current(operation)) form[kind] = value;
  } catch (cause) {
    if (isAvatarCropCancelled(cause)) return;
    if (current(operation))
      error.value =
        cause instanceof Error ? cause.message : "图片处理失败，请重试。";
  } finally {
    if (current(operation)) busy.value = "";
  }
}
async function save() {
  if (busy.value || !current()) return;
  if (!form.name.trim()) {
    error.value = "请填写昵称。";
    return;
  }
  const operation = ++generation;
  busy.value = "save";
  error.value = "";
  try {
    await store.setSettings({
      userName: form.name.trim(),
      userSignature: form.signature.trim(),
      userAvatar: form.avatar,
      userCover: form.cover,
    });
    if (current(operation)) {
      store.notify("个人资料已保存", "success");
      close(true);
    }
  } catch (cause) {
    if (current(operation))
      error.value =
        cause instanceof Error ? cause.message : "资料保存失败，请重试。";
  } finally {
    if (current(operation)) busy.value = "";
  }
}
function containFocus(event: FocusEvent) {
  const dialog = formElement.value?.closest<HTMLElement>(".dialog");
  if (
    alive &&
    !avatarCropImage.value &&
    dialog &&
    event.target instanceof Node &&
    !dialog.contains(event.target)
  )
    dialog.focus({ preventScroll: true });
}
onMounted(() => document.addEventListener("focusin", containFocus));
onBeforeUnmount(() => {
  alive = false;
  generation++;
  document.removeEventListener("focusin", containFocus);
});
</script>

<template>
  <AppDialog
    title="编辑个人资料"
    compact
    :z-index="1900"
    :dismissible="busy !== 'save'"
    @close="close()"
  >
    <form
      :id="formId"
      ref="formElement"
      class="my-profile-form"
      @submit.prevent="save"
    >
      <fieldset :disabled="!!busy">
        <div class="my-profile-avatar">
          <button
            type="button"
            class="my-avatar-button"
            aria-label="更换我的头像"
            @click="avatarInput?.click()"
          >
            <UserAvatar :avatar="form.avatar" :name="form.name" :size="62" />
            <span class="my-avatar-badge" aria-hidden="true"
              ><Camera :size="14"
            /></span>
          </button>
          <div class="my-profile-avatar-actions">
            <button
              type="button"
              class="btn small"
              @click="avatarInput?.click()"
            >
              {{ busy === "avatar" ? "处理中…" : "更换头像" }}
            </button>
            <button
              v-if="form.avatar"
              type="button"
              class="btn small"
              @click="form.avatar = ''"
            >
              移除头像
            </button>
          </div>
        </div>
        <input
          ref="avatarInput"
          type="file"
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          aria-label="我的头像文件"
          hidden
          @change="upload('avatar', $event)"
        />
        <label class="my-profile-field"
          ><span>昵称</span
          ><input
            v-model="form.name"
            maxlength="40"
            required
            autocomplete="nickname"
            aria-label="我的昵称"
        /></label>
        <label class="my-profile-field"
          ><span>个性签名</span
          ><textarea
            v-model="form.signature"
            maxlength="500"
            rows="3"
            aria-label="我的个性签名"
          />
        </label>
        <div class="my-profile-cover-control">
          <span>主页封面</span>
          <button type="button" class="btn small" @click="coverInput?.click()">
            {{ busy === "cover" ? "处理中…" : "选择图片" }}
          </button>
          <button
            v-if="form.cover"
            type="button"
            class="btn small"
            @click="form.cover = ''"
          >
            恢复默认
          </button>
        </div>
          <BackgroundMedia
          v-if="form.cover"
          :src="form.cover"
          class="my-profile-cover-preview"
          alt="待保存的主页封面"
        />
        <input
          ref="coverInput"
          type="file"
            :accept="BACKGROUND_ACCEPT"
          aria-label="我的主页封面文件"
          hidden
          @change="upload('cover', $event)"
        />
        <p v-if="error" class="profile-error" role="alert">{{ error }}</p>
      </fieldset>
    </form>
    <template #footer>
      <button class="btn" :disabled="busy === 'save'" @click="close()">
        取消
      </button>
      <button
        class="btn primary"
        type="submit"
        :form="formId"
        :disabled="!!busy"
      >
        {{ busy === "save" ? "正在保存…" : "保存资料" }}
      </button>
    </template>
  </AppDialog>
  <AvatarCropper
    v-if="avatarCropImage"
    :image="avatarCropImage"
    @close="cancelAvatarCrop"
    @save="confirmAvatarCrop"
  />
</template>

<style scoped>
.my-profile-form fieldset {
  display: grid;
  gap: 15px;
  min-width: 0;
  border: 0;
  padding: 0;
  margin: 0;
}
.my-profile-avatar {
  display: flex;
  align-items: center;
  gap: 16px;
}
.my-profile-avatar-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
}
.my-avatar-button {
  position: relative;
  flex-shrink: 0;
  padding: 0;
  border: 0;
  background: none;
}
.my-avatar-badge {
  position: absolute;
  display: grid;
  place-items: center;
  right: -3px;
  bottom: -3px;
  width: 24px;
  height: 24px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-accent);
}
.my-profile-field {
  display: grid;
  gap: 6px;
  min-width: 0;
  font-size: 12px;
  color: var(--muted);
}
.my-profile-field input,
.my-profile-field textarea {
  width: 100%;
  min-width: 0;
  min-height: 41px;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 10px 12px;
}
.my-profile-field textarea {
  resize: vertical;
}
.my-profile-cover-control {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 7px;
  font-size: 12px;
  color: var(--muted);
}
.my-profile-cover-control > span {
  margin-right: auto;
}
.my-profile-cover-preview {
  width: 100%;
  height: 110px;
  object-fit: cover;
  border-radius: 14px;
}
.profile-error {
  color: var(--danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}
</style>
