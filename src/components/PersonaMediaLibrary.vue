<script setup lang="ts">
import { computed, inject, onBeforeUnmount, ref, useId, watch } from "vue";

import {
  Check,
  ChevronDown,
  ChevronRight,
  ImagePlus,
  Images,
  PawPrint,
  Plus,
  RefreshCw,
  Search,
  Smile,
  Trash2,
  UserRound,
} from "lucide-vue-next";

import AppDialog from "./AppDialog.vue";
import CachedMediaImage from "./CachedMediaImage.vue";

import type { Conversation, Persona, PersonaMedia } from "../data/models";

import { activeAccountId, db } from "../data/db";

import { authState } from "../core/auth/session";

import {
  saveLocalPersonaMediaLibrary,
  saveLocalPersonaMediaPack,
} from "../core/account/private-vault";

import {
  isPersonaMediaLibrary,
  MAX_PERSONA_MEDIA_ITEMS,
  preparePersonaMedia,
} from "../core/media/persona-library";

import {
  BUILTIN_MEDIA_CHARACTERS,
  CONVERSATION_PET_MEDIA_PACK_ID,
  builtinMediaUrl,
  loadBuiltinMediaManifest,
  personaMediaPackChoice,
  personaMediaPackId,
  isBuiltinMediaPackId,
  type BuiltinMediaManifest,
} from "../core/media/builtin-packs";

import { useWorkspaceStore } from "../stores/workspace";
import {
  createMediaCharacterId,
  isCustomMediaCharacterId,
  isMediaCharacterId,
  MAX_MEDIA_CHARACTER_NAME,
  mediaCharacterName,
} from "../core/media/characters";

const props = defineProps<{
  persona: Persona;
  conversation?: Pick<Conversation, "id" | "kind" | "personaId" | "chatPetId">;
  kind: PersonaMedia["kind"];
  row?: boolean;
}>();

const store = useWorkspaceStore();

const preview = inject("stellatalk:swipe-preview", false);

const label = computed(() => (props.kind === "sticker" ? "表情包" : "图片库"));
const mediaNoun = computed(() => (props.kind === "sticker" ? "表情" : "图片"));

const items = computed(() =>
  (props.persona.mediaLibrary ?? []).filter((item) => item.kind === props.kind),
);

const savedPackId = computed(
  () => personaMediaPackChoice(props.persona, props.kind) ?? "",
);
const opened = ref(false);

const draft = ref<PersonaMedia[]>([]);

const packId = ref("");
const followsConversationPet = computed(
  () => packId.value === CONVERSATION_PET_MEDIA_PACK_ID,
);
const effectivePackId = computed(() =>
  personaMediaPackId(
    {
      ...props.persona,
      mediaPackIds: {
        ...props.persona.mediaPackIds,
        [props.kind]: packId.value || undefined,
      },
    },
    props.kind,
    props.conversation,
  ),
);

const manifest = ref<BuiltinMediaManifest>({ version: 1, packs: [] });

const loadingPacks = ref(false);
const catalogReady = ref(false);
const imageGeneration = ref(0);

const packError = ref("");

const input = ref<HTMLInputElement>();
const createMenu = ref<HTMLDetailsElement>();
const characterPanelId = useId();
const charactersExpanded = ref(false);
const characterGroup = ref("all");
const visibleBuiltinCharacters = computed(() =>
  BUILTIN_MEDIA_CHARACTERS.filter(
    (character) =>
      characterGroup.value === "all" ||
      character.gender === characterGroup.value,
  ),
);

const processing = ref(false);

const saving = ref(false);

const error = ref("");

const source = ref("all");

const query = ref("");

const category = ref("");
const viewCharacterId = computed(() => effectivePackId.value ?? "");
const bulkCharacterId = ref("");
const newCharacterName = ref("");
const createdCharacters = ref<string[]>([]);
const characterError = ref("");

const customCharacters = computed(() =>
  [
    ...new Set(
      [
        ...createdCharacters.value,
        ...draft.value.map((item) => item.characterId),
        ...(props.persona.mediaLibrary ?? [])
          .filter((item) => item.kind !== props.kind)
          .map((item) => item.characterId),
        ...Object.values(props.persona.mediaPackIds ?? {}),
        props.persona.mediaPackId,
        packId.value,
        bulkCharacterId.value,
      ].filter(isCustomMediaCharacterId),
    ),
  ].map((id) => ({ id, name: mediaCharacterName(id) })),
);
const characterOptions = computed(() => [
  ...customCharacters.value,
  ...BUILTIN_MEDIA_CHARACTERS,
]);

const libraryDirty = computed(
  () => JSON.stringify(draft.value) !== JSON.stringify(items.value),
);

