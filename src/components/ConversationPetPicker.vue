<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { authState } from "../core/auth/session";
import AppDialog from "./AppDialog.vue";
import PetPreview from "./PetPreview.vue";
import { CONVERSATION_PETS, type ConversationPetId } from "../core/pet/catalog";
import {
  preparePetImage,
  type CustomConversationPet,
} from "../core/pet/custom";
import {
  loadSharedPetCatalog,
  sharedPetImageUrl,
  snapshotSharedPet,
  type SharedPet,
} from "../core/pet/shared-catalog";

const props = defineProps<{
  selectedId?: ConversationPetId;
  customPet?: CustomConversationPet;
  busy?: boolean;
}>();
const emit = defineEmits<{
  close: [];
  select: [ConversationPetId];
  custom: [CustomConversationPet];
}>();
const category = ref<"all" | "character" | "shared" | "custom">(
  "all",
);
const query = ref("");
const gender = ref<"all" | "female" | "male">("all");
const petName = ref(
  props.customPet?.source !== "shared" ? props.customPet?.name || "" : "",
);
const image = ref(
  props.customPet?.source !== "shared" ? props.customPet?.image || "" : "",
);
const preparing = ref(false);
const error = ref("");
const sharedPets = ref<SharedPet[]>([]);
const catalogLoading = ref(false);
const catalogError = ref("");
const selecting = ref("");
const validating = ref(false);
const locked = computed(
  () => props.busy || !!selecting.value || validating.value,
);
let catalogRequest: AbortController | undefined;
let imageRequest: AbortController | undefined;
let imageVersion = 0;
let disposed = false;
watch(category, () => {
  gender.value = "all";
});
watch(
  () => [authState.user?.id, authState.accessToken],
  () => {
    imageVersion++;
    image.value = "";
    petName.value = "";
    preparing.value = false;
    error.value = "";
  },
  { flush: "sync" },
);
const options = computed(() =>
  CONVERSATION_PETS.filter(
    (pet) =>
      (category.value === "all" || category.value === "character") &&
      (gender.value === "all" || pet.gender === gender.value) &&
      `${pet.name} ${pet.id}`
        .toLocaleLowerCase()
        .includes(query.value.trim().toLocaleLowerCase()),
  ),
);
const publicOptions = computed(() =>
  (category.value === "all" && gender.value === "all") ||
  category.value === "shared"
    ? sharedPets.value.filter((pet) =>
        pet.name
          .toLocaleLowerCase()
          .includes(query.value.trim().toLocaleLowerCase()),
      )
    : [],
);
async function loadCatalog() {
  catalogRequest?.abort();
  const request = new AbortController();
  catalogRequest = request;
  catalogLoading.value = true;
  catalogError.value = "";
  const timeout = setTimeout(() => request.abort(), 15_000);
  try {
    const result = await loadSharedPetCatalog(request.signal);
    if (!disposed && catalogRequest === request) sharedPets.value = result;
  } catch {
    if (!disposed && catalogRequest === request)
      catalogError.value = "公共宠物暂时无法加载，仍可选择内置或自定义宠物。";
  } finally {
    clearTimeout(timeout);
    if (!disposed && catalogRequest === request) catalogLoading.value = false;
  }
}
async function selectPublic(pet: SharedPet) {
  if (locked.value || preparing.value) return;
  const request = new AbortController();
  imageRequest?.abort();
  imageRequest = request;
  selecting.value = pet.id;
  error.value = "";
  const timeout = setTimeout(() => request.abort(), 20_000);
  try {
    const snapshot = await snapshotSharedPet(pet, request.signal);
    if (!disposed && !request.signal.aborted) emit("custom", snapshot);
  } catch (cause) {
    if (!disposed && imageRequest === request)
      error.value = request.signal.aborted
        ? "宠物图片下载超时，请重试。"
        : cause instanceof Error
          ? cause.message
          : "宠物图片下载失败，请重试。";
  } finally {
    clearTimeout(timeout);
    if (!disposed && imageRequest === request) selecting.value = "";
  }
}
function close() {
  if (props.busy) return;
  imageRequest?.abort();
  emit("close");
}
onMounted(loadCatalog);
async function upload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || locked.value) return;
  const version = ++imageVersion;
  preparing.value = true;
  error.value = "";
  try {
    const result = await preparePetImage(file);
    if (disposed || version !== imageVersion) return;
    image.value = result;
    if (!petName.value.trim())
      petName.value = file.name.replace(/\.[^.]+$/, "").slice(0, 60);
  } catch (cause) {
    if (!disposed && version === imageVersion) {
      error.value =
        cause instanceof Error ? cause.message : "宠物图片处理失败，请重试。";
    }
  } finally {
    if (!disposed && version === imageVersion) preparing.value = false;
  }
}
async function useCustom() {
  if (locked.value || preparing.value || !image.value || !petName.value.trim())
    return;
  const version = imageVersion;
  const snapshot: CustomConversationPet = {
    name: petName.value.trim(),
    image: image.value,
    source: "custom",
    layout: "single",
  };
  validating.value = true;
  error.value = "";
  try {
    if (!disposed && version === imageVersion) emit("custom", snapshot);
  } catch (cause) {
    if (!disposed && version === imageVersion) {
      error.value =
        cause instanceof Error ? cause.message : "自定义宠物保存失败，请重试。";
    }
  } finally {
    if (!disposed) validating.value = false;
  }
}
onBeforeUnmount(() => {
  disposed = true;
  imageVersion++;
  catalogRequest?.abort();
  imageRequest?.abort();
});
</script>
<template>
  <AppDialog title="更换宠物" compact :dismissible="!busy" @close="close">
    <div class="pet-picker-panel" :aria-busy="locked || preparing">
      <nav class="pet-categories" aria-label="宠物分类">
        <button
          v-for="item in [
            { id: 'all', name: '全部' },
            { id: 'character', name: '角色' },
            { id: 'shared', name: '公共' },
            { id: 'custom', name: '自定义' },
          ] as const"
          :key="item.id"
          type="button"
          :aria-pressed="category === item.id"
          :disabled="locked"
          @click="category = item.id"
        >
          {{ item.name }}
        </button>
      </nav>
      <template v-if="category !== 'custom'">
        <div
          v-if="category === 'all' || category === 'character'"
          class="pet-genders"
          role="group"
          aria-label="角色性别"
        >
          <button
            v-for="item in [
              { id: 'all', name: '全部性别' },
              { id: 'female', name: '女性角色' },
              { id: 'male', name: '男性角色' },
            ] as const"
            :key="item.id"
            type="button"
            :aria-pressed="gender === item.id"
            :disabled="locked"
            @click="gender = item.id"
          >
            {{ item.name }}
          </button>
        </div>
        <label class="pet-search"
          >搜索宠物<input
            v-model="query"
            type="search"
            placeholder="输入名字"
            :disabled="locked"
        /></label>
        <div
          v-if="options.length"
          class="pet-options"
          role="group"
          aria-label="宠物角色"
        >
          <button
            v-for="pet in options"
            :key="pet.id"
            class="pet-option"
            type="button"
            :aria-label="`选择${pet.name}`"
            :aria-pressed="!customPet && selectedId === pet.id"
            :disabled="locked || preparing"
            @click="emit('select', pet.id)"
          >
            <PetPreview
              :image="pet.spriteUrl"
              :atlas="pet.layout === 'atlas'"
            /><span>{{ pet.name }}</span>
          </button>
        </div>
        <template v-if="category === 'all' || category === 'shared'">
          <h3 class="public-heading">公共宠物</h3>
          <p v-if="catalogLoading" class="muted" role="status">
            正在加载公共宠物…
          </p>
          <div v-else-if="catalogError" class="catalog-fallback" role="status">
            <p class="muted">{{ catalogError }}</p>
            <button
              class="btn small"
              type="button"
              :disabled="locked"
              @click="loadCatalog"
            >
              重新加载
            </button>
          </div>
          <div
            v-if="publicOptions.length"
            class="pet-options"
            role="group"
            aria-label="公共宠物"
          >
            <button
              v-for="pet in publicOptions"
              :key="pet.id"
              class="pet-option"
              type="button"
              :aria-label="`选择公共宠物${pet.name}`"
              :aria-pressed="
                customPet?.source === 'shared' && customPet.catalogId === pet.id
              "
              :disabled="locked || preparing"
              @click="selectPublic(pet)"
            >
              <PetPreview
                :image="sharedPetImageUrl(pet)"
                :atlas="pet.layout === 'atlas'"
              /><span>{{ pet.name }}</span>
            </button>
          </div>
          <p v-else-if="!catalogLoading && !catalogError" class="muted">
            暂无符合条件的公共宠物。
          </p>
        </template>
        <p
          v-if="
            !options.length &&
            !publicOptions.length &&
            category !== 'shared' &&
            !catalogLoading
          "
          class="muted"
        >
          没有找到这个宠物，试试其他名字。
        </p>
        <p v-if="selecting" class="muted" role="status">
          正在下载并保存宠物图片…
        </p>
      </template>
      <form v-else class="custom-pet-form" @submit.prevent="useCustom">
        <section class="custom-pet-guide" aria-label="自定义宠物使用说明">
          <h3>把喜欢的角色放进聊天里</h3>
          <ol>
            <li>
              <strong>准备图片</strong
              >：一张完整的单人角色或动物图片，推荐透明背景
              PNG，让头发、四肢和配饰完整留在画面内。
            </li>
            <li>
              <strong>上传并预览</strong
              >：点击下方“选择文件”，检查宠物是否完整、清晰；可重新选择图片替换。
            </li>
            <li>
              <strong>命名并使用</strong
              >：填写名字，点击“使用自定义宠物”，即可出现在当前聊天中。
            </li>
          </ol>
          <p>
            支持 PNG、JPEG、WebP、GIF，单张最大 10
            MB。图片会按原比例缩小，保留透明背景。
          </p>
          <p>
            自定义图片以静态形象显示，可拖动位置、点击互动；GIF
            会保存为静态图。Q 版造型和逐帧动作需要事先制作好的素材。
          </p>
        </section>
        <label class="pet-upload"
          >宠物图片<input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,.png,.jpg,.jpeg,.webp,.gif"
            :disabled="locked || preparing"
            @change="upload"
        /></label>
        <p v-if="preparing" role="status" class="muted">正在处理图片…</p>
        <p v-else-if="image" class="muted">图片已准备好，可重新上传替换。</p>
        <PetPreview
          v-if="image"
          class="custom-preview"
          :image="image"
          name="自定义宠物预览"
        />
        <label
          >宠物名字<input
            v-model="petName"
            maxlength="60"
            placeholder="给宠物起个名字"
            :disabled="locked || preparing"
        /></label>
        <button
          type="submit"
          class="btn primary"
          :disabled="locked || preparing || !image || !petName.trim()"
        >
          {{ busy || validating ? "正在保存…" : "使用自定义宠物" }}
        </button>
      </form>
      <p v-if="error" role="alert" class="error-text">{{ error }}</p>
    </div>
  </AppDialog>
