<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  Camera,
  MessageCircle,
  Pencil,
  RotateCcw,
  UsersRound,
} from "lucide-vue-next";
import AppDialog from "../../components/AppDialog.vue";
import MomentFeed from "../../components/MomentFeed.vue";
import MomentProfileHero from "../../components/MomentProfileHero.vue";
import MomentSettings from "../../components/MomentSettings.vue";
import PersonaMediaLibrary from "../../components/PersonaMediaLibrary.vue";
import { getMomentStats } from "../../core/moments";
import { peekMomentStats, readMomentStatsCache } from "../../core/moments/stats-cache";
import { authState } from "../../core/auth/session";
import { saveCloudPersonaCover } from "../../core/account/private-vault";
import { MAX_PERSONA_COVER_LENGTH } from "../../core/media/cover";
import { isBackgroundMedia as isCoverImage, prepareBackground as prepareCover, BACKGROUND_ACCEPT } from "../../core/media/background";
import BackgroundMedia from "../../components/BackgroundMedia.vue";
import { activeAccountId, db } from "../../data/db";
import { useWorkspaceStore } from "../../stores/workspace";
const store = useWorkspaceStore();
const router = useRouter();
const route = useRoute();
const preview = inject("stellatalk:swipe-preview", false);
const persona = computed(() =>
  store.personas.find((item) => item.id === route.params.id),
);
const conversation = computed(() => (store.conversations || [])
  .filter(item => item.kind === "private" && item.personaId === persona.value?.id)
  .sort((a, b) => b.lastMessageAt - a.lastMessageAt || a.id.localeCompare(b.id))[0]);