const dirty = computed(
  () => libraryDirty.value || packId.value !== savedPackId.value,
);

const selectedPack = computed(() =>
  manifest.value.packs.find((pack) => pack.id === effectivePackId.value),
);

const packItems = computed(() =>
  (selectedPack.value?.items ?? []).filter((item) => item.kind === props.kind),
);

const selectedCharacter = computed(() =>
  BUILTIN_MEDIA_CHARACTERS.find((item) => item.id === effectivePackId.value),
);
const selectionLabel = computed(() =>
  followsConversationPet.value
    ? `跟随会话宠物${selectedCharacter.value ? ` · ${selectedCharacter.value.name}` : ""}`
    : effectivePackId.value
      ? mediaCharacterName(effectivePackId.value)
      : "通用素材",
);

const gallery = computed(() => [
  ...draft.value
    .map((item, index) => ({ ...item, source: "local", index }))
    .filter((item) => (item.characterId ?? "") === viewCharacterId.value),

  ...packItems.value.map((item) => ({
    ...item,
    id: `builtin:${effectivePackId.value}:${item.id}`,
    url: builtinMediaUrl(item.url),
    source: "builtin",
    characterId: effectivePackId.value,
    builtinPackId: effectivePackId.value,
    createdAt: item.createdAt ?? 0,
    index: -1,
  })),
]);

const categories = computed(() => [
  ...new Set(
    gallery.value
      .map((item) => item.category)
      .filter((value): value is string => !!value),
  ),
]);

const filtered = computed(() => {
  const text = query.value.trim().toLocaleLowerCase();

  return gallery.value.filter(
    (item) =>
      (source.value === "all" || source.value === item.source) &&
      (!category.value || item.category === category.value) &&
      (!text ||
        [
          item.name,
          mediaCharacterName(item.characterId),
          item.category,
          ...(item.tags ?? []),
        ]
          .join(" ")
          .toLocaleLowerCase()
          .includes(text)),
  );
});
const filteredLocalCount = computed(
  () => filtered.value.filter((item) => item.source === "local").length,
);

let generation = 0;

let alive = true;

let packRequest: AbortController | undefined;

let owner: ReturnType<typeof scope> | undefined;

function scope() {
  return {
    id: props.persona.id,
    createdAt: props.persona.createdAt,
    kind: props.kind,
    conversationId: props.conversation?.id,
    conversationKind: props.conversation?.kind,
    conversationPersonaId: props.conversation?.personaId,

    accountId: activeAccountId(),
    userId: authState.user?.id,
    status: authState.status,

    token: authState.accessToken,
    database: db.settings.db,
  };
}

function current(ticket: number) {
  const selected = scope();

  return (
    alive &&
    opened.value &&
    ticket === generation &&
    !!owner &&
    Object.entries(owner).every(
      ([key, value]) => selected[key as keyof typeof selected] === value,
    )
  );
}

function reset() {
  generation++;
  packRequest?.abort();
  packRequest = undefined;
  loadingPacks.value = false;

  opened.value = false;
  processing.value = false;
  saving.value = false;

  draft.value = [];
  createdCharacters.value = [];
  charactersExpanded.value = false;
  characterGroup.value = "all";
  newCharacterName.value = "";
  characterError.value = "";
  error.value = "";
  packError.value = "";
  owner = undefined;
}

async function readPacks(ticket: number, force = false) {
  packRequest?.abort();

  packRequest = new AbortController();

  loadingPacks.value = true;
  packError.value = "";

  try {
    const value = await loadBuiltinMediaManifest(packRequest.signal, { force });

    if (current(ticket)) {
      manifest.value = value;
      catalogReady.value = true;
      if (force) imageGeneration.value++;
    }
  } catch (cause) {
    if (current(ticket))
      packError.value =
        cause instanceof Error ? cause.message : "内置素材暂时无法读取。";
  } finally {
    if (current(ticket)) loadingPacks.value = false;
  }
}

function open() {
  if (preview) return;

  generation++;
  owner = scope();

  draft.value = items.value.map((item) => ({
    ...item,
    ...(item.tags ? { tags: [...item.tags] } : {}),
  }));

  packId.value = savedPackId.value;
  charactersExpanded.value = false;
  characterGroup.value = "all";
  createdCharacters.value = [];
  bulkCharacterId.value = viewCharacterId.value;
  newCharacterName.value = "";
  characterError.value = "";

  source.value = "all";
  query.value = "";
  category.value = "";

  error.value = "";
  opened.value = true;

  if (!catalogReady.value && isBuiltinMediaPackId(effectivePackId.value))
    void readPacks(generation);
}

function close() {
  if (!saving.value) reset();
}

