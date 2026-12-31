<script setup lang="ts">
import { Capacitor } from "@capacitor/core";
import { Keyboard } from "@capacitor/keyboard";
import { computed, inject, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { RouterView, routeLocationKey, routerKey } from "vue-router";
import {
  Camera,
  ImagePlus,
  LoaderCircle,
  Smile,
  Heart,
  Download,
  X,
} from "lucide-vue-next";
import MessageMedia from "./MessageMedia.vue";
import SystemStickersView from "../views/chat/stickers/SystemStickersView.vue";
import MyStickersView from "../views/chat/stickers/MyStickersView.vue";
import StickerPacksView from "../views/chat/stickers/StickerPacksView.vue";
import { repository } from "../data/repositories";
import {
  uid,
  type MessageAttachment,
  type Persona,
  type PersonaMedia,
  type Sticker,
} from "../data/models";
import { activeAccountId, db, type StellaDatabase } from "../data/db";
import { authState } from "../core/auth/session";
import {
  isPersonaMediaLibrary,
  personaMediaImage,
  preparePersonaMedia,
} from "../core/media/persona-library";
import { saveCloudPersonaMediaLibrary } from "../core/account/private-vault";
import { personaMediaPackId } from "../core/media/pack-selection";
import {
  prepareImageAttachment,
  blobDataUrl,
  releaseAttachmentMedia,
  retainAttachmentMedia,
} from "../core/media/attachments";
import {
  sharedDraftRevision,
  takeSharedDraft,
} from "../core/media/shared-draft";

const props = defineProps<{
  modelValue: MessageAttachment[];
  conversationId: string;
  disabled: boolean;
  persona?: Persona;
}>();
const emit = defineEmits<{
  "update:modelValue": [MessageAttachment[]];
  error: [string];
  emoji: [string];
  busy: [boolean];
  libraryChanged: [];
}>();
const imageInput = ref<HTMLInputElement>();
const sharedMedia = computed(() => props.persona?.mediaLibrary ?? []);
const cameraInput = ref<HTMLInputElement>();
const stickerInput = ref<HTMLInputElement>();
const router = inject(routerKey, undefined);
const route = inject(routeLocationKey, undefined);
type StickerSection = "system" | "mine" | "packs";
const standaloneSection = ref<StickerSection>();
const lastSection = ref<StickerSection>("system");
const panelSection = computed<StickerSection | undefined>(() => {
  const section = route?.meta?.stickerPanel;
  return section === "system" || section === "mine" || section === "packs"
    ? section
    : router
      ? undefined
      : standaloneSection.value;
});
const opened = computed(() => !!panelSection.value);
const stickerPanel = ref<HTMLElement>();
const keyboardSpacer = ref(0);
const availablePanelHeight = ref<number>();
let openingViewport = 0;
let panelOpeningTimeout: ReturnType<typeof setTimeout> | undefined;
let keyboardSettlingTimeout: ReturnType<typeof setTimeout> | undefined;
let keyboardHandoff: ReturnType<typeof setTimeout> | undefined;
let handoffViewport = 0;
let handoffPanel = 0;
const viewportHeight = () =>
  Math.min(
    window.innerHeight,
    window.visualViewport?.height || window.innerHeight,
  );

function finishKeyboardHandoff() {
  if (keyboardHandoff !== undefined) clearTimeout(keyboardHandoff);
  keyboardHandoff = undefined;
  keyboardSpacer.value = 0;
}
function updateKeyboardHandoff(event: Event) {
  const keyboard = (event as CustomEvent<{ height: number; open: boolean }>)
    .detail;
  const height = keyboard?.height ?? viewportHeight();
  if (availablePanelHeight.value !== undefined) {
    availablePanelHeight.value = Math.max(0, height - openingViewport);
    clearTimeout(keyboardSettlingTimeout);
    if (keyboard?.open === false && availablePanelHeight.value > 0)
      keyboardSettlingTimeout = setTimeout(finishPanelOpening, 100);
  }
  if (keyboardHandoff === undefined) return;
  keyboardSpacer.value = Math.max(
    0,
    handoffPanel - Math.max(0, handoffViewport - height),
  );
  if (!keyboardSpacer.value) finishKeyboardHandoff();
}
function finishPanelOpening() {
  clearTimeout(panelOpeningTimeout);
  clearTimeout(keyboardSettlingTimeout);
  availablePanelHeight.value = undefined;
}
function focusComposer() {
  if (!opened.value) return;
  if (
    stickerPanel.value &&
    availablePanelHeight.value === undefined &&
    window.matchMedia?.("(max-width: 760px) and (pointer: coarse)")?.matches &&
    document.documentElement.dataset.keyboard !== "open"
  ) {
    finishKeyboardHandoff();
    const panel = stickerPanel.value;
    const style = getComputedStyle(panel);
    handoffViewport = viewportHeight();
    handoffPanel =
      panel.offsetHeight +
      parseFloat(style.marginTop) +
      parseFloat(style.marginBottom);
    keyboardSpacer.value = handoffPanel;
    // A physical keyboard or a dismissed IME may never change the viewport.
    keyboardHandoff = setTimeout(finishKeyboardHandoff, 450);
  }
  void closeLibrary();
}
const importing = ref(false);
const library = ref<
  { sticker: Sticker; attachment: MessageAttachment; sourceUrl?: string }[]
>([]);
const notice = ref("");
const owner = `media-composer:${uid()}`;
const retained = new Map<StellaDatabase, Set<string>>();
const panelProps = computed(() =>
  panelSection.value === "mine"
    ? {
        library: library.value,
        disabled: props.disabled,
        importing: importing.value,
        notice: notice.value,
        sharedMedia: sharedMedia.value,
        canShare: !!props.persona,
      }
    : { disabled: props.disabled },
);
let active = true;
function captureMediaScope() {
  const conversation = props.conversationId;
  const account = activeAccountId();
  const token = authState.accessToken;
  const database = db.media.db as StellaDatabase;
  const persona = props.persona && {
    id: props.persona.id,
    createdAt: props.persona.createdAt,
  };
  const current = () =>
    active &&
    conversation === props.conversationId &&
    account === activeAccountId() &&
    token === authState.accessToken &&
    database === db.media.db &&
    persona?.id === props.persona?.id &&
    persona?.createdAt === props.persona?.createdAt;
  return { database, persona, current };
}
type MediaScope = ReturnType<typeof captureMediaScope>;
let operation = 0;
function beginMediaOperation() {
  const scope = captureMediaScope();
  const id = ++operation;
  importing.value = true;
  return { ...scope, current: () => id === operation && scope.current() };
}
function retain(attachments: MessageAttachment[]) {
  retainAttachmentMedia(owner, attachments);
  for (const attachment of attachments)
    rememberMedia(attachment.id, db.media.db as StellaDatabase);
}
function rememberMedia(id: string, database: StellaDatabase) {
  const ids = retained.get(database) ?? new Set<string>();
  ids.add(id);
  retained.set(database, ids);
}
watch(
  () => props.modelValue,
  (attachments) => {
    const previous = [...retained].map(([database, ids]) => ({
      database,
      ids: [...ids],
    }));
    retain(attachments);
    for (const entry of previous)
      if (entry.ids.length)
        void repository.cleanupMedia(entry.ids, entry.database).catch(() => {});
  },
  { immediate: true, deep: true, flush: "sync" },
);
watch(importing, (value) => emit("busy", value), { flush: "sync" });
function update(attachments: MessageAttachment[]) {
  retain(attachments);
  emit("update:modelValue", attachments);
}
function acceptShared() {
  if (props.disabled || importing.value) return;
  const attachments = takeSharedDraft(
    props.conversationId,
    4 - props.modelValue.length,
  );
  if (!attachments.length) return;
  update([
    ...new Map(
      [...props.modelValue, ...attachments].map((attachment) => [
        attachment.id,
        attachment,
      ]),
    ).values(),
  ]);
}
watch(sharedDraftRevision, acceptShared);
watch(importing, acceptShared);
watch(
  () => props.disabled,
  (disabled) => {
    if (!disabled) acceptShared();
  },
);
watch(() => props.modelValue.length, acceptShared);
onMounted(acceptShared);
let libraryLoad = 0;
let loadedLibraryScope: MediaScope | undefined;
function localLibraryIsCurrent() {
  if (loadedLibraryScope?.current()) return true;
  notice.value = "账号或会话已切换，请重新打开表情库。";
  return false;
}
async function loadLibrary(scope = captureMediaScope()) {
  const load = ++libraryLoad;
  const current = () => load === libraryLoad && scope.current();
  const stickers = await repository.stickers();
  if (!current()) return;
  const result: typeof library.value = [];
  for (const sticker of stickers) {
    if (!current()) return;
    const media = await repository.getMedia(sticker.mediaId);
    if (!current()) return;
    if (media)
      result.push({
        sticker,
        sourceUrl: sharedMedia.value.some((item) => item.kind === "sticker")
          ? await blobDataUrl(media.blob).catch(() => undefined)
          : undefined,
        attachment: {
          id: media.id,
          kind: "sticker",
          name: sticker.name,
          mimeType: media.mimeType,
          size: media.size,
          ...(media.width ? { width: media.width, height: media.height } : {}),
        },
      });
  }
  if (current()) {
    loadedLibraryScope = captureMediaScope();
    library.value = result;
  }
}
watch(sharedMedia, () => {
  if (panelSection.value !== "mine") return;
  const scope = captureMediaScope();
  void loadLibrary(scope).catch(() => {
    if (scope.current()) notice.value = "表情库读取失败，请稍后重试。";
  });
});
watch(
  [
    () => props.conversationId,
    () => props.persona?.id,
    () => props.persona?.createdAt,
    () => authState.accessToken,
  ],
  () => {
    operation++;
    importing.value = false;
    notice.value = "";
    library.value = [];
    if (panelSection.value === "mine") {
      const scope = captureMediaScope();
      void loadLibrary(scope).catch(() => {
        if (scope.current()) notice.value = "表情库读取失败，请稍后重试。";
      });
    }
  },
  { flush: "sync" },
);
async function openLibrary(section: StickerSection = lastSection.value) {
  if (
    props.disabled ||
    importing.value ||
    availablePanelHeight.value !== undefined
  )
    return;
  const scope = captureMediaScope();
  if (!scope.current()) return;
  const focused = document.activeElement;
  const fromKeyboard =
    !opened.value &&
    window.matchMedia?.("(max-width: 760px)")?.matches &&
    document.documentElement.dataset.keyboard === "open";
  if (fromKeyboard) {
    // Let the panel use only the space the IME has handed back so far.
    openingViewport =
      parseFloat(
        document.documentElement.style.getPropertyValue("--app-height"),
      ) || viewportHeight();
    availablePanelHeight.value = 0;
  } else if (focused instanceof HTMLElement) focused.blur();
  lastSection.value = section;
  try {
    if (router) {
      const target = `/chats/${encodeURIComponent(props.conversationId)}/stickers/${section}`;
      await (opened.value ? router.replace(target) : router.push(target));
    } else standaloneSection.value = section;
  } finally {
    if (fromKeyboard && (!opened.value || !scope.current()))
      finishPanelOpening();
  }
  if (!fromKeyboard || availablePanelHeight.value === undefined) return;
  if (focused instanceof HTMLElement && document.activeElement === focused)
    focused.blur();
  if (Capacitor.isNativePlatform()) void Keyboard.hide().catch(() => {});
  // A floating keyboard or missing viewport events must not leave it clipped.
  panelOpeningTimeout = setTimeout(finishPanelOpening, 550);
}
async function closeLibrary() {
  if (!opened.value) return;
  if (router) {
    const target = `/chats/${encodeURIComponent(props.conversationId)}`;
    if (router.options.history.state.back === target) router.back();
    else await router.replace(target);
  } else standaloneSection.value = undefined;
}
function toggleLibrary() {
  if (opened.value) void closeLibrary();
  else void openLibrary(lastSection.value);
}
function openImages() {
  if (props.disabled || importing.value || props.modelValue.length >= 4) return;
  void closeLibrary();
  imageInput.value?.click();
}
function openCamera() {
  if (props.disabled || importing.value || props.modelValue.length >= 4) return;
  void closeLibrary();
  if (document.activeElement instanceof HTMLElement)
    document.activeElement.blur();
  cameraInput.value?.click();
}
watch(
  panelSection,
  async (section) => {
    if (!section) {
      finishPanelOpening();
      return;
    }
    lastSection.value = section;
    notice.value = "";
    if (section !== "mine") return;
    const scope = captureMediaScope();
    try {
      await loadLibrary(scope);
    } catch {
      if (scope.current()) notice.value = "表情库读取失败，请稍后重试。";
    }
  },
  { immediate: true },
);
function onPanelKeydown(event: KeyboardEvent) {
  if (event.key !== "Escape" || !opened.value || event.defaultPrevented) return;
  event.preventDefault();
  void closeLibrary();
}
onMounted(() => {
  document.addEventListener("keydown", onPanelKeydown);
  window.addEventListener("stellatalk:keyboard", updateKeyboardHandoff);
});
async function selectFiles(event: Event, kind: "image" | "sticker") {
  const input = event.target as HTMLInputElement;
  const files = [...(input.files ?? [])];
  input.value = "";
  if (!files.length || importing.value || props.disabled) return;
  if (kind === "image" && props.modelValue.length + files.length > 4) {
    emit("error", "每条消息最多添加 4 张图片或表情。");
    return;
  }
  if (files.length > 50) {
    notice.value = "每次最多导入 50 个表情文件。";
    return;
  }
  const scope = beginMediaOperation();
  const importOwner = `${owner}:import:${uid()}`;
  notice.value = "";
  let succeeded = 0;
  const sharedImports: { file: File; sticker: Sticker }[] = [];
  const failures: string[] = [];
  for (const file of files) {
    if (!scope.current()) break;
    let attachment: MessageAttachment | undefined;
    try {
      attachment = await prepareImageAttachment(file, kind, {
        current: scope.current,
      });
      rememberMedia(attachment.id, scope.database);
      if (!scope.current()) {
        await repository.cleanupMedia([attachment.id], scope.database);
        break;
      }
      retainAttachmentMedia(importOwner, [attachment]);
      if (kind === "sticker") {
        const sticker = await repository.addSticker(
          attachment,
          file.name.replace(/\.[^.]+$/, "").slice(0, 100) || "表情",
          scope,
        );
        if (!scope.current()) break;
        sharedImports.push({ file, sticker });
      } else if (
        !props.modelValue.some((existing) => existing.id === attachment!.id)
      )
        update([...props.modelValue, attachment]);
      succeeded++;
    } catch (cause) {
      failures.push(
        `${file.name}：${cause instanceof Error ? cause.message : "导入失败"}`,
      );
      if (attachment)
        await repository
          .cleanupMedia([attachment.id], scope.database)
          .catch(() => {});
    } finally {
      releaseAttachmentMedia(importOwner);
      if (attachment)
        void repository
          .cleanupMedia([attachment.id], scope.database)
          .catch(() => {});
    }
  }
  if (!scope.current()) return;
  if (kind === "sticker") {
    let sharedFailure = "";
    try {
      await shareImportedStickers(sharedImports, scope);
    } catch (cause) {
      sharedFailure = `本机表情已保留，共享给伙伴失败：${cause instanceof Error ? cause.message : "请稍后重试。"}`;
    }
    if (!scope.current()) return;
    await loadLibrary(scope).catch(() => {});
    if (!scope.current()) return;
    notice.value = `已导入 ${succeeded} 个表情。${sharedFailure ? " " + sharedFailure : ""}${failures.length ? " " + failures[0] : ""}`;
  } else if (failures.length) emit("error", failures[0]!);
  if (scope.current()) {
    importing.value = false;
  }
}
function choose(attachment: MessageAttachment, stickerId: string) {
  if (props.disabled || importing.value || !localLibraryIsCurrent()) return;
  const scope = captureMediaScope();
  if (props.modelValue.some((existing) => existing.id === attachment.id)) {
    notice.value = "这个表情已经在待发送附件中。";
    return;
  }
  if (props.modelValue.length >= 4) {
    notice.value = "每条消息最多添加 4 张图片或表情。";
    return;
  }
  update([...props.modelValue, { ...attachment }]);
  void repository.touchSticker(stickerId, scope).catch(() => {});
}
async function chooseShared(item: PersonaMedia) {
  if (props.disabled || importing.value || props.modelValue.length >= 4) return;
  const { current, database } = beginMediaOperation();
  let attachment: MessageAttachment | undefined;
  try {
    if (
      !sharedMedia.value.some(
        (entry) => entry.id === item.id && entry.url === item.url,
      ) ||
      !isPersonaMediaLibrary([item])
    )
      return;
    const image = personaMediaImage(item);
    const bytes = Uint8Array.from(atob(image.data), (char) =>
      char.charCodeAt(0),
    );
    attachment = await prepareImageAttachment(
      new File([bytes], item.name, { type: image.mimeType }),
      item.kind,
      { current },
    );
    if (!current()) return;
    if (props.modelValue.some((entry) => entry.id === attachment!.id)) {
      notice.value = "该素材已在待发送附件中。";
      return;
    }
    update([...props.modelValue, { ...attachment, name: item.name }]);
    rememberMedia(attachment.id, database);
  } catch (cause) {
    if (current())
      notice.value =
        cause instanceof Error ? cause.message : "共享素材读取失败，请重试。";
  } finally {
    if (attachment)
      void repository.cleanupMedia([attachment.id], database).catch(() => {});
    if (current()) importing.value = false;
  }
}
async function shareImportedStickers(
  files: { file: File; sticker: Sticker }[],
  scope: MediaScope,
) {
  const { persona: selected, current, database } = scope;
  if (!selected || !files.length || !current()) return;
  const imported: PersonaMedia[] = [];
  for (const { file, sticker } of files) {
    const media = await database.media.get(sticker.mediaId);
    if (!current()) return;
    if (!media) throw new Error("本机表情文件不存在，请重新导入。");
    const normalizedFile = new File([media.blob], file.name, {
      type: media.mimeType,
    });
    const item: PersonaMedia = {
      id: `local-sticker:${sticker.id}`,
      kind: "sticker",
      name: sticker.name,
      url: await blobDataUrl(normalizedFile),
      createdAt: sticker.createdAt,
    };
    if (!current()) return;
    const prepared = isPersonaMediaLibrary([item])
      ? item
      : {
          ...(await preparePersonaMedia(normalizedFile, "sticker")),
          id: item.id,
          name: item.name,
          createdAt: item.createdAt,
        };
    if (!current()) return;
    imported.push(prepared);
  }
  const latest = await database.personas.get(selected.id);
  if (!current()) return;
  if (!latest || latest.createdAt !== selected.createdAt)
    throw new Error("此伙伴已被删除或替换，请重新打开会话。");
  const conversation = await database.conversations.get(props.conversationId);
  if (!current()) return;
  const characterId = personaMediaPackId(latest, "sticker", conversation);
  const stickers = (latest.mediaLibrary ?? []).filter(
    (item) => item.kind === "sticker",
  );
  for (const item of imported)
    if (
      !stickers.some(
        (existing) => existing.url === item.url || existing.id === item.id,
      )
    )
      stickers.push({ ...item, ...(characterId ? { characterId } : {}) });
  if (
    stickers.length ===
    (latest.mediaLibrary ?? []).filter((item) => item.kind === "sticker").length
  )
    return;
  await saveCloudPersonaMediaLibrary(latest.id, "sticker", stickers, current);
  if (current()) emit("libraryChanged");
}
async function shareSticker(id: string) {
  if (
    props.disabled ||
    importing.value ||
    !props.persona ||
    !localLibraryIsCurrent()
  )
    return;
  const item = library.value.find((entry) => entry.sticker.id === id);
  if (!item) return;
  const scope = beginMediaOperation();
  notice.value = "";
  try {
    const media = await scope.database.media.get(item.sticker.mediaId);
    if (!scope.current()) return;
    if (!media) throw new Error("本机表情文件不存在，请重新导入。");
    const file = new File([media.blob], item.sticker.name, {
      type: media.mimeType,
    });
    await shareImportedStickers([{ file, sticker: item.sticker }], scope);
    if (scope.current()) notice.value = "已加入伙伴共享表情库。";
  } catch (cause) {
    if (scope.current())
      notice.value = `本机表情已保留，共享给伙伴失败：${cause instanceof Error ? cause.message : "请稍后重试。"}`;
  } finally {
    if (scope.current()) importing.value = false;
  }
}
async function removeSticker(id: string) {
  if (props.disabled || importing.value || !localLibraryIsCurrent()) return;
  const scope = captureMediaScope();
  try {
    await repository.removeSticker(id, scope);
    if (scope.current()) await loadLibrary(scope);
  } catch {
    if (scope.current()) notice.value = "移除表情失败，请重试。";
  }
}
function remove(index: number) {
  update(props.modelValue.filter((_, item) => item !== index));
}
onBeforeUnmount(() => {
  active = false;
  document.removeEventListener("keydown", onPanelKeydown);
  window.removeEventListener("stellatalk:keyboard", updateKeyboardHandoff);
  finishKeyboardHandoff();
  finishPanelOpening();
  releaseAttachmentMedia(owner);
  for (const [database, ids] of retained)
    void repository.cleanupMedia([...ids], database).catch(() => {});
});
function insertEmoji(value: string) {
  emit("emoji", value);
}
</script>

<template>
  <div class="media-composer">
    <input
      ref="imageInput"
      class="media-file-input"
      type="file"
      accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp,.avif,.heic,.heif,.tif,.tiff,.ico"
      multiple
      aria-label="选择聊天图片"
      @change="selectFiles($event, 'image')"
    />
    <input
      ref="cameraInput"
      class="media-file-input"
      type="file"
      accept="image/*"
      capture="environment"
      aria-label="拍摄聊天照片"
      :disabled="disabled || importing || modelValue.length >= 4"
      @change="selectFiles($event, 'image')"
    />
    <input
      ref="stickerInput"
      class="media-file-input"
      type="file"
      accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp,.avif,.heic,.heif,.tif,.tiff,.ico"
      multiple
      aria-label="导入表情文件"
      @change="selectFiles($event, 'sticker')"
    />
    <div v-if="modelValue.length" class="draft-media" aria-label="待发送附件">
      <div
        v-for="(attachment, index) in modelValue"
        :key="index + ':' + attachment.id"
        class="draft-media-item"
      >
        <MessageMedia :attachments="[attachment]" compact />
        <button
          type="button"
          :aria-label="'移除附件 ' + (index + 1)"
          :disabled="disabled || importing"
          @click="remove(index)"
        >
          <X :size="13" />
        </button>
      </div>
    </div>
    <slot
      :open-images="openImages"
      :open-camera="openCamera"
      :toggle-stickers="toggleLibrary"
      :close-stickers="closeLibrary"
      :focus-composer="focusComposer"
      :blur-composer="finishKeyboardHandoff"
      :opened="opened"
      :busy="importing"
    >
      <div class="media-composer-actions">
        <button
          type="button"
          aria-label="添加图片"
          title="添加图片"
          :disabled="disabled || importing || modelValue.length >= 4"
          @click="openImages"
        >
          <ImagePlus :size="21" />
        </button>
        <button
          type="button"
          aria-label="拍照"
          title="拍照"
          :disabled="disabled || importing || modelValue.length >= 4"
          @click="openCamera"
        >
          <Camera :size="21" />
        </button>
        <button
          type="button"
          aria-label="打开表情包"
          title="表情"
          :aria-expanded="opened"
          :class="{ active: opened }"
          :disabled="disabled || importing"
          @click="toggleLibrary"
        >
          <Smile :size="21" />
        </button>
        <LoaderCircle
          v-if="importing"
          :size="15"
          class="spin"
          aria-label="正在处理附件"
        />
      </div>
    </slot>
    <section
      v-if="opened"
      ref="stickerPanel"
      class="sticker-panel"
      :class="{ 'sticker-panel-opening': availablePanelHeight !== undefined }"
      :style="
        availablePanelHeight === undefined
          ? undefined
          : { maxHeight: availablePanelHeight + 'px' }
      "
      :inert="availablePanelHeight !== undefined"
      aria-label="表情面板"
      data-swipe-ignore
    >
      <div class="sticker-panel-content">
        <RouterView
          v-if="router && route?.meta?.stickerPanel"
          v-slot="{ Component }"
        >
          <component
            :is="Component"
            v-bind="panelProps"
            @emoji="insertEmoji"
            @select="choose"
            @shared-select="chooseShared"
            @remove="removeSticker"
            @share="shareSticker"
            @import="stickerInput?.click()"
          />
        </RouterView>
        <component
          v-else
          :is="
            panelSection === 'packs'
              ? StickerPacksView
              : panelSection === 'mine'
                ? MyStickersView
                : SystemStickersView
          "
          v-bind="panelProps"
          @emoji="insertEmoji"
          @select="choose"
          @shared-select="chooseShared"
          @remove="removeSticker"
          @share="shareSticker"
          @import="stickerInput?.click()"
        />
      </div>
      <nav class="sticker-panel-tabs" aria-label="表情库切换">
        <button
          type="button"
          :class="{ selected: panelSection === 'system' }"
          :aria-pressed="panelSection === 'system'"
          @click="openLibrary('system')"
        >
          <Smile :size="21" /><span>系统表情</span>
        </button>
        <button
          type="button"
          :class="{ selected: panelSection === 'mine' }"
          :aria-pressed="panelSection === 'mine'"
          @click="openLibrary('mine')"
        >
          <Heart :size="21" /><span>我的表情</span>
        </button>
        <button
          type="button"
          :class="{ selected: panelSection === 'packs' }"
          :aria-pressed="panelSection === 'packs'"
          @click="openLibrary('packs')"
        >
          <Download :size="20" /><span>表情包库</span>
        </button>
        <span class="sticker-tab-spacer" />
        <button
          type="button"
          class="sticker-panel-close"
          aria-label="收起表情面板"
          @click="closeLibrary"
        >
          <X :size="18" />
        </button>
      </nav>
    </section>
    <div
      v-else-if="keyboardSpacer"
      class="sticker-keyboard-spacer"
      :style="{ height: keyboardSpacer + 'px' }"
      aria-hidden="true"
    ></div>
  </div>
</template>

<style scoped>
.media-file-input {
  display: none;
}
.media-composer {
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
  min-height: 0;
}
.media-composer-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}
.media-composer-actions > button {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 7px;
  color: var(--muted);
  background: transparent;
}
.media-composer-actions > button:hover,
.media-composer-actions > button.active {
  color: var(--accent);
  background: var(--soft);
}
button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.draft-media {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 8px 4px;
}
.draft-media-item {
  position: relative;
  max-width: 76px;
}
.draft-media-item > button {
  position: absolute;
  top: -5px;
  right: -6px;
  display: grid;
  place-items: center;
  width: 21px;
  height: 21px;
  border: 1px solid var(--line);
  border-radius: 50%;
  background: var(--panel);
  color: var(--ink);
}
.sticker-panel {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  min-width: 0;
  margin-top: 12px;
  border-top: 1px solid var(--line);
  background: var(--sidebar);
  border-radius: 0 0 10px 10px;
  /* The category pickers open anchored dropdowns that must escape the
     fixed-height panel instead of being clipped by it. */
  overflow: visible;
}
.sticker-keyboard-spacer {
  flex: none;
}
.sticker-panel-content {
  height: min(29dvh, 252px);
  min-height: 184px;
  overflow: visible;
}
.sticker-panel-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
  min-height: 48px;
  padding: 4px 8px;
  border-top: 1px solid var(--line);
  border-radius: 0 0 10px 10px;
  background: var(--panel);
}
.sticker-panel-tabs > button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 36px;
  padding: 6px 11px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
}
.sticker-panel-tabs > button.selected {
  background: var(--soft);
  color: var(--accent);
}
.sticker-tab-spacer {
  flex: 1;
}
.sticker-panel-tabs > .sticker-panel-close {
  padding: 7px;
}
@media (max-width: 760px) {
  .sticker-panel-tabs {
    gap: 2px;
    padding-inline: 5px;
  }
  .sticker-panel-tabs > button {
    gap: 4px;
    padding-inline: 6px;
    font-size: 10px;
  }
  .sticker-panel {
    margin: 10px -12px -10px;
    border-radius: 0 0 12px 12px;
  }
}
@media (max-height: 550px) {
  .sticker-panel-content {
    height: 148px;
    min-height: 148px;
  }
}
.sticker-panel-opening {
  margin-block: 0;
  border-top: 0;
  overflow: hidden;
}
</style>