const stats = ref<{
  postCount: number;
  imageCount: number;
  commentCount: number;
}>();
const statsLoading = ref(false);
const statsError = ref(false);
const statsAnchor = ref<HTMLElement>();
let statsObserver: IntersectionObserver | undefined;
let statsIdle: number | undefined;
let statsTimer: ReturnType<typeof setTimeout> | undefined;
const chatBusy = ref(false);
const feed = ref<InstanceType<typeof MomentFeed>>();
const coverEditorOpen = ref(false);
const coverDraft = ref("");
const coverProcessing = ref(false);
const coverSaving = ref(false);
const coverError = ref("");
const coverInput = ref<HTMLInputElement>();
const coverImageFailed = ref(false);
const coverPreviewVisible = computed(
  () => !coverImageFailed.value && isCoverImage(coverDraft.value),
);
const coverDirty = computed(
  () => coverDraft.value !== (persona.value?.cover ?? ""),
);
let coverGeneration = 0;
let coverScope: ReturnType<typeof captureCoverScope> | undefined;
let generation = 0;
let alive = true;
function captureCoverScope() {
  return {
    id: persona.value?.id,
    createdAt: persona.value?.createdAt,
    accountId: activeAccountId(),
    userId: authState.user?.id,
    status: authState.status,
    token: authState.accessToken,
    database: db.settings.db,
  };
}
function currentCoverEditor(ticket: number) {
  const current = captureCoverScope();
  return (
    alive &&
    coverEditorOpen.value &&
    ticket === coverGeneration &&
    !!coverScope &&
    Object.entries(coverScope).every(
      ([key, value]) => current[key as keyof typeof current] === value,
    )
  );
}
function resetCoverEditor() {
  coverGeneration++;
  coverEditorOpen.value = false;
  coverDraft.value = "";
  coverProcessing.value = false;
  coverSaving.value = false;
  coverError.value = "";
  coverScope = undefined;
}
function openCoverEditor() {
  if (preview || !persona.value || coverSaving.value) return;
  coverGeneration++;
  coverScope = captureCoverScope();
  coverDraft.value = persona.value.cover ?? "";
  coverImageFailed.value = false;
  coverError.value = "";
  coverEditorOpen.value = true;
}
function closeCoverEditor() {
  if (!coverSaving.value) resetCoverEditor();
}
function restoreDefaultCover() {
  if (coverSaving.value || coverProcessing.value) return;
  coverDraft.value = "";
  coverImageFailed.value = false;
  coverError.value = "";
}
async function selectCover(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (
    !file ||
    coverProcessing.value ||
    coverSaving.value ||
    !coverEditorOpen.value
  )
    return;
  const ticket = coverGeneration;
  coverProcessing.value = true;
  coverError.value = "";
  try {
    const result = await prepareCover(file, {
      maxLength: MAX_PERSONA_COVER_LENGTH,
    });
    if (!currentCoverEditor(ticket)) return;
    coverDraft.value = result;
    coverImageFailed.value = false;
  } catch (cause) {
    if (currentCoverEditor(ticket))
      coverError.value =
        cause instanceof Error ? cause.message : "封面处理失败，请重试。";
  } finally {
    if (currentCoverEditor(ticket)) coverProcessing.value = false;
  }
}
async function saveCover() {
  const ticket = coverGeneration;
  if (
    !currentCoverEditor(ticket) ||
    !coverDirty.value ||
    coverProcessing.value ||
    coverSaving.value
  )
    return;
  const id = coverScope!.id!;
  coverSaving.value = true;
  coverError.value = "";
  try {
    await saveCloudPersonaCover(id, coverDraft.value, () =>
      currentCoverEditor(ticket),
    );
    if (!currentCoverEditor(ticket)) return;
    await store.refresh();
    if (!currentCoverEditor(ticket)) return;
    resetCoverEditor();
    store.notify("主页封面已保存。", "success");
  } catch (cause) {
    if (currentCoverEditor(ticket))
      coverError.value =
        cause instanceof Error ? cause.message : "封面暂未保存，请重试。";
  } finally {
    if (currentCoverEditor(ticket)) coverSaving.value = false;
  }
}
function cancelStatsLoad() {
  statsObserver?.disconnect();
  statsObserver = undefined;
  if (statsIdle !== undefined) window.cancelIdleCallback?.(statsIdle);
  if (statsTimer !== undefined) clearTimeout(statsTimer);
  statsIdle = undefined;
  statsTimer = undefined;
}
function scheduleStats() {
  cancelStatsLoad();
  if (
    !alive ||
    preview ||
    authState.status !== "authenticated" ||
    !persona.value
  )
    return;
  const ticket = generation;
  let deferred = false;
  const defer = () => {
    if (!alive || ticket !== generation || deferred) return;
    deferred = true;
    statsObserver?.disconnect();
    const load = () => {
      if (alive && ticket === generation) void loadStats();
    };
    if (typeof window.requestIdleCallback === "function")
      statsIdle = window.requestIdleCallback(load, { timeout: 1500 });
    else statsTimer = setTimeout(load, 250);
  };
  if (typeof IntersectionObserver === "function" && statsAnchor.value) {
    statsObserver = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) defer();
    });
    statsObserver.observe(statsAnchor.value);
  } else defer();
}
async function loadStats() {
  if (
    preview ||
    authState.status !== "authenticated" ||
    !persona.value ||
    statsLoading.value
  )
    return;
  cancelStatsLoad();
  const id = persona.value.id,
    ticket = ++generation;
  stats.value ??= peekMomentStats(id);
  statsLoading.value = !stats.value;
  statsError.value = false;
  try {
    const cached = await readMomentStatsCache(id);
    if (!alive || ticket !== generation) return;
    if (cached) {
      stats.value = cached;
      statsLoading.value = false;
    }
    const result = await getMomentStats(id);
    if (alive && ticket === generation) stats.value = result;
  } catch {
    if (alive && ticket === generation) statsError.value = !stats.value;
  } finally {
    if (alive && ticket === generation) statsLoading.value = false;
  }
}
async function published() {
  await Promise.allSettled([feed.value?.refresh()]);
  scheduleStats();
}
async function chat() {
  if (preview || chatBusy.value || !persona.value) return;
  const selected = persona.value;
  if (
    !store.connections.some(
      (connection) =>
        connection.id === selected.connectionId && connection.enabled,
    ) ||
    !selected.model
  ) {
    await router.push({
      path: "/settings/personas",
      query: { edit: selected.id, returnTo: `/personas/${encodeURIComponent(selected.id)}` },
    });
    return;
  }
  chatBusy.value = true;
  try {
    const conversation = await store.createChat(selected.id);
    if (alive && persona.value?.id === selected.id)
      await router.push(`/chats/${encodeURIComponent(conversation.id)}`);
  } catch (cause) {
    if (alive)
      store.notify(
        cause instanceof Error ? cause.message : "暂时无法开启对话，请重试。",
        "error",
      );
  } finally {
    if (alive) chatBusy.value = false;
  }
}
watch(
  [
    () => persona.value?.id,
    () => authState.status,
    () => authState.user?.id,
    () => authState.accessToken,
  ],
  () => {
    cancelStatsLoad();
    generation++;
    stats.value = persona.value ? peekMomentStats(persona.value.id) : undefined;
    statsLoading.value = false;
    statsError.value = false;
    chatBusy.value = false;
    void nextTick(() => scheduleStats());
  },
  { immediate: true, flush: "post" },
);
watch(
  [
    () => route.params.id,
    () => persona.value?.id,
    () => persona.value?.createdAt,
    () => authState.status,
    () => authState.user?.id,
    () => authState.accessToken,
  ],
  resetCoverEditor,
  { flush: "sync" },
);
onMounted(() => window.addEventListener("stellatalk:moments-changed", scheduleStats));
onBeforeUnmount(() => {
  window.removeEventListener("stellatalk:moments-changed", scheduleStats);
  alive = false;
  generation++;
  cancelStatsLoad();
  resetCoverEditor();
});
</script>