function choosePack(id: string) {
  packId.value = id;
  charactersExpanded.value = false;
  query.value = "";
  source.value = "all";
  category.value = "";
  bulkCharacterId.value = viewCharacterId.value;
}

function createCharacter() {
  if (processing.value || saving.value) return;
  try {
    const id = createMediaCharacterId(newCharacterName.value);
    if (!createdCharacters.value.includes(id)) createdCharacters.value.push(id);
    choosePack(id);
    characterGroup.value = "all";
    newCharacterName.value = "";
    characterError.value = "";
    if (createMenu.value) createMenu.value.open = false;
  } catch (cause) {
    characterError.value =
      cause instanceof Error ? cause.message : "角色名称无效。";
  }
}

function assignCharacter(index: number, id: string) {
  const item = draft.value[index];
  if (
    !item ||
    processing.value ||
    saving.value ||
    (id && !isMediaCharacterId(id))
  )
    return;
  if (id) item.characterId = id;
  else delete item.characterId;
}

function assignFilteredCharacter() {
  const local = filtered.value.filter((item) => item.source === "local");
  for (const item of local) assignCharacter(item.index, bulkCharacterId.value);
}

watch(viewCharacterId, () => {
  if (
    opened.value &&
    !catalogReady.value &&
    !loadingPacks.value &&
    isBuiltinMediaPackId(effectivePackId.value)
  )
    void readPacks(generation);
  query.value = "";
  category.value = "";
});
watch(charactersExpanded, (value) => {
  if (value && opened.value && !catalogReady.value && !loadingPacks.value)
    void readPacks(generation);
});

function countFor(id: string) {
  return (
    draft.value.filter((item) => item.characterId === id).length +
    (manifest.value.packs
      .find((pack) => pack.id === id)
      ?.items.filter((item) => item.kind === props.kind).length ?? 0)
  );
}

function updateTags(index: number, event: Event) {
  const item = draft.value[index];

  if (!item) return;

  const tags = [
    ...new Set(
      (event.target as HTMLInputElement).value
        .split(/[,，;；\s]+/u)
        .map((tag) => tag.trim().slice(0, 40))
        .filter(Boolean),
    ),
  ].slice(0, 24);

  if (tags.length) item.tags = tags;
  else delete item.tags;
}

async function upload(event: Event) {
  const element = event.target as HTMLInputElement;

  const files = [...(element.files ?? [])];

  element.value = "";

  const ticket = generation;

  if (!files.length || processing.value || saving.value || !current(ticket))
    return;

  const other = (props.persona.mediaLibrary ?? []).filter(
    (item) => item.kind !== props.kind,
  );

  if (draft.value.length + files.length > MAX_PERSONA_MEDIA_ITEMS) {
    error.value = `本机${label.value}最多 ${MAX_PERSONA_MEDIA_ITEMS} 张，请先移除部分素材。`;
    return;
  }

  processing.value = true;
  error.value = "";
  const characterId = viewCharacterId.value;

  try {
    for (const file of files) {
      const item = await preparePersonaMedia(file, props.kind);
      if (characterId) item.characterId = characterId;

      if (!current(ticket)) return;

      if (!isPersonaMediaLibrary([...other, ...draft.value, item]))
        throw new Error("素材格式无效或超过本机容量限制。");

      draft.value.push(item);
    }

    source.value = "local";
    query.value = "";
    category.value = "";
  } catch (cause) {
    if (current(ticket))
      error.value =
        cause instanceof Error ? cause.message : "图片导入失败，请重试。";
  } finally {
    if (current(ticket)) processing.value = false;
  }
}

async function save() {
  const ticket = generation;

  if (!current(ticket) || !dirty.value || processing.value || saving.value)
    return;

  saving.value = true;
  error.value = "";

  try {
    if (libraryDirty.value)
      await saveLocalPersonaMediaLibrary(
        props.persona.id,
        props.kind,
        draft.value,
        () => current(ticket),
      );

    if (!current(ticket)) return;

    if (packId.value !== savedPackId.value)
      await saveLocalPersonaMediaPack(
        props.persona.id,
        packId.value || undefined,
        () => current(ticket),
        props.kind,
      );

    if (!current(ticket)) return;

    await store.refresh();

    if (!current(ticket)) return;

    store.notify(`${label.value}已保存到本机`, "success");

    reset();
  } catch (cause) {
    if (current(ticket))
      error.value =
        cause instanceof Error ? cause.message : "素材暂未保存，请重试。";
  } finally {
    if (current(ticket)) saving.value = false;
  }
}