</template>
<style scoped>
.pet-picker-panel {
  min-width: 0;
}
.public-heading {
  margin: 18px 0 10px;
  font-size: 13px;
}
.catalog-fallback .muted {
  font-size: 12px;
  line-height: 1.6;
}
.pet-picker-panel > .muted {
  font-size: 12px;
  line-height: 1.6;
}
.pet-categories {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 16px;
}
.pet-categories button {
  flex: 1;
  min-height: 44px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--panel);
  color: var(--muted);
  font-size: 12px;
  white-space: nowrap;
}
.pet-categories button[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--soft);
  color: var(--ink);
}
.pet-genders {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: -4px 0 16px;
}
.pet-genders button {
  min-height: 36px;
  flex: 1;
  padding: 6px 10px;
  border: 1px solid transparent;
  border-radius: 18px;
  color: var(--muted);
  background: var(--panel);
  font-size: 12px;
  white-space: nowrap;
}
.pet-genders button[aria-pressed="true"] {
  border-color: var(--line);
  color: var(--ink);
  background: var(--soft);
}
.pet-search,
.custom-pet-form label {
  display: grid;
  gap: 8px;
  font-size: 13px;
}
.pet-search {
  margin-bottom: 16px;
}
.pet-search input,
.custom-pet-form input:not([type="file"]) {
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  color: var(--ink);
  font: inherit;
}
.pet-search input:focus-visible,
.custom-pet-form input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.pet-upload input::file-selector-button {
  min-height: 40px;
  margin-right: 8px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--soft);
  color: var(--ink);
  font: inherit;
}
.pet-options {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.pet-option {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 8px 3px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--panel);
  color: var(--ink);
}
.pet-option[aria-pressed="true"] {
  border-color: var(--accent);
  background: var(--soft);
}
.pet-option span {
  max-width: 100%;
  font-size: 12px;
  overflow-wrap: anywhere;
}
.custom-pet-form {
  display: grid;
  gap: 16px;
}
.custom-pet-guide {
  padding: 14px;
  border-radius: 12px;
  background: var(--soft);
  color: var(--muted);
  font-size: 12px;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.custom-pet-guide h3 {
  margin: 0 0 8px;
  color: var(--ink);
  font-size: 14px;
  font-weight: 600;
}
.custom-pet-guide ol {
  margin: 0;
  padding-left: 20px;
}
.custom-pet-guide li + li {
  margin-top: 6px;
}
.custom-pet-guide p {
  margin: 10px 0 0;
}
.custom-pet-guide strong {
  color: var(--ink);
  font-weight: 500;
}
.custom-pet-form .muted {
  margin: 0;
  font-size: 12px;
  line-height: 1.7;
}
.pet-upload input {
  max-width: 100%;
  min-width: 0;
  font-size: 12px;
}
.custom-preview {
  width: 120px;
  height: 120px;
  margin: 0 auto;
}
.error-text {
  color: var(--danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}
</style>
