<script setup lang="ts">
import {
  computed,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import {
  Heart,
  MessageCircle,
  MoreHorizontal,
  Trash2,
  ImageOff,
  Send,
} from "lucide-vue-next";
import AppDialog from "./AppDialog.vue";
import ContextActionMenu from "./ContextActionMenu.vue";
import type { ContextAction, ContextActionId } from "./context-action-menu";
import SourceMediaPreview from "./SourceMediaPreview.vue";
import UserAvatar from "./UserAvatar.vue";
import {
  commentMoment,
  deleteMoment,
  deleteMomentComment,
  likeMoment,
} from "../core/moments";
import type { MomentComment, MomentPost } from "../core/moments/types";
import { authState } from "../core/auth/session";
import { activeAccountId, db } from "../data/db";
import { useWorkspaceStore } from "../stores/workspace";

const props = defineProps<{ post: MomentPost; detail?: boolean }>();
const emit = defineEmits<{
  updated: [post: MomentPost];
  deleted: [id: string];
  "awaiting-reply": [];
}>();
const preview = inject("stellatalk:swipe-preview", false);
const store = useWorkspaceStore();
const isUserPost = computed(() => props.post.author === "user");
const currentAuthor = computed(() =>
  isUserPost.value
    ? undefined
    : store.personas?.find((persona) => persona.id === props.post.personaId),
);
const authorName = computed(
  () => currentAuthor.value?.name || props.post.senderName,
);
const authorAvatar = computed(
  () => currentAuthor.value?.avatar ?? props.post.avatar,
);
const authorPath = computed(() =>
  isUserPost.value
    ? "/chats?profile=1"
    : `/personas/${encodeURIComponent(props.post.personaId)}`,
);
function participantPath(author: "user" | "ai", personaId?: string | null) {
  return author === "user"
    ? "/chats?profile=1"
    : personaId
      ? `/personas/${encodeURIComponent(personaId)}`
      : undefined;
}
function commentName(item: MomentComment) {
  if (item.author === "ai") {
    const personaId =
      item.personaId || (!isUserPost.value ? props.post.personaId : undefined);
    const current = store.personas?.find((persona) => persona.id === personaId);
    if (current) return current.name;
  }
  return (
    item.senderName ||
    (item.author === "user"
      ? store.settings.userName
      : !isUserPost.value
        ? authorName.value
        : "AI 伙伴")
  );
}
const commentsById = computed(
  () => new Map(props.post.comments.map((item) => [item.id, item])),
);
function replyTarget(item: MomentComment) {
  return item.replyTo ? commentsById.value.get(item.replyTo) : undefined;
}
const busy = ref("");
const error = ref("");
const menuOpen = ref(false);
const postMenu = ref<HTMLElement>();
const postMenuButton = ref<HTMLButtonElement>();
const confirming = ref(false);
const expanded = ref(false);
const composerOpen = ref(!!props.detail);
const comment = ref("");
const replyToId = ref("");
const targetPersonaId = ref("");
const selectedMentionName = ref("");
const mentionCaret = ref(0);
const mentionDismissed = ref(false);
const mentionIndex = ref(0);
const replyCommentTarget = computed(() =>
  commentsById.value.get(replyToId.value),
);
const replyPartners = computed(() => store.personas ?? []);
const eligibleMentionPartners = computed(() =>
  replyPartners.value.filter(
    (partner) =>
      (!isUserPost.value && partner.id === props.post.personaId) ||
      !props.post.comments.some(
        (item) => item.author === "ai" && item.personaId === partner.id,
      ),
  ),
);
function namesPartner(content: string, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(?:^|[\\s，,。:：!?！？（(])@${escaped}(?=$|\\s|[，,。:：!?！？])`,
    "u",
  ).test(content);
}
function commentMention(item: MomentComment) {
  if (!item.targetPersonaId) return "";
  const partner = replyPartners.value.find(
    (persona) => persona.id === item.targetPersonaId,
  );
  return partner && namesPartner(item.content, partner.name)
    ? ""
    : partner?.name || "指定伙伴";
}
const mentionedPersonaId = computed(() => {
  const matches = replyPartners.value.filter((persona) =>
    namesPartner(comment.value, persona.name),
  );
  return matches.length === 1 ? matches[0]!.id : "";
});
const mentionDraft = computed(() => {
  if (preview || mentionDismissed.value) return;
  const prefix = comment.value.slice(0, mentionCaret.value);
  const match = prefix.match(
    /(?:^|[\s，,。:：!?！？（(])@([^\s@，,。:：!?！？]*)$/u,
  );
  if (!match) return;
  return {
    start: prefix.length - match[1]!.length - 1,
    end: prefix.length,
    query: match[1]!.toLocaleLowerCase(),
  };
});
const mentionCandidates = computed(() =>
  mentionDraft.value
    ? eligibleMentionPartners.value
        .filter((partner) =>
          partner.name.toLocaleLowerCase().includes(mentionDraft.value!.query),
        )
        .slice(0, 8)
    : [],
);
watch(
  () => mentionDraft.value?.query,
  () => {
    mentionIndex.value = 0;
  },
);
watch(comment, (value) => {
  if (targetPersonaId.value && !namesPartner(value, selectedMentionName.value))
    targetPersonaId.value = "";
});
function updateMentionCursor(event: Event, reopen = false) {
  mentionCaret.value =
    (event.target as HTMLTextAreaElement).selectionStart ??
    comment.value.length;
  if (reopen) mentionDismissed.value = false;
}
function selectMention(partner: { id: string; name: string }) {
  const draft = mentionDraft.value;
  if (!draft) return;
  const token = `@${partner.name} `;
  comment.value =
    comment.value.slice(0, draft.start) +
    token +
    comment.value.slice(draft.end);
  selectedMentionName.value = partner.name;
  targetPersonaId.value = partner.id;
  mentionCaret.value = draft.start + token.length;
  mentionDismissed.value = true;
  void nextTick(() => {
    commentInput.value?.focus();
    commentInput.value?.setSelectionRange(
      mentionCaret.value,
      mentionCaret.value,
    );
  });
}
function mentionKeydown(event: KeyboardEvent) {
  if (!mentionCandidates.value.length || event.ctrlKey || event.metaKey) return;
  if (event.key === "Escape") {
    event.preventDefault();
    mentionDismissed.value = true;
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault();
    mentionIndex.value =
      (mentionIndex.value +
        (event.key === "ArrowDown" ? 1 : -1) +
        mentionCandidates.value.length) %
      mentionCandidates.value.length;
  } else if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    selectMention(mentionCandidates.value[mentionIndex.value]!);
  }
}
let draftRevision = 0;
watch([comment, replyToId, targetPersonaId], () => draftRevision++, {
  flush: "sync",
});
const commentInput = ref<HTMLTextAreaElement>();
const commentActionId = ref("");
const commentRecallId = ref("");
const commentActions = computed<ContextAction[]>(() => [
  { id: "copy", label: "复制" },
  { id: "delete", label: "撤回", danger: true },
]);
let commentActionOrigin: HTMLElement | undefined;
let commentActionScope: ReturnType<typeof captureCommentScope> | undefined;
let commentRecallScope: ReturnType<typeof captureCommentScope> | undefined;
let commentPress:
  | {
      pointer: number;
      x: number;
      y: number;
      timer: ReturnType<typeof setTimeout>;
    }
  | undefined;
let suppressCommentClick = false;
function captureCommentScope() {
  return {
    postId: props.post.id,
    status: authState.status,
    userId: authState.user?.id,
    token: authState.accessToken,
    accountId: activeAccountId(),
    database: db.settings.db,
  };
}
function currentCommentScope(scope: ReturnType<typeof captureCommentScope>) {
  const current = captureCommentScope();
  return (
    alive &&
    Object.entries(scope).every(
      ([key, value]) => current[key as keyof typeof current] === value,
    )
  );
}
function canActOnComment(id: string) {
  return !preview && !busy.value && commentsById.value.has(id);
}
function cancelCommentPress() {
  if (commentPress) clearTimeout(commentPress.timer);
  commentPress = undefined;
}
function closeCommentActions(restoreFocus = true) {
  cancelCommentPress();
  const wasOpen = !!commentActionId.value;
  commentActionId.value = "";
  commentActionScope = undefined;
  if (wasOpen && restoreFocus && commentActionOrigin?.isConnected)
    commentActionOrigin.focus({ preventScroll: true });
}
function openCommentActions(id: string, origin: EventTarget | null) {
  cancelCommentPress();
  if (!canActOnComment(id)) return;
  commentActionOrigin = origin instanceof HTMLElement ? origin : undefined;
  commentActionScope = captureCommentScope();
  commentActionId.value = id;
}
async function selectCommentAction(action: ContextActionId) {
  const scope = commentActionScope;
  const item = commentsById.value.get(commentActionId.value);
  if (
    !scope ||
    !currentCommentScope(scope) ||
    !item ||
    !canActOnComment(item.id)
  ) {
    closeCommentActions(false);
    return;
  }
  if (action === "delete") {
    requestCommentRecall();
  } else if (action === "copy") {
    error.value = "";
    try {
      if (!navigator.clipboard?.writeText)
        throw new Error("当前环境暂不支持复制，请稍后重试。");
      await navigator.clipboard.writeText(item.content);
      if (currentCommentScope(scope) && commentActionScope === scope)
        closeCommentActions();
    } catch {
      if (currentCommentScope(scope) && commentActionScope === scope)
        error.value = "复制失败，请重试。";
    }
  }
}
function startCommentPress(event: PointerEvent, item: MomentComment) {
  cancelCommentPress();
  suppressCommentClick = false;
  if (
    !canActOnComment(item.id) ||
    commentActionId.value ||
    event.button !== 0 ||
    event.isPrimary === false ||
    !["touch", "pen"].includes(event.pointerType)
  )
    return;
  const scope = captureCommentScope(),
    origin = event.currentTarget;
  commentPress = {
    pointer: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    timer: setTimeout(() => {
      if (!commentPress || !currentCommentScope(scope)) return;
      suppressCommentClick = true;
      openCommentActions(item.id, origin);
    }, 450),
  };
}
function moveCommentPress(event: PointerEvent) {
  if (
    commentPress?.pointer === event.pointerId &&
    Math.hypot(
      event.clientX - commentPress.x,
      event.clientY - commentPress.y,
    ) >= 12
  )
    cancelCommentPress();
}
function finishCommentPress(event: PointerEvent) {
  if (commentPress?.pointer === event.pointerId) cancelCommentPress();
}
function commentContextMenu(event: MouseEvent, item: MomentComment) {
  if (!canActOnComment(item.id)) return;
  event.preventDefault();
  suppressCommentClick ||=
    !!commentPress ||
    ["touch", "pen"].includes((event as PointerEvent).pointerType);
  openCommentActions(item.id, event.currentTarget);
}
function commentKeydown(event: KeyboardEvent, item: MomentComment) {
  if (
    !canActOnComment(item.id) ||
    !(
      event.key === "ContextMenu" ||
      (event.shiftKey && event.key === "F10") ||
      (event.target === event.currentTarget &&
        ["Enter", " "].includes(event.key))
    )
  )
    return;
  event.preventDefault();
  openCommentActions(item.id, event.currentTarget);
}
function guardCommentClick(event: MouseEvent) {
  if (!suppressCommentClick || event.detail === 0) return;
  suppressCommentClick = false;
  event.preventDefault();
  event.stopImmediatePropagation();
}
function commentScroll() {
  closeCommentActions(false);
}
function commentVisibility() {
  if (document.hidden) closeCommentActions(false);
}
function dismissPostMenu(event: Event) {
  if (
    menuOpen.value &&
    event.target instanceof Node &&
    !postMenu.value?.contains(event.target)
  )
    menuOpen.value = false;
}
function postMenuKeydown(event: KeyboardEvent) {
  if (menuOpen.value && event.key === "Escape") {
    event.preventDefault();
    menuOpen.value = false;
    postMenuButton.value?.focus({ preventScroll: true });
  }
}
async function focusComment() {
  if (preview) return;
  composerOpen.value = true;
  await nextTick();
  commentInput.value?.focus();
}
function replyToComment(item: MomentComment) {
  if (preview || busy.value) return;
  replyToId.value = item.id;
  void focusComment();
}
const requestId = ref(crypto.randomUUID());
const submittedContent = ref("");
const failedMedia = ref(new Set<string>());
const openedImage = ref<{ url: string; alt: string }>();
const imageSafety = new Map<string, boolean>();
let alive = true;
let generation = 0;
const isLong = computed(() => props.post.content.length > 560);
const displayedText = computed(() =>
  isLong.value && !expanded.value
    ? `${props.post.content.slice(0, 560)}…`
    : props.post.content,
);
const timeLabel = computed(() => {
  const date = new Date(props.post.createdAt);
  if (!Number.isFinite(date.getTime())) return "时间未知";
  return date.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
});
function safeImage(url: string): boolean {
  const cached = imageSafety.get(url);
  if (cached !== undefined) return cached;
  let safe =
    /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z\d+/=\r\n]+$/i.test(url);
  if (!safe) {
    try {
      safe = new URL(url).protocol === "https:";
    } catch {
      safe = false;
    }
  }
  imageSafety.set(url, safe);
  return safe;
}
watch(
  () => props.post.media,
  (media) => {
    const urls = new Set(media.map((item) => item.url));
    for (const url of imageSafety.keys())
      if (!urls.has(url)) imageSafety.delete(url);
  },
);
function failImage(url: string) {
  failedMedia.value = new Set([...failedMedia.value, url]);
}
async function act(
  kind: string,
  action: (current: () => boolean) => Promise<void>,
) {
  if (preview || busy.value) return;
  const ticket = ++generation;
  const scope = {
    postId: props.post.id,
    status: authState.status,
    userId: authState.user?.id,
    token: authState.accessToken,
    accountId: activeAccountId(),
    database: db.settings.db,
  };
  const current = () =>
    alive &&
    ticket === generation &&
    scope.postId === props.post.id &&
    scope.status === authState.status &&
    scope.userId === authState.user?.id &&
    scope.token === authState.accessToken &&
    scope.accountId === activeAccountId() &&
    scope.database === db.settings.db;
  busy.value = kind;
  error.value = "";
  try {
    await action(current);
  } catch (cause) {
    if (current())
      error.value =
        cause instanceof Error ? cause.message : "操作失败，请重试。";
  } finally {
    if (current()) busy.value = "";
  }
}
function toggleLike() {
  void act("like", async (current) => {
    const post = await likeMoment(props.post.id, !props.post.liked);
    if (current()) emit("updated", post);
  });
}
function submitComment() {
  if (preview || busy.value) return;
  const submittedRevision = draftRevision;
  const content = comment.value.trim();
  if (!content || content.length > 1000) return;
  const replyTo = replyToId.value || undefined;
  const target = targetPersonaId.value || mentionedPersonaId.value || undefined;
  const submitted = JSON.stringify([content, replyTo, target]);
  if (submitted !== submittedContent.value) {
    requestId.value = crypto.randomUUID();
    submittedContent.value = submitted;
  }
  void act("comment", async (current) => {
    const updated = await commentMoment(
      props.post.id,
      content,
      requestId.value,
      {
        ...(replyTo ? { replyTo } : {}),
        ...(target ? { targetPersonaId: target } : {}),
      },
    );
    if (!current()) return;
    emit("updated", updated);
    emit("awaiting-reply");
    if (draftRevision === submittedRevision) {
      comment.value = "";
      replyToId.value = "";
      targetPersonaId.value = "";
    }
    requestId.value = crypto.randomUUID();
    submittedContent.value = "";
    composerOpen.value = true;
  });
}
function cancelCommentRecall() {
  commentRecallId.value = "";
  commentRecallScope = undefined;
}
function requestCommentRecall() {
  const id = commentActionId.value;
  const scope = commentActionScope;
  if (!scope || !currentCommentScope(scope) || !canActOnComment(id)) {
    closeCommentActions(false);
    return;
  }
  closeCommentActions();
  commentRecallScope = scope;
  commentRecallId.value = id;
}
function recallComment() {
  const id = commentRecallId.value;
  const scope = commentRecallScope;
  cancelCommentRecall();
  if (!scope || !currentCommentScope(scope) || !canActOnComment(id)) return;
  void act(`comment:${id}`, async (current) => {
    const post = await deleteMomentComment(props.post.id, id);
    if (current() && commentsById.value.has(id)) emit("updated", post);
  });
}
function remove() {
  void act("delete", async (current) => {
    await deleteMoment(props.post.id);
    if (!current()) return;
    confirming.value = false;
    emit("deleted", props.post.id);
  });
}
watch(
  () => props.post.id,
  () => {
    closeCommentActions(false);
    cancelCommentRecall();
    generation++;
    imageSafety.clear();
    failedMedia.value = new Set();
    busy.value = "";
    comment.value = "";
    replyToId.value = "";
    targetPersonaId.value = "";
    error.value = "";
    requestId.value = crypto.randomUUID();
    submittedContent.value = "";
    menuOpen.value = false;
  },
);
watch(
  () => [authState.status, authState.user?.id, authState.accessToken],
  () => {
    closeCommentActions(false);
    cancelCommentRecall();
    generation++;
    busy.value = "";
    error.value = "";
    comment.value = "";
    replyToId.value = "";
    targetPersonaId.value = "";
    menuOpen.value = false;
    confirming.value = false;
    openedImage.value = undefined;
  },
  { flush: "sync" },
);
watch([() => props.post.comments, () => busy.value], () => {
  if (replyToId.value && !commentsById.value.has(replyToId.value))
    replyToId.value = "";
  if (
    commentActionId.value &&
    (!canActOnComment(commentActionId.value) ||
      !props.post.comments.some((item) => item.id === commentActionId.value))
  )
    closeCommentActions(false);
  if (commentRecallId.value && !canActOnComment(commentRecallId.value))
    cancelCommentRecall();
});
onMounted(() => {
  document.addEventListener("pointerdown", dismissPostMenu, true);
  document.addEventListener("click", dismissPostMenu, true);
  document.addEventListener("keydown", postMenuKeydown);
  document.addEventListener("scroll", commentScroll, true);
  document.addEventListener("visibilitychange", commentVisibility);
  window.addEventListener("resize", commentScroll);
  window.addEventListener("blur", commentScroll);
});
onBeforeUnmount(() => {
  closeCommentActions(false);
  cancelCommentRecall();
  document.removeEventListener("pointerdown", dismissPostMenu, true);
  document.removeEventListener("click", dismissPostMenu, true);
  document.removeEventListener("keydown", postMenuKeydown);
  document.removeEventListener("scroll", commentScroll, true);
  document.removeEventListener("visibilitychange", commentVisibility);
  window.removeEventListener("resize", commentScroll);
  window.removeEventListener("blur", commentScroll);
  alive = false;
  generation++;
});
</script>

<template>
  <article
    class="moment-post"
    :data-post-id="post.id"
    :data-author="isUserPost ? 'user' : 'ai'"
    :aria-label="`${authorName}的动态`"
  >
    <header class="moment-post-heading">
      <RouterLink :to="authorPath" class="moment-author">
        <UserAvatar
          :avatar="authorAvatar"
          :name="authorName"
          :size="42"
          :moment-persona-id="isUserPost ? undefined : post.personaId"
        />
        <span
          ><strong>{{ authorName }}</strong
          ><small
            >{{ timeLabel
            }}<span class="moment-author-kind">{{
              isUserPost ? "我的分享" : "伙伴动态"
            }}</span></small
          ></span
        >
      </RouterLink>
      <div ref="postMenu" class="moment-menu">
        <button
          ref="postMenuButton"
          class="btn icon"
          :aria-label="`管理${authorName}的这条动态`"
          :aria-expanded="menuOpen"
          :disabled="!!busy || preview"
          @click="menuOpen = !menuOpen"
        >
          <MoreHorizontal :size="19" />
        </button>
        <div v-if="menuOpen" class="moment-menu-popover">
          <button
            class="btn danger"
            @click="
              confirming = true;
              menuOpen = false;
            "
          >
            <Trash2 :size="15" />删除动态
          </button>
        </div>
      </div>
    </header>
    <p v-if="post.content" class="moment-content">{{ displayedText }}</p>
    <button
      v-if="isLong"
      class="moment-text-action"
      :aria-expanded="expanded"
      @click="expanded = !expanded"
    >
      {{ expanded ? "收起正文" : "展开全文" }}
    </button>
    <div
      v-if="post.media.length"
      class="moment-media"
      :class="{ single: post.media.length === 1 }"
    >
      <template
        v-for="(media, index) in post.media"
        :key="`${index}:${media.url}`"
      >
        <button
          v-if="safeImage(media.url) && !failedMedia.has(media.url)"
          class="moment-media-item"
          :class="{ sticker: media.type === 'sticker' }"
          :aria-label="`查看${media.type === 'sticker' ? '表情' : '图片'}${index + 1}`"
          @click="
            openedImage = {
              url: media.url,
              alt:
                media.alt ||
                `${authorName}分享的${media.type === 'sticker' ? '表情' : '图片'}`,
            }
          "
        >
          <img
            :src="media.url"
            :alt="media.alt || `${authorName}分享的图片`"
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            @error="failImage(media.url)"
          />
        </button>
        <span v-else class="moment-media-fallback"
          ><ImageOff :size="23" /><small>图片暂不可用</small></span
        >
      </template>
    </div>
    <div class="moment-actions">
      <RouterLink
        v-if="!detail"
        :to="`/moments/${encodeURIComponent(post.id)}`"
        class="moment-detail-link"
        >查看动态</RouterLink
      >
      <button
        class="moment-action"
        :class="{ liked: post.liked }"
        :aria-label="post.liked ? '取消喜欢' : '喜欢这条动态'"
        :aria-pressed="post.liked"
        :disabled="!!busy || preview"
        @click="toggleLike"
      >
        <Heart
          :size="17"
          :fill="post.liked ? 'currentColor' : 'none'"
        /><span>{{ post.likeCount || "喜欢" }}</span>
      </button>
      <button
        class="moment-action"
        :disabled="preview"
        aria-label="评论这条动态"
        @click="focusComment"
      >
        <MessageCircle :size="17" /><span>{{
          post.commentCount || "评论"
        }}</span>
      </button>
    </div>
    <div
      v-if="post.likes?.length"
      class="moment-likes"
      aria-label="喜欢这条动态的人"
    >
      <Heart :size="13" aria-hidden="true" />
      <template
        v-for="(person, index) in post.likes"
        :key="`${person.author}:${person.personaId || index}`"
      >
        <span v-if="index" aria-hidden="true">、</span>
        <RouterLink
          v-if="participantPath(person.author, person.personaId)"
          :to="participantPath(person.author, person.personaId)!"
          >{{ person.senderName }}</RouterLink
        >
        <span v-else>{{ person.senderName }}</span>
      </template>
    </div>
    <section class="moment-comments" aria-label="动态评论">
      <div
        v-for="item in post.comments"
        :key="item.id"
        class="moment-comment"
        :data-comment-id="item.id"
        :tabindex="!preview ? 0 : undefined"
        role="group"
        :aria-label="
          !preview
            ? `${commentName(item)}的评论：${item.content}。长按、右键或按 Shift+F10 打开操作`
            : undefined
        "
        :aria-haspopup="!preview ? 'menu' : undefined"
        :aria-expanded="!preview ? commentActionId === item.id : undefined"
        @pointerdown="startCommentPress($event, item)"
        @pointermove="moveCommentPress"
        @pointerup="finishCommentPress"
        @pointercancel="finishCommentPress"
        @lostpointercapture="finishCommentPress"
        @contextmenu="commentContextMenu($event, item)"
        @keydown="commentKeydown($event, item)"
        @click.capture="guardCommentClick"
        @selectstart.prevent
      >
        <p>
          <RouterLink
            v-if="
              participantPath(
                item.author,
                item.personaId || (!isUserPost ? post.personaId : undefined),
              )
            "
            class="moment-comment-author"
            :to="
              participantPath(
                item.author,
                item.personaId || (!isUserPost ? post.personaId : undefined),
              )!
            "
            >{{ commentName(item) }}</RouterLink
          >
          <strong v-else class="moment-comment-author">{{
            commentName(item)
          }}</strong>
          <template v-if="replyTarget(item)">
            <span class="moment-comment-reply-label">回复</span>
            <RouterLink
              v-if="
                participantPath(
                  replyTarget(item)!.author,
                  replyTarget(item)!.personaId ||
                    (!isUserPost ? post.personaId : undefined),
                )
              "
              class="moment-comment-author"
              :to="
                participantPath(
                  replyTarget(item)!.author,
                  replyTarget(item)!.personaId ||
                    (!isUserPost ? post.personaId : undefined),
                )!
              "
              >{{ commentName(replyTarget(item)!) }}</RouterLink
            >
            <strong v-else class="moment-comment-author">{{
              commentName(replyTarget(item)!)
            }}</strong>
          </template>
          <span
            >：<RouterLink
              v-if="item.targetPersonaId && commentMention(item)"
              :to="`/personas/${encodeURIComponent(item.targetPersonaId)}`"
              >@{{ commentMention(item) }} </RouterLink
            >{{ item.content }}</span
          >
          <button
            v-if="!preview"
            class="moment-comment-reply-button"
            type="button"
            :disabled="!!busy"
            :aria-label="`回复${commentName(item)}的评论`"
            @click.stop="replyToComment(item)"
          >
            回复
          </button>
        </p>
      </div>
      <div
        v-if="composerOpen && replyCommentTarget && !preview"
        class="moment-comment-routing"
      >
        <span v-if="replyCommentTarget" class="moment-comment-target">
          回复 {{ commentName(replyCommentTarget) }}
          <button
            type="button"
            aria-label="取消回复评论"
            @click="replyToId = ''"
          >
            ×
          </button>
        </span>
      </div>
      <form
        v-if="composerOpen"
        class="moment-comment-form"
        @submit.prevent="submitComment"
      >
        <div
          v-if="mentionCandidates.length"
          :id="`moment-mentions-${post.id}`"
          class="moment-mention-options"
          role="listbox"
          aria-label="选择回复伙伴"
        >
          <button
            v-for="(partner, index) in mentionCandidates"
            :id="`moment-mention-${post.id}-${index}`"
            :key="partner.id"
            type="button"
            role="option"
            :aria-selected="index === mentionIndex"
            @mousedown.prevent
            @click="selectMention(partner)"
          >
            @{{ partner.name }}
          </button>
        </div>
        <UserAvatar
          :avatar="store.settings.userAvatar"
          :name="store.settings.userName"
          :size="27"
        />
        <label class="sr-only" :for="`comment-${post.id}`">评论内容</label>
        <textarea
          ref="commentInput"
          :id="`comment-${post.id}`"
          v-model="comment"
          rows="1"
          maxlength="1000"
          placeholder="说点什么吧…"
          :disabled="preview"
          :aria-controls="
            mentionCandidates.length ? `moment-mentions-${post.id}` : undefined
          "
          @input="updateMentionCursor($event, true)"
          @click="updateMentionCursor($event, true)"
          @keyup="updateMentionCursor($event)"
          @keydown.exact="mentionKeydown"
          @keydown.ctrl.enter.exact.prevent="submitComment"
        />
        <button
          class="btn icon"
          type="submit"
          :disabled="!!busy || !comment.trim() || preview"
          aria-label="发送评论"
        >
          <Send :size="16" />
        </button>
      </form>
      <button
        v-else
        class="moment-comment-prompt"
        :disabled="preview"
        @click="focusComment"
      >
        <UserAvatar
          :avatar="store.settings.userAvatar"
          :name="store.settings.userName"
          :size="27"
        />
        <span>说点什么吧…</span>
      </button>
    </section>
    <p v-if="error" class="moment-error" role="alert">{{ error }}</p>
    <Teleport to="body">
      <div
        v-if="commentActionId"
        class="moment-comment-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="评论操作"
        @pointerdown="suppressCommentClick = false"
        @pointerdown.self="closeCommentActions()"
        @click.capture="guardCommentClick"
        @click.self="closeCommentActions()"
        @contextmenu.prevent
        @selectstart.prevent
        @keydown.esc.stop.prevent="closeCommentActions()"
        @keydown.tab.prevent="closeCommentActions()"
      >
        <ContextActionMenu
          class="moment-comment-menu"
          label="评论操作"
          :anchor="commentActionOrigin"
          :actions="commentActions"
          @select="selectCommentAction"
          @close="closeCommentActions()"
        />
      </div>
    </Teleport>
    <AppDialog
      v-if="commentRecallId"
      title="撤回这条评论？"
      compact
      @close="cancelCommentRecall"
    >
      <p>撤回后将删除这条评论。</p>
      <template #footer>
        <button class="btn" @click="cancelCommentRecall">取消</button>
        <button
          class="btn danger"
          data-action="confirm-comment-recall"
          @click="recallComment"
        >
          确认撤回
        </button>
      </template>
    </AppDialog>
    <AppDialog
      v-if="confirming"
      title="删除这条动态？"
      compact
      @close="!busy && (confirming = false)"
    >
      <p>动态、图片和评论会一起删除。</p>
      <template #footer
        ><button class="btn" :disabled="!!busy" @click="confirming = false">
          取消</button
        ><button class="btn danger" :disabled="!!busy" @click="remove">
          {{ busy === "delete" ? "正在删除…" : "删除动态" }}
        </button></template
      >
    </AppDialog>
    <SourceMediaPreview
      v-if="openedImage"
      :source="openedImage.url"
      :name="openedImage.alt"
      @close="openedImage = undefined"
    />
  </article>
</template>

<style scoped>
.moment-post {
  position: relative;
  padding: 23px 0;
  min-width: 0;
  border-bottom: 1px solid color-mix(in srgb, var(--line) 75%, transparent);
}
.moment-post-heading,
.moment-author,
.moment-actions,
.moment-action,
.moment-comment-form,
.moment-comment {
  display: flex;
  align-items: center;
}
.moment-post-heading {
  justify-content: space-between;
  gap: 10px;
}
.moment-author {
  min-width: 0;
  gap: 12px;
  color: var(--ink);
  text-decoration: none;
}
.moment-author :deep(.user-avatar) {
  border-radius: 50%;
}
.moment-author > span {
  min-width: 0;
  display: grid;
  gap: 1px;
}
.moment-author strong {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.moment-author small,
.moment-hint,
.moment-private-label,
.moment-detail-link {
  color: var(--muted);
  font-size: 12px;
}
.moment-author-kind {
  margin-left: 8px;
  font-size: 10px;
  opacity: 0.8;
}
.moment-likes {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0;
  margin-top: 10px;
  color: color-mix(in srgb, #6f8fb9 65%, var(--ink));
  font-size: 13px;
  line-height: 1.8;
  overflow-wrap: anywhere;
}
.moment-likes > svg {
  flex-shrink: 0;
  align-self: center;
  margin-right: 7px;
}
.moment-likes a {
  color: inherit;
  text-decoration: none;
}
.moment-menu {
  position: relative;
  flex-shrink: 0;
}
.moment-menu-popover {
  position: absolute;
  right: 0;
  top: 100%;
  z-index: 2;
  min-width: 140px;
  display: grid;
  gap: 4px;
  padding: 7px;
  border: 1px solid var(--line);
  border-radius: 15px;
  background: var(--panel);
  box-shadow: 0 8px 24px #00000012;
}
.moment-content {
  margin: 15px 0 12px;
  line-height: 1.85;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.moment-text-action {
  padding: 3px 0;
  background: none;
  border: 0;
  color: var(--accent);
  font-size: 12px;
  cursor: pointer;
}
.moment-media {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 7px;
  margin-top: 13px;
  max-width: 520px;
}
.moment-media.single {
  grid-template-columns: minmax(0, 1fr);
  max-width: 370px;
}
.moment-media-item,
.moment-media-fallback {
  display: grid;
  place-items: center;
  min-width: 0;
  padding: 0;
  border: 0;
  border-radius: 14px;
  overflow: hidden;
  aspect-ratio: 1;
  background: var(--soft);
}
.moment-media-item {
  cursor: zoom-in;
}
.moment-media-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.moment-media-item.sticker {
  max-width: 160px;
  background: transparent;
}
.moment-media-item.sticker img {
  object-fit: contain;
}
.moment-media.single .moment-media-item:not(.sticker) {
  aspect-ratio: auto;
  max-height: 420px;
}
.moment-media.single img {
  max-height: 420px;
  height: auto;
}
.moment-media-fallback {
  align-content: center;
  gap: 7px;
  color: var(--muted);
}
.moment-actions {
  gap: 18px;
  margin-top: 14px;
}
.moment-detail-link,
.moment-private-label {
  margin-right: auto;
  text-decoration: none;
}
.moment-action {
  flex-shrink: 0;
  gap: 6px;
  padding: 4px 0;
  border: 0;
  background: none;
  color: var(--muted);
  font-size: 12px;
  cursor: pointer;
}
.moment-action.liked {
  color: var(--accent);
}
.moment-action:disabled {
  opacity: 0.5;
  cursor: default;
}
.moment-comments {
  display: grid;
  gap: 4px;
  margin-top: 6px;
}
.moment-comment {
  gap: 6px;
  justify-content: space-between;
  align-items: flex-start;
}
.moment-comment p {
  min-width: 0;
  margin: 0;
  font-size: 13px;
  line-height: 1.8;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}
.moment-comment strong,
.moment-comment-author {
  color: color-mix(in srgb, #6f8fb9 65%, var(--ink));
  font-weight: 500;
  text-decoration: none;
}
.moment-comment-reply-label {
  margin-inline: 4px;
}
.moment-comment-reply-button {
  margin-left: 8px;
  padding: 2px 4px;
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: 11px;
  cursor: pointer;
}
.moment-comment-routing {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  color: var(--muted);
  font-size: 12px;
}
.moment-mention-options {
  position: absolute;
  bottom: calc(100% + 6px);
  left: 0;
  z-index: 12;
  display: grid;
  width: min(280px, 100%);
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--line);
  border-radius: 12px;
  padding: 4px;
  background: var(--panel);
  box-shadow: 0 8px 24px #0002;
}
.moment-comment-form {
  position: relative;
}
.moment-mention-options button {
  border: 0;
  border-radius: 8px;
  padding: 9px 12px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.moment-mention-options button[aria-selected="true"] {
  background: var(--surface-hover);
}
.moment-comment-target button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}
.moment-comment[tabindex]:focus-visible {
  border-radius: 4px;
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.moment-comment-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1600;
}
.moment-comment[tabindex],
.moment-comment-backdrop {
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.moment-comment-form,
.moment-comment-prompt {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 43px;
  margin-top: 7px;
  padding: 6px 9px;
  border: 1px solid transparent;
  border-radius: 14px;
  background: color-mix(in srgb, var(--soft) 85%, var(--bg));
}
.moment-comment-form:focus-within {
  border-color: color-mix(in srgb, #536e95 40%, var(--line));
}
.moment-comment-prompt {
  width: 100%;
  text-align: left;
  color: var(--muted);
  font: inherit;
  font-size: 12px;
  cursor: text;
}
.moment-comment-form :deep(.user-avatar),
.moment-comment-prompt :deep(.user-avatar) {
  border-radius: 50%;
  border: 0;
}
.moment-comment-form textarea {
  min-width: 0;
  width: 100%;
  min-height: 28px;
  max-height: 130px;
  resize: none;
  field-sizing: content;
  border: 0;
  border-radius: 0;
  padding: 4px 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: 12px;
  line-height: 20px;
  outline: none;
}
.moment-comment-form .btn {
  flex-shrink: 0;
  min-height: 28px;
  width: 28px;
  height: 28px;
  padding: 4px;
  border: 0;
  background: transparent;
  color: var(--muted);
}
.moment-error {
  margin: 10px 0 0;
  color: var(--danger);
  font-size: 12px;
  overflow-wrap: anywhere;
}
.moment-hint {
  margin: 8px 0 0;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
}
@media (max-width: 380px) {
  .moment-actions {
    gap: 12px;
  }
  .moment-private-label {
    font-size: 10px;
  }
}
</style>