watch(
  [
    () => props.persona.id,
    () => props.persona.createdAt,
    () => props.kind,
    () => props.conversation?.id,
    () => props.conversation?.kind,
    () => props.conversation?.personaId,

    () => authState.status,
    () => authState.user?.id,
    () => authState.accessToken,
  ],
  () => {
    reset();
    catalogReady.value = false;
    manifest.value = { version: 1, packs: [] };
  },
  { flush: "sync" },
);

onBeforeUnmount(() => {
  alive = false;
  reset();
});
</script>

<template>
  <button
    type="button"
    class="persona-media-entry"
    :class="{ 'is-row': row, 'info-row': row }"
    :disabled="preview"
    :aria-label="`管理${persona.name}的${label}`"
    @click="open"
  >
    <template v-if="row"
      ><Smile v-if="kind === 'sticker'" :size="20" /><Images
        v-else
        :size="20" /><span class="persona-media-row-label">{{ label }}</span
      ><ChevronRight :size="18"
    /></template>

    <template v-else>
      <span class="persona-media-icon"
        ><Smile v-if="kind === 'sticker'" :size="22" /><Images
          v-else
          :size="22"
      /></span>

      <span class="persona-media-entry-copy"
        ><strong>{{ label }}</strong
        ><small
          >{{
            items.length
              ? `${items.length} 张本机素材`
              : kind === "sticker"
                ? "聊天时自然表达心情"
                : "聊天发图与动态自动配图"
          }}{{
            savedPackId === CONVERSATION_PET_MEDIA_PACK_ID
              ? " · 跟随会话宠物"
              : savedPackId
                ? " · 已选角色包"
                : ""
          }}</small
        ></span
      >

      <ChevronRight :size="16" />
    </template>
  </button>

  <AppDialog
    v-if="opened"
    :title="`${persona.name}的${label}`"
    :dismissible="!saving"
    @close="close"
  >
    <div class="persona-media-editor" :aria-busy="processing || saving">
      <section class="persona-pack-section" aria-label="内置角色素材包">
        <div class="persona-media-section-title">
          <button
            type="button"
            class="persona-pack-toggle"
            aria-label="选择素材角色"
            :aria-expanded="charactersExpanded"
            :aria-controls="characterPanelId"
            :disabled="processing || saving"
            @click="charactersExpanded = !charactersExpanded"
          >
            <span
              v-if="selectedCharacter"
              class="persona-pack-sprite persona-pack-summary-sprite"
              :style="{
                backgroundImage: `url(${selectedCharacter.spriteUrl})`,
              }"
              aria-hidden="true"
            ></span>
            <span v-else class="persona-pack-summary-icon" aria-hidden="true">
              <PawPrint v-if="followsConversationPet" :size="20" />
              <UserRound v-else-if="effectivePackId" :size="20" />
              <Images v-else :size="20" />
            </span>
            <span class="persona-pack-summary-copy">
              <small>素材角色</small>
              <strong>{{ selectionLabel }}</strong>
            </span>
            <span class="persona-pack-summary-count"
              >{{ gallery.length }} 张</span
            >
            <ChevronDown :size="16" :class="{ expanded: charactersExpanded }" />
          </button>
          <button
            type="button"
            class="btn small icon"
            :disabled="loadingPacks || processing || saving"
            aria-label="刷新内置素材"
            title="刷新内置素材"
            @click="readPacks(generation, true)"
          >
            <RefreshCw :size="15" />
          </button>
        </div>

        <div
          v-show="charactersExpanded"
          :id="characterPanelId"
          class="persona-pack-picker"
        >
          <div
            class="persona-pack-modes"
            role="group"
            aria-label="素材角色模式"
          >
            <button
              class="persona-pack-card persona-pack-auto"
              :class="{ selected: followsConversationPet }"
              :aria-pressed="followsConversationPet"
              :disabled="processing || saving"
              type="button"
              @click="choosePack(CONVERSATION_PET_MEDIA_PACK_ID)"
            >
              <PawPrint :size="18" /><strong>跟随宠物</strong>
              <Check
                v-if="followsConversationPet"
                class="persona-pack-check"
                :size="15"
              />
            </button>
            <button
              class="persona-pack-card persona-pack-none"
              :class="{ selected: !packId }"
              :aria-pressed="!packId"
              :disabled="processing || saving"
              type="button"
              @click="choosePack('')"
            >
              <Images :size="18" /><strong>通用素材</strong>
              <Check v-if="!packId" class="persona-pack-check" :size="15" />
            </button>
          </div>

          <div
            class="persona-pack-groups"
            role="group"
            aria-label="素材角色分组"
          >
            <button
              v-for="group in [
                { id: 'all', name: '全部角色' },
                { id: 'female', name: '女性角色' },
                { id: 'male', name: '男性角色' },
                { id: 'custom', name: '自建角色' },
              ]"
              :key="group.id"
              type="button"
              :aria-pressed="characterGroup === group.id"
              :class="{ active: characterGroup === group.id }"
              :disabled="processing || saving"
              @click="characterGroup = group.id"
            >
              {{ group.name }}
            </button>
          </div>

          <div
            class="persona-pack-cards"
            role="group"
            aria-label="素材角色列表"
          >
            <button
              v-for="character in characterGroup === 'all' ||
              characterGroup === 'custom'
                ? customCharacters
                : []"
              :key="character.id"
              :data-character-id="character.id"
              class="persona-pack-card persona-pack-custom"
              :class="{ selected: packId === character.id }"
              :aria-pressed="packId === character.id"
              :disabled="processing || saving"
              type="button"
              @click="choosePack(character.id)"
            >
              <UserRound :size="24" /><strong>{{ character.name }}</strong>
              <small>
                {{
                  draft.filter((item) => item.characterId === character.id)
                    .length
                }}
                张</small
              >
              <Check
                v-if="packId === character.id"
                class="persona-pack-check"
                :size="15"
              />
            </button>

            <button
              v-for="character in visibleBuiltinCharacters"
              :key="character.id"
              :data-character-id="character.id"
              class="persona-pack-card"
              :class="{ selected: packId === character.id }"
              :aria-pressed="packId === character.id"
              :disabled="processing || saving"
              type="button"
              @click="choosePack(character.id)"
            >
              <span
                class="persona-pack-sprite"
                :style="{ backgroundImage: `url(${character.spriteUrl})` }"
                aria-hidden="true"
              ></span>

              <strong>{{ character.name }}</strong
              ><small
                >{{ countFor(character.id) }} 张{{
                  kind === "sticker" ? "表情" : "图片"
                }}</small
              ><Check
                v-if="packId === character.id"
                class="persona-pack-check"
                :size="15"
              />
            </button>
            <p
              v-if="characterGroup === 'custom' && !customCharacters.length"
              class="persona-pack-no-custom"
            >
              暂无自建角色
            </p>
          </div>

          <details ref="createMenu" class="persona-media-create">
            <summary><Plus :size="14" />新建角色</summary>
            <div class="persona-media-character-create">
              <input
                v-model="newCharacterName"
                :maxlength="MAX_MEDIA_CHARACTER_NAME"
                :disabled="processing || saving"
                placeholder="角色名称"
                aria-label="自定义角色名称"
                @keydown.enter.prevent="createCharacter"
              />
              <button
                class="btn small"
                type="button"
                :disabled="processing || saving || !newCharacterName.trim()"
                @click="createCharacter"
              >
                <Plus :size="14" />添加并选用
              </button>
            </div>
            <p v-if="characterError" class="persona-media-error" role="alert">
              {{ characterError }}
            </p>
          </details>
        </div>

        <p v-if="loadingPacks" class="persona-media-hint" role="status">
          正在加载…
        </p>

        <div v-else-if="packError" class="persona-pack-notice">
          <span>{{ packError }}</span
          ><button
            class="btn small"
            type="button"
            @click="readPacks(generation, true)"
          >
            重试
          </button>
        </div>
      </section>

      <div class="persona-media-toolbar">
        <div class="persona-media-sources" role="group" aria-label="素材来源">
          <button
            v-for="option in [
              { id: 'all', name: '全部' },
              { id: 'local', name: '本机' },
              { id: 'builtin', name: '内置' },
            ]"
            :key="option.id"
            type="button"
            :aria-pressed="source === option.id"
            :class="{ active: source === option.id }"
            @click="source = option.id"
          >
            {{ option.name }}
          </button>
        </div>

        <button
          type="button"
          class="btn small"
          :disabled="
            processing || saving || draft.length >= MAX_PERSONA_MEDIA_ITEMS
          "
          @click="input?.click()"
        >
          <ImagePlus :size="15" />{{
            processing ? "导入中…" : `导入${mediaNoun}`
          }}
        </button>
      </div>

      <input
        ref="input"
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        multiple
        hidden
        :aria-label="`${label}文件`"
        @change="upload"
      />

      <div class="persona-media-filters">
        <label class="persona-media-search"
          ><Search :size="15" /><input
            v-model="query"
            type="search"
            placeholder="搜索名称或标签"
            aria-label="搜索素材"
        /></label>

        <select
          v-if="categories.length"
          v-model="category"
          aria-label="素材分类"
        >
          <option value="">全部分类</option>
          <option v-for="item in categories" :key="item" :value="item">
            {{ item }}
          </option>
        </select>
      </div>

      <details v-if="filteredLocalCount" class="persona-media-bulk">
        <summary>
          批量移动 <span>{{ filteredLocalCount }} 张</span>
        </summary>
        <div class="persona-media-bulk-controls">
          <select
            v-model="bulkCharacterId"
            :disabled="processing || saving"
            aria-label="批量素材所属角色"
          >
            <option value="">通用素材</option>
            <option
              v-for="character in characterOptions"
              :key="character.id"
              :value="character.id"
            >
              {{ character.name }}
            </option>
          </select>
          <button
            class="btn small"
            type="button"
            :disabled="processing || saving"
            @click="assignFilteredCharacter"
          >
            移动
          </button>
        </div>
      </details>

      <div v-if="filtered.length" class="persona-media-grid">
        <div
          v-for="item in filtered"
          :key="`${item.source}:${item.id}`"
          class="persona-media-tile"
        >
          <CachedMediaImage
            v-if="item.source === 'builtin'"
            :key="imageGeneration"
            :item="item"
          />
          <img v-else :src="item.url" :alt="item.name" loading="lazy" />

          <span class="persona-media-source">{{
            item.source === "local" ? "本机" : "内置"
          }}</span>

          <template v-if="item.source === 'local'">
            <input
              v-model="draft[item.index]!.name"
              class="persona-media-local-name"
              maxlength="100"
              :disabled="processing || saving"
              :aria-label="`${label}第${item.index + 1}项名称`"
              placeholder="素材名称"
            />
            <details class="persona-media-item-details">
              <summary>编辑</summary>
              <div class="persona-media-item-fields">
                <select
                  :value="item.characterId ?? ''"
                  :disabled="processing || saving"
                  :aria-label="`${label}第${item.index + 1}项所属角色`"
                  @change="
                    assignCharacter(
                      item.index,
                      ($event.target as HTMLSelectElement).value,
                    )
                  "
                >
                  <option value="">通用素材</option>
                  <option
                    v-for="character in characterOptions"
                    :key="character.id"
                    :value="character.id"
                  >
                    {{ character.name }}
                  </option>
                </select>

                <input
                  :value="(item.tags ?? []).join('，')"
                  :disabled="processing || saving"
                  :aria-label="`${label}第${item.index + 1}项标签`"
                  placeholder="标签，用逗号分隔"
                  @change="updateTags(item.index, $event)"
                />
              </div>
            </details>

            <button
              type="button"
              class="persona-media-remove"
              :disabled="processing || saving"
              :aria-label="`移除${item.name}`"
              @click="draft.splice(item.index, 1)"
            >
              <Trash2 :size="15" />
            </button>
          </template>

          <template v-else
            ><strong class="persona-media-name">{{ item.name }}</strong
            ><small class="persona-media-tags">{{
              [item.category, ...(item.tags ?? [])].filter(Boolean).join(" · ")
            }}</small></template
          >
        </div>
      </div>

      <div v-else class="persona-media-empty">
        <Smile v-if="kind === 'sticker'" :size="32" /><Images
          v-else
          :size="32"
        />
        <p>
          {{ query || category ? "没有匹配素材" : `暂无${mediaNoun}` }}
        </p>
      </div>

      <small v-if="draft.length" class="persona-media-hint"
        >本机 {{ draft.length }}/{{ MAX_PERSONA_MEDIA_ITEMS }}</small
      >

      <p v-if="error" class="persona-media-error" role="alert">{{ error }}</p>
    </div>

    <template #footer
      ><button class="btn" :disabled="saving" @click="close">取消</button
      ><button
        class="btn primary"
        :disabled="!dirty || processing || saving"
        @click="save"
      >
        {{ saving ? "正在保存…" : "保存素材" }}
      </button></template
    >
  </AppDialog>
