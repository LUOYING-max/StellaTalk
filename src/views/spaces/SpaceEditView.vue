<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Plus,
  Save,
  Upload,
  Users,
  X,
} from "lucide-vue-next";
import { useWorkspaceStore } from "../../stores/workspace";
import UserAvatar from "../../components/UserAvatar.vue";
import AvatarCropper from "../../components/AvatarCropper.vue";
import {
  isAvatarCropCancelled,
  useAvatarCropper,
} from "../../composables/useAvatarCropper";
import { repository } from "../../data/repositories";
import { uid, type Space, type SpaceMember } from "../../data/models";
import {
  isAvatarImage,
  prepareAvatar,
  validateAvatar,
} from "../../core/media/avatar";
import { createDefaultIdentity } from "../../core/media/identity";
import {
  returnFromEditor,
  spaceEditorReturnPath,
} from "../../core/platform/editor-return";

const route = useRoute();
const router = useRouter();
const store = useWorkspaceStore();
const saving = ref(false);
const loaded = ref(false);
const missing = ref(false);
const error = ref("");
const selectedIds = ref<string[]>([]);
const moderatorId = ref("");
const avatarInput = ref<HTMLInputElement>();
const uploadingAvatar = ref(false);
const {
  avatarCropImage,
  selectAvatarCrop,
  cancelAvatarCrop,
  confirmAvatarCrop,
} = useAvatarCropper();
const rulesDetails = ref<HTMLDetailsElement>();
let avatarUploadVersion = 0;
let textIcon = "群";
const editing = computed(() => route.params.id !== "new");
const fromContacts = computed(() => route.query.from === "contacts");
const returnPath = computed(() =>
  spaceEditorReturnPath(
    String(route.params.id),
    route.query,
    store.conversations,
  ),
);
const initialIdentity = editing.value
  ? undefined
  : createDefaultIdentity("space");
const form = reactive<Space>({
  id: uid(),
  name: initialIdentity?.name ?? "",
  description: "",
  icon: initialIdentity?.avatar ?? "",
  color: initialIdentity?.color ?? "",
  groupPrompt: "",
  turnPolicy: "round_robin",
  maxRounds: 1,
  maxCalls: 12,
  createdAt: Date.now(),
  updatedAt: Date.now(),
});
const imageAvatar = computed(() => isAvatarImage(form.icon));
const members = computed(() =>
  selectedIds.value
    .map((id) => store.personas.find((persona) => persona.id === id))
    .filter((persona) => !!persona),
);

onMounted(async () => {
  try {
    if (!store.ready) await store.init();
    if (editing.value) {
      const space = store.spaces.find(
        (item) => item.id === String(route.params.id),
      );
      if (!space) {
        missing.value = true;
        return;
      }
      Object.assign(form, space);
      if (!isAvatarImage(space.icon)) textIcon = space.icon || "群";
      const savedMembers = store.members
        .filter((member) => member.spaceId === space.id)
        .sort((a, b) => a.sortOrder - b.sortOrder);
      selectedIds.value = savedMembers.map((member) => member.personaId);
      moderatorId.value =
        savedMembers.find((member) => member.isModerator)?.personaId || "";
    }
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "群聊加载失败。";
  } finally {
    loaded.value = true;
  }
});

function invalidateAvatarUpload() {
  avatarUploadVersion++;
  cancelAvatarCrop();
  uploadingAvatar.value = false;
}
watch(() => route.fullPath, invalidateAvatarUpload);
onBeforeUnmount(invalidateAvatarUpload);
function useTextIcon(value = textIcon) {
  if (saving.value) return;
  invalidateAvatarUpload();
  form.icon = value;
  textIcon = value;
}
async function uploadAvatar(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file || saving.value || !loaded.value || missing.value) return;
  const version = ++avatarUploadVersion;
  const spaceId = form.id;
  uploadingAvatar.value = true;
  error.value = "";
  try {
    const avatar = await prepareAvatar(file, (image) =>
      selectAvatarCrop(
        image,
        () => version === avatarUploadVersion && form.id === spaceId,
      ),
    );
    if (version !== avatarUploadVersion || form.id !== spaceId) return;
    if (!isAvatarImage(avatar))
      throw new Error("头像处理失败，请重新选择本地图片。");
    form.icon = avatar;
  } catch (cause) {
    if (isAvatarCropCancelled(cause)) return;
    if (version === avatarUploadVersion)
      error.value =
        cause instanceof Error ? cause.message : "群聊头像处理失败。";
  } finally {
    if (version === avatarUploadVersion) uploadingAvatar.value = false;
  }
}