<template>
  <section ref="statsAnchor" class="page persona-profile-page">
    <RouterLink to="/moments" class="persona-profile-back"
      ><ArrowLeft :size="16" />全部动态</RouterLink
    >
    <template v-if="persona">
      <MomentProfileHero
        :name="persona.name"
        :avatar="persona.avatar"
        :persona-id="persona.id"
        :cover="persona.cover"
        :editable="!preview"
        @edit-cover="openCoverEditor"
        :signature="persona.description"
        empty-signature="还没有填写简介"
        :stats="stats"
        :stats-loading="statsLoading"
        ><template #actions
          ><RouterLink
            :to="{ path: '/settings/personas', query: { edit: persona.id, returnTo: `/personas/${encodeURIComponent(persona.id)}` } }"
            class="btn"
            aria-label="编辑伙伴资料"
            ><Pencil :size="14" />个人资料</RouterLink
          ><button
            class="btn primary"
            :disabled="chatBusy || preview"
            @click="chat"
          >
            <MessageCircle :size="14" />{{ chatBusy ? "正在打开…" : "发消息" }}
          </button></template
        ></MomentProfileHero
      >
      <button v-if="statsError" class="persona-stats-retry" @click="loadStats">
        统计暂未读取成功，点击重试
      </button>
      <p class="persona-profile-privacy">
        只属于你与 {{ persona.name }} 的日常空间
      </p>
      <MomentSettings
        :key="persona.id"
        :persona="persona"
        @published="published"
      />
      <div class="persona-media-entries" aria-label="伙伴素材">
        <PersonaMediaLibrary
          :key="`${persona.id}:image`"
          :persona="persona"
          :conversation="conversation"
          kind="image"
        />
        <PersonaMediaLibrary
          :key="`${persona.id}:sticker`"
          :persona="persona"
          :conversation="conversation"
          kind="sticker"
        />
      </div>
      <MomentFeed
        ref="feed"
        :persona-id="persona.id"
        :empty-title="`${persona.name}还没有发布动态`"
        @activity="loadStats"
      />
    </template>
    <section v-else class="card persona-profile-empty">
      <UsersRound :size="30" />
      <h1>这位伙伴暂不可用</h1>
      <p>伙伴可能已被删除，或资料尚未同步。</p>
      <RouterLink to="/settings/personas" class="btn">查看伙伴列表</RouterLink>
    </section>
    <AppDialog
      v-if="coverEditorOpen && persona"
      :title="`${persona.name}的主页封面`"
      compact
      :dismissible="!coverSaving"
      @close="closeCoverEditor"
    >
      <div
        class="persona-cover-editor"
        :aria-busy="coverProcessing || coverSaving"
      >
        <div
          class="persona-cover-preview"
          :class="{ custom: coverPreviewVisible }"
        >
          <BackgroundMedia
            v-if="coverPreviewVisible"
            :src="coverDraft"
            alt="待保存的主页封面预览"
            @error="coverImageFailed = true"
          />
          <span
            v-else
            aria-hidden="true"
            class="persona-cover-decoration"
          ></span>
          <span class="persona-cover-preview-label">{{
            coverPreviewVisible ? "封面预览" : "默认封面"
          }}</span>
        </div>
        <input
          ref="coverInput"
          type="file"
          :accept="BACKGROUND_ACCEPT"
          class="persona-cover-input"
          aria-label="选择伙伴封面图片"
          :disabled="coverProcessing || coverSaving"
          @change="selectCover"
        />
        <div class="persona-cover-controls">
          <button
            class="btn"
            :disabled="coverProcessing || coverSaving"
            @click="coverInput?.click()"
          >
            <Camera :size="15" />{{
              coverProcessing ? "正在处理…" : "选择图片"
            }}
          </button>
          <button
            class="btn ghost"
            :disabled="!coverDraft || coverProcessing || coverSaving"
            @click="restoreDefaultCover"
          >
            <RotateCcw :size="14" />恢复默认
          </button>
        </div>
        <p v-if="coverError" class="persona-cover-error" role="alert">
          {{ coverError }}
        </p>
      </div>
      <template #footer>
        <button class="btn" :disabled="coverSaving" @click="closeCoverEditor">
          取消
        </button>
        <button
          class="btn primary"
          :disabled="!coverDirty || coverProcessing || coverSaving"
          @click="saveCover"
        >
          {{ coverSaving ? "正在保存…" : "保存封面" }}
        </button>
      </template>
    </AppDialog>
  </section>