</template>

<style scoped>
.persona-media-entry {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
  width: 100%;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
  color: var(--ink);
  text-align: left;
}

.persona-media-icon {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: var(--soft);
  color: var(--accent);
}

.persona-media-entry-copy {
  display: grid;
  gap: 5px;
  flex: 1;
  min-width: 0;
}

.persona-media-entry-copy strong {
  font-size: 14px;
  font-weight: 600;
}

.persona-media-entry-copy small {
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.persona-media-entry > svg {
  flex-shrink: 0;
  color: var(--muted);
}

.persona-media-entry.is-row {
  gap: 13px;
  min-height: 58px;
  padding: 15px 18px;
  border: 0;
  border-radius: 0;
  background: transparent;
  font-size: 14px;
  font-weight: 400;
}

.persona-media-entry.is-row + .persona-media-entry.is-row {
  border-top: 1px solid var(--line);
}

.persona-media-entry.is-row > svg:first-child {
  color: var(--ink);
}

.persona-media-entry.is-row:hover {
  background: var(--surface-hover);
}

.persona-media-entry.is-row:disabled {
  color: var(--muted);
  opacity: 0.55;
}

.persona-media-row-label {
  flex: 1;
}

.persona-media-editor {
  display: grid;
  gap: 14px;
  min-width: 0;
}

.persona-pack-section {
  display: grid;
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: 14px;
  background: var(--panel);
}

.persona-media-section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  padding: 6px 7px 6px 10px;
}