function toggleMember(id: string) {
  if (selectedIds.value.includes(id))
    selectedIds.value = selectedIds.value.filter((value) => value !== id);
  else selectedIds.value.push(id);
  if (!selectedIds.value.includes(moderatorId.value))
    moderatorId.value = selectedIds.value[0] || "";
}
function move(index: number, delta: number) {
  const next = [...selectedIds.value];
  const target = index + delta;
  if (target < 0 || target >= next.length) return;
  const item = next[index];
  if (!item) return;
  next.splice(index, 1);
  next.splice(target, 0, item);
  selectedIds.value = next;
}
function revealInvalid(event: Event) {
  let details = (event.target as HTMLElement).closest("details");
  while (details) {
    details.open = true;
    details = details.parentElement?.closest("details") || null;
  }
}
async function save() {
  if (uploadingAvatar.value || saving.value) return;
  error.value = "";
  if (!validateAvatar(form.icon)) {
    error.value = "请使用本地 JPEG、PNG、WebP 图片或文字图标作为群聊头像。";
    return;
  }
  if (!form.name.trim()) {
    error.value = "请输入群聊名称。";
    return;
  }
  if (!selectedIds.value.length) {
    error.value = "请至少邀请一位角色。";
    return;
  }
  if (
    form.turnPolicy === "moderator" &&
    !selectedIds.value.includes(moderatorId.value)
  ) {
    if (rulesDetails.value) rulesDetails.value.open = true;
    error.value = "请从成员中选择一位主持人。";
    return;
  }
  if (
    ![form.maxRounds, form.maxCalls].every(
      (value) => Number.isInteger(value) && value > 0,
    ) ||
    form.maxRounds > 20 ||
    form.maxCalls > 100
  ) {
    if (rulesDetails.value) rulesDetails.value.open = true;
    error.value = "轮次须为 1–20，调用上限为 1–100。";
    return;
  }
  saving.value = true;
  try {
    const records: SpaceMember[] = selectedIds.value.map(
      (personaId, sortOrder) => ({
        spaceId: form.id,
        personaId,
        sortOrder,
        isModerator: personaId === moderatorId.value,
      }),
    );
    await repository.saveSpace(
      { ...form, name: form.name.trim(), updatedAt: Date.now() },
      records,
    );
    await store.refresh();
    store.notify(editing.value ? "群聊已更新" : "群聊已创建", "success");
    await returnFromEditor(router, returnPath.value);
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : "保存失败，请重试。";
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="page space-edit-page">
    <RouterLink
      class="back-link"
      :to="returnPath"
      @click.prevent="returnFromEditor(router, returnPath)"
      ><ArrowLeft :size="15" />
      {{ fromContacts ? "返回联系人" : "返回群聊" }}</RouterLink
    >
    <header class="page-heading">
      <div>
        <h1>{{ editing ? "编辑群聊" : "新建群聊" }}</h1>
      </div>
    </header>
    <div v-if="!loaded" class="empty-state card">正在打开群聊…</div>
    <div v-else-if="missing" class="empty-state card">
      <h2>群聊不存在</h2>
      <p>它可能已在其他页面中删除。</p>
      <RouterLink
        class="btn secondary"
        :to="returnPath"
        @click.prevent="returnFromEditor(router, returnPath)"
        >{{ fromContacts ? "返回联系人" : "返回群聊列表" }}</RouterLink
      >
    </div>
    <form
      v-else
      class="space-editor"
      @submit.prevent="save"
      @invalid.capture="revealInvalid"
    >
      <div class="editor-main">
        <section class="form-section card">
          <div class="identity-row">
            <button
              class="avatar-upload"
              type="button"
              aria-label="上传群聊头像"
              :disabled="saving"
              @click="avatarInput?.click()"
            >
              <UserAvatar
                class="large-space-icon"
                :avatar="form.icon"
                :name="form.name || '群聊'"
                :size="56"
                :style="{ background: form.color }"
              />
              <span class="avatar-edit-mark"><Upload :size="12" /></span>
            </button>
            <input
              ref="avatarInput"
              type="file"
              hidden
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
              aria-label="群聊头像文件"
              :disabled="saving"
              @change="uploadAvatar"
            />
            <div class="field identity-name">
              <label for="space-name">群聊名称</label
              ><input
                id="space-name"
                v-model="form.name"
                maxlength="60"
                placeholder="给群聊起个名字"
                required
              />
            </div>
          </div>
        </section>
        <section class="form-section card">
          <div class="form-title">
            <div>
              <h2>选择成员</h2>
            </div>
            <span v-if="members.length">已选 {{ members.length }} 位</span>
          </div>
          <div v-if="!store.personas.length" class="no-personas">
            <Users :size="24" :stroke-width="1.3" />
            <p>还没有可以邀请的角色</p>
            <RouterLink class="btn secondary small" to="/settings/personas"
              ><Plus :size="14" /> 添加角色</RouterLink
            >
          </div>
          <div v-else class="persona-picker">
            <button
              v-for="persona in store.personas"
              :key="persona.id"
              type="button"
              class="persona-choice"
              :class="{ selected: selectedIds.includes(persona.id) }"
              :aria-pressed="selectedIds.includes(persona.id)"
              @click="toggleMember(persona.id)"
            >
              <UserAvatar
                :avatar="persona.avatar"
                :name="persona.name"
                :size="30"
                class="persona-avatar"
              />
              <span
                ><strong>{{ persona.name }}</strong></span
              ><span class="selection-mark"
                ><Check
                  v-if="selectedIds.includes(persona.id)"
                  :size="12" /><Plus v-else :size="13"
              /></span>
            </button>
          </div>
        </section>
        <details ref="rulesDetails" class="form-section card editor-details">
          <summary>更多设置</summary>
          <section class="appearance-details">
            <h3>外观与简介</h3>
            <button
              v-if="imageAvatar || uploadingAvatar"
              type="button"
              class="btn small"
              :disabled="saving"
              @click="useTextIcon()"
            >
              使用文字图标
            </button>
            <div v-if="!imageAvatar" class="field">
              <label for="space-icon">文字图标</label>
              <input
                id="space-icon"
                :value="form.icon"
                maxlength="4"
                placeholder="输入文字或表情"
                :disabled="saving"
                @input="useTextIcon(($event.target as HTMLInputElement).value)"
              />
            </div>
            <div class="field">
              <label for="space-description">群聊简介</label
              ><textarea
                id="space-description"
                v-model="form.description"
                rows="2"
                maxlength="400"
                placeholder="群聊简介（选填）"
              ></textarea>
            </div>
          </section>
          <section v-if="members.length" class="member-order">
            <h3>调整发言顺序</h3>
            <div
              v-for="(persona, index) in members"
              :key="persona.id"
              class="member-order-row"
            >
              <span class="order-number">{{
                String(index + 1).padStart(2, "0")
              }}</span
              ><UserAvatar
                :avatar="persona.avatar"
                :name="persona.name"
                :size="24"
                class="persona-avatar small"
              />
              <strong>{{ persona.name }}</strong
              ><span
                v-if="
                  moderatorId === persona.id && form.turnPolicy === 'moderator'
                "
                class="badge"
                >主持人</span
              >
              <div class="order-buttons">
                <button
                  class="btn icon"
                  type="button"
                  :disabled="index === 0"
                  :aria-label="`上移${persona.name}`"
                  @click="move(index, -1)"
                >
                  <ArrowUp :size="14" /></button
                ><button
                  class="btn icon"
                  type="button"
                  :disabled="index === members.length - 1"
                  :aria-label="`下移${persona.name}`"
                  @click="move(index, 1)"
                >
                  <ArrowDown :size="14" /></button
                ><button
                  class="btn icon"
                  type="button"
                  :aria-label="`移除${persona.name}`"
                  @click="toggleMember(persona.id)"
                >
                  <X :size="14" />
                </button>
              </div>
            </div>
          </section>

          <div class="field">
            <label for="turn-policy">发言模式</label
            ><select id="turn-policy" v-model="form.turnPolicy">
              <option value="round_robin">轮流发言</option>
              <option value="moderator">主持人安排</option>
              <option value="mention">@ 点名发言</option>
            </select>
          </div>
          <div v-if="form.turnPolicy === 'moderator'" class="field">
            <label for="moderator">主持人</label
            ><select id="moderator" v-model="moderatorId" required>
              <option disabled value="">从已邀请的成员中选择</option>
              <option
                v-for="persona in members"
                :key="persona.id"
                :value="persona.id"
              >
                {{ persona.name }}
              </option>
            </select>
          </div>
          <div class="field">
            <label for="group-prompt">群聊规则</label
            ><textarea
              id="group-prompt"
              v-model="form.groupPrompt"
              rows="3"
              maxlength="12000"
              placeholder="讨论主题、发言要求（选填）"
            ></textarea>
          </div>
          <div class="form-grid budget-grid">
            <div class="field">
              <label for="rounds">最多聊几轮</label
              ><input
                id="rounds"
                v-model.number="form.maxRounds"
                type="number"
                min="1"
                max="20"
                required
              />
            </div>
            <div class="field">
              <label for="calls">最多回复次数</label
              ><input
                id="calls"
                v-model.number="form.maxCalls"
                type="number"
                min="1"
                max="100"
                required
              />
            </div>
          </div>
        </details>
      </div>
      <div class="editor-footer">
        <p v-if="error" class="error-text" role="alert">{{ error }}</p>
        <div class="page-actions">
          <RouterLink
            class="btn secondary"
            :to="returnPath"
            @click.prevent="returnFromEditor(router, returnPath)"
            >取消</RouterLink
          ><button
            class="btn primary"
            type="submit"
            :disabled="saving || uploadingAvatar || !store.personas.length"
          >
            <Save :size="15" />{{
              saving
                ? "正在保存…"
                : uploadingAvatar
                  ? "正在处理头像…"
                  : "保存群聊"
            }}
          </button>
        </div>
      </div>
    </form>
  </div>
  <AvatarCropper
    v-if="avatarCropImage"
    :image="avatarCropImage"
    @close="cancelAvatarCrop"
    @save="confirmAvatarCrop"
  />
</template>

<style scoped>
.space-edit-page {
  max-width: 680px;
}
.back-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  color: var(--muted);
  text-decoration: none;
  font-size: 13px;
}
.space-edit-page .page-heading {
  margin-top: 8px;
  margin-bottom: 20px;
}
.space-editor,
.editor-main {
  display: grid;
  gap: 16px;
  min-width: 0;
}
.form-section {
  padding: 20px;
  margin-bottom: 0;
}
.identity-row {
  display: flex;
  align-items: center;
  gap: 16px;
}
.identity-name {
  flex: 1;
  min-width: 0;
}
.field {
  margin: 0;
}
.avatar-upload {
  position: relative;
  flex-shrink: 0;
  border: 0;
  padding: 0;
  border-radius: 16px;
  background: transparent;
  cursor: pointer;
}
.avatar-edit-mark {
  position: absolute;
  bottom: -2px;
  right: -2px;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--panel);
  border: 1px solid var(--line);
  color: var(--ink);
}
.form-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
.form-title h2,
h3 {
  font-size: 14px;
  font-weight: 600;
  margin: 0;
}
.form-title > span {
  color: var(--muted);
  font-size: 12px;
}
.persona-picker {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.persona-choice {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 52px;
  padding: 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: transparent;
  color: var(--ink);
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.persona-choice.selected {
  background: var(--soft);
  border-color: var(--accent);
}
.persona-choice > span:nth-child(2) {
  flex: 1;
  min-width: 0;
}
.persona-choice strong {
  display: block;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.persona-avatar {
  flex-shrink: 0;
}
.selection-mark {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  border: 1px solid var(--line);
  border-radius: 50%;
  color: var(--muted);
}
.selected .selection-mark {
  border-color: var(--accent);
  color: var(--accent);
}
.editor-details > summary {
  min-height: 44px;
  color: var(--muted);
  font-size: 13px;
  cursor: pointer;
  box-sizing: border-box;
}
.editor-details[open] > summary {
  margin-bottom: 20px;
}
.editor-details > .field,
.editor-details > .form-grid {
  margin-top: 16px;
}
.appearance-details,
.member-order {
  display: grid;
  gap: 16px;
  min-width: 0;
  padding-bottom: 22px;
  margin-bottom: 22px;
  border-bottom: 1px solid var(--line);
}
.member-order-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.order-number {
  font-size: 12px;
  color: var(--muted);
}
.member-order-row strong {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.order-buttons {
  margin-left: auto;
  display: flex;
}
.order-buttons .btn {
  min-width: 44px;
  min-height: 44px;
  padding: 8px;
}
.budget-grid {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.no-personas {
  display: grid;
  justify-items: center;
  gap: 12px;
  padding: 20px;
  color: var(--muted);
  font-size: 13px;
}
.editor-footer {
  position: sticky;
  bottom: 0;
  z-index: 1;
  background: var(--bg);
  padding: 12px 0 max(12px, env(safe-area-inset-bottom));
}
.page-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  margin: 0;
}
.page-actions .btn {
  min-height: 44px;
}
.page-actions .primary {
  min-width: 132px;
}
.editor-footer .error-text {
  margin-bottom: 12px;
}
summary:focus-visible,
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
@media (max-width: 640px) {
  .form-section {
    padding: 16px;
  }
  .identity-row {
    gap: 12px;
  }
  .persona-choice {
    gap: 8px;
    padding: 8px;
  }
  .page-actions .primary {
    flex: 1;
  }
}
@media (max-width: 360px) {
  .persona-picker {
    grid-template-columns: 1fr;
  }
  .member-order-row {
    flex-wrap: wrap;
  }
  .member-order-row .badge {
    display: none;
  }
}
</style>