</template>

<style scoped>
.persona-media-entries {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  margin: 18px 0;
}
.persona-profile-page {
  display: grid;
  gap: 18px;
  max-width: 800px;
}
.persona-profile-back {
  justify-self: start;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--muted);
}
.persona-profile-privacy {
  margin-top: -6px;
  font-size: 11px;
  color: var(--muted);
  text-align: center;
  overflow-wrap: anywhere;
}
.persona-stats-retry {
  justify-self: start;
  padding: 0;
  border: 0;
  background: none;
  color: var(--muted);
  font-size: 11px;
}
.persona-profile-empty {
  display: grid;
  justify-items: center;
  gap: 15px;
  padding: 42px 20px;
  text-align: center;
}
.persona-profile-empty h1 {
  font-size: 19px;
}
.persona-profile-empty p {
  font-size: 12px;
  color: var(--muted);
}
.persona-cover-editor {
  display: grid;
  gap: 14px;
}
.persona-cover-preview {
  position: relative;
  height: clamp(140px, 30vw, 190px);
  overflow: hidden;
  border-radius: 15px;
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
.persona-cover-preview :is(img, video) {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.persona-cover-decoration {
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
.persona-cover-preview-label {
  position: absolute;
  left: 12px;
  bottom: 10px;
  padding: 4px 9px;
  border-radius: 999px;
  background: #ffffffdc;
  color: #41464c;
  font-size: 11px;
}
.persona-cover-preview.custom .persona-cover-preview-label {
  background: #181d2b9c;
  color: white;
}
.persona-cover-input {
  display: none;
}
.persona-cover-controls {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.persona-cover-controls .btn {
  min-height: 42px;
  font-size: 12px;
}
.persona-cover-hint,
.persona-cover-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.75;
}
.persona-cover-hint {
  color: var(--muted);
}
.persona-cover-error {
  color: var(--danger);
}
</style>