.persona-media-section-title > .persona-pack-toggle {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 9px;
  min-width: 0;
  min-height: 48px;
  padding: 0;
  border: 0;
  color: var(--ink);
  background: transparent;
  text-align: left;
}

.persona-pack-summary-copy {
  display: grid;
  flex: 1;
  gap: 4px;
  min-width: 0;
}

.persona-pack-summary-copy small {
  color: var(--muted);
  font-size: 11px;
}

.persona-pack-summary-copy strong {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow-wrap: anywhere;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.45;
}

.persona-pack-summary-count {
  flex-shrink: 0;
  color: var(--muted);
  font-size: 10px;
  white-space: nowrap;
}

.persona-pack-summary-icon {
  display: grid;
  flex-shrink: 0;
  place-items: center;
  width: 34px;
  height: 40px;
  color: var(--accent);
}

.persona-pack-toggle > svg {
  flex-shrink: 0;
  color: var(--muted);
}

.persona-pack-toggle > svg.expanded {
  transform: rotate(180deg);
}

.persona-media-section-title > button {
  flex-shrink: 0;
}

.persona-media-section-title > .btn {
  min-width: 40px;
  min-height: 44px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--muted);
}

.persona-pack-picker {
  display: grid;
  gap: 10px;
  min-width: 0;
  padding: 10px;
  border-top: 1px solid var(--line);
}

.persona-pack-modes {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.persona-pack-groups {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: var(--soft);
}

.persona-pack-groups button {
  min-width: 0;
  min-height: 34px;
  padding: 5px 2px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  white-space: nowrap;
}

.persona-pack-groups .active {
  color: var(--accent);
  background: var(--panel);
}

.persona-pack-cards {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  max-height: 288px;
  min-width: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding: 2px;
}

.persona-pack-card {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 0;
  min-height: 84px;
  padding: 8px 5px;
  border: 1px solid var(--line);
  border-radius: 12px;
  background: var(--panel);
  color: var(--ink);
}

.persona-pack-card.selected {
  border-color: var(--accent);
  background: var(--soft);
}

.persona-pack-card strong {
  max-width: 100%;
  font-size: 12px;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.persona-pack-card small {
  color: var(--muted);
  font-size: 10px;
}

.persona-pack-sprite {
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  background-repeat: no-repeat;
  /* Base atlases are 1536x768 (4 columns x 2 rows); 400% 300% stretched them vertically. */
  background-size: 400% 200%;
  background-position: left bottom;
}

.persona-pack-summary-sprite {
  width: 34px;
  height: 34px;
}

.persona-pack-modes .persona-pack-card {
  flex-direction: row;
  gap: 6px;
  min-height: 44px;
  padding: 7px 16px 7px 7px;
}

.persona-pack-none > svg:not(.persona-pack-check),
.persona-pack-auto > svg:not(.persona-pack-check),
.persona-pack-custom > svg:not(.persona-pack-check) {
  color: var(--muted);
}

.persona-pack-custom > svg:not(.persona-pack-check) {
  margin: 7px 0;
}

.persona-pack-no-custom {
  grid-column: 1 / -1;
  margin: 0;
  padding: 18px 8px;
  color: var(--muted);
  font-size: 12px;
  text-align: center;
}

.persona-pack-check {
  position: absolute;
  top: 6px;
  right: 6px;
  color: var(--accent);
}

.persona-pack-notice {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  font-size: 11px;
  padding: 0 10px 10px;
}

.persona-pack-notice > span {
  flex: 1;
}

.persona-media-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.persona-media-toolbar .btn {
  flex-shrink: 0;
  min-height: 42px;
  padding: 8px 11px;
  font-size: 12px;
}

.persona-media-character-create,
.persona-media-bulk-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
}

.persona-media-character-create input {
  flex: 1;
  min-width: 100px;
  width: 0;
}

.persona-media-create,
.persona-media-bulk,
.persona-media-item-details {
  min-width: 0;
  color: var(--muted);
  font-size: 11px;
}

.persona-media-create > summary {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 38px;
  padding: 8px;
  border: 1px dashed var(--line);
  border-radius: 9px;
  color: var(--accent);
  list-style: none;
  font-size: 12px;
}

.persona-media-create > summary::-webkit-details-marker {
  display: none;
}

.persona-media-editor summary {
  cursor: pointer;
  padding: 3px 0;
}

.persona-media-editor summary svg {
  vertical-align: middle;
}

.persona-media-character-create,
.persona-media-bulk-controls,
.persona-media-item-fields {
  margin-top: 8px;
}

.persona-media-item-fields {
  display: grid;
  gap: 7px;
}

.persona-media-character-create input,
.persona-media-bulk select {
  max-width: 100%;
  min-width: 0;
  padding: 7px;
  border: 1px solid var(--line);
  border-radius: 7px;
  font-size: 12px;
  background: var(--panel);
  color: var(--ink);
}

.persona-media-bulk select {
  flex: 1;
}

.persona-media-bulk summary span {
  margin-left: 5px;
}

.persona-media-filters {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.persona-media-sources {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 2px;
  min-width: 0;
  max-width: 270px;
  padding: 3px;
  border-radius: 10px;
  background: var(--soft);
}

.persona-media-sources button {
  min-width: 0;
  min-height: 36px;
  padding: 6px;
  border: 0;
  border-radius: 7px;
  color: var(--muted);
  background: transparent;
  font-size: 12px;
}

.persona-media-sources .active {
  background: var(--panel);
  color: var(--accent);
}

.persona-media-search {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 6px;
  min-width: 0;
  min-height: 42px;
  padding: 9px 11px;
  border: 1px solid var(--line);
  border-radius: 9px;
  color: var(--muted);
}

.persona-media-search:focus-within {
  border-color: var(--accent);
}

.persona-media-search > svg {
  flex-shrink: 0;
}

.persona-media-search input {
  min-width: 0;
  width: 100%;
  padding: 0;
  border: 0;
  outline: 0;
  font-size: 12px;
  background: transparent;
  color: var(--ink);
}

.persona-media-filters select {
  flex: 0 1 118px;
  max-width: 42%;
  min-width: 0;
  min-height: 42px;
  padding: 7px;
  border: 1px solid var(--line);
  border-radius: 9px;
  background: var(--panel);
  color: var(--ink);
  font-size: 12px;
}

.persona-media-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(120px, 1fr));
  gap: 12px;
  align-items: start;
}

.persona-media-tile {
  position: relative;
  display: grid;
  gap: 7px;
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 12px;
}

.persona-media-tile img {
  display: block;
  width: 100%;
  height: 112px;
  object-fit: contain;
  border-radius: 8px;
  background: var(--soft);
}

.persona-media-tile input,
.persona-media-tile select {
  width: 100%;
  min-width: 0;
  padding: 7px;
  border: 1px solid var(--line);
  border-radius: 7px;
  font-size: 12px;
  background: var(--panel);
  color: var(--ink);
}

.persona-media-tile .persona-media-local-name {
  padding: 3px 0;
  border-color: transparent;
  border-radius: 3px;
  background: transparent;
}

.persona-media-source {
  position: absolute;
  top: 12px;
  left: 12px;
  max-width: calc(100% - 56px);
  padding: 3px 5px;
  border-radius: 5px;
  color: var(--ink);
  background: var(--panel);
  font-size: 10px;
  opacity: 0.9;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.persona-media-name {
  font-size: 12px;
  line-height: 1.5;
  font-weight: 500;
  overflow-wrap: anywhere;
}

.persona-media-tags {
  color: var(--muted);
  font-size: 10px;
  line-height: 1.6;
  overflow-wrap: anywhere;
}

.persona-media-remove {
  position: absolute;
  top: 11px;
  right: 11px;
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 50%;
  color: var(--ink);
  background: var(--panel);
}

.persona-media-empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  align-content: center;
  min-height: 146px;
  padding: 24px 15px;
  color: var(--muted);
  text-align: center;
  font-size: 12px;
}

.persona-media-empty p {
  margin: 0;
}

.persona-pack-section > .persona-media-hint {
  padding: 0 10px 10px;
}

.persona-media-hint {
  margin: 0;
  font-size: 11px;
  color: var(--muted);
  line-height: 1.7;
}

.persona-pack-toggle:focus-visible,
.persona-pack-card:focus-visible,
.persona-pack-groups button:focus-visible,
.persona-media-sources button:focus-visible,
.persona-media-create > summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}

@media (min-width: 480px) {
  .persona-pack-cards {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}

.persona-media-error {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}

@media (max-width: 360px) {
  .persona-pack-cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .persona-media-entry {
    padding: 12px;
    gap: 8px;
  }
  .persona-media-icon {
    width: 32px;
    height: 32px;
  }
  .persona-media-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 9px;
  }
}
</style>
