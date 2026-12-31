<script setup lang="ts">
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  ArrowUp,
  Camera,
  Check,
  Download,
  FileText,
  ImagePlus,
  MessageCircle,
  MoreHorizontal,
  RefreshCw,
  Settings2,
  SkipForward,
  Smile,
  UsersRound,
  X,
} from "lucide-vue-next";
import MarkdownIt from "markdown-it";
import { useWorkspaceStore } from "../../stores/workspace";
import UserAvatar from "../../components/UserAvatar.vue";
import ContextActionMenu from "../../components/ContextActionMenu.vue";
import type {
  ContextAction,
  ContextActionId,
} from "../../components/context-action-menu";
import ChatBackgroundCropper from "../../components/ChatBackgroundCropper.vue";
import ChatHistoryDialog from "./ChatHistoryDialog.vue";
import MessageBubbles from "./MessageBubbles.vue";
import { renderMessageBubbles } from "./messageBubbles";
import { registerReplyPresenter } from "../../core/network/reply-presentation";
import MediaComposer from "../../components/MediaComposer.vue";
import MessageMedia from "../../components/MessageMedia.vue";
import AgentToolActivity from "../../components/AgentToolActivity.vue";
import { confirmToolExecution } from "../../core/agent/confirmation";
import { useMentions } from "./useMentions";
import { useMessageActions } from "./useMessageActions";
import { createBottomFollower } from "./bottomFollower";
import {
  conversationActions,
  rememberInfoDraft,
  takeInfoDraft,
  type ConversationAction,
} from "./conversationInfo";
import { compareMessages } from "../../data/message-window-cache";
import { repository } from "../../data/repositories";
import { activeAccountId } from "../../data/db";
import {
  chatRuntime,
  getEphemeralMessages,
  getLiveMessages,
  isConversationPending,
  noteConversationInput,
  sendMessage,
  retryMessage,
  skipCurrent,
  deleteMessage,
} from "../../core/network/chat";
import { safeError } from "../../core/error";
import {
  isConversationBeingRead,
  registerConversationReader,
} from "../../core/network/conversation-reading";
import { exportTextFile } from "../../core/platform/files";
import { navigateBack } from "../../core/platform/navigation";
import { isChatBackground } from "../../core/media/chat-background";
import { isVideoBackground } from "../../core/media/background";
import BackgroundMedia from "../../components/BackgroundMedia.vue";
import { themePreview } from "../../core/themes/runtime";
import type { PetActivity, PetSignal } from "../../core/pet/interactions";
import type {
  Message,
  MessageAttachment,
  MessageReplyReference,
} from "../../data/models";

const ConversationPet = defineAsyncComponent(
  () => import("../../components/ConversationPet.vue"),
);

const route = useRoute(),
  router = useRouter(),
  store = useWorkspaceStore();
const combinedBubbleStyle = computed(
  () => store.settings.bubbleStyle === "combined",
);
const showCacheUsage = computed(
  () => import.meta.env.DEV && route.query.debugCacheUsage === "1",
);
const id = computed(() => String(route.params.id));
const conversation = computed(() =>
  store.conversations.find((c) => c.id === id.value),
);
const persona = computed(() =>
  store.personas.find((p) => p.id === conversation.value?.personaId),
);
const space = computed(() =>
  store.spaces.find((s) => s.id === conversation.value?.spaceId),
);
const groupMembers = computed(() =>
  store.members
    .filter((m) => m.spaceId === space.value?.id)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((m) => store.personas.find((p) => p.id === m.personaId))
    .filter((p) => !!p),
);
const connection = computed(() =>
  store.connections.find((c) => c.id === persona.value?.connectionId),
);
const runtime = computed(() => chatRuntime.active[id.value]);
const messages = ref<Message[]>([]),
  draft = ref(""),
  sending = ref(false),
  error = ref(""),
  stickToBottom = ref(true);
const acceptingSubmission = ref(false);
const pendingSubmissions = ref(0);
const messageReadFailure = ref<"latest" | "older">();
interface SubmissionFailure {
  kind: "send" | "reply";
  detail: string;
  code?: string;
  message?: Message;
  text?: string;
  attachments?: MessageAttachment[];
  draftAttachments?: Set<MessageAttachment>;
  mentionPersonaIds?: string[];
  replyTo?: MessageReplyReference;
  promptId?: string;
}
const submissionFailure = ref<SubmissionFailure>();
let submissionSequence = 0;
function visibleToolExecutions(message: Message) {
  return (message.toolExecutions ?? []).filter(
    (execution) =>
      execution.name !== "send_media" ||
      execution.status === "error" ||
      execution.status === "awaiting_confirmation",
  );
}
const visibleMessages = computed(() =>
  messages.value.filter(
    (message) =>
      !message.hidden &&
      !(
        message.senderType === "assistant" &&
        !message.content.trim() &&
        !message.attachments?.length &&
        !visibleToolExecutions(message).length
      ),
  ),
);
let draftRevision = 0;
watch(draft, () => draftRevision++, { flush: "sync" });
const animatedMessageIds = ref(new Set<string>());
const pendingBubbleIds = ref(new Set<string>());
const stoppedBubbleIds = ref(new Set<string>());
const presentationVisible = ref(!document.hidden);
const presentationWaiters = new Map<string, () => void>();
function onBubblePending(messageId: string, pending: boolean) {
  if (pending) pendingBubbleIds.value.add(messageId);
  else {
    pendingBubbleIds.value.delete(messageId);
    presentationWaiters.get(messageId)?.();
  }
}
function releasePresentationWaiters() {
  for (const finish of [...presentationWaiters.values()]) finish();
  pendingBubbleIds.value.clear();
}
async function presentReply(message: Message, signal: AbortSignal) {
  const snapshot = id.value;
  const account = activeAccountId();
  const current = () =>
    snapshot === id.value &&
    account === activeAccountId() &&
    !document.hidden &&
    !historyOpen.value &&
    !locatedMessageId.value &&
    message.conversationId === snapshot;
  if (!current()) return;
  // Reconcile the final saved content before deciding whether there is a display queue.
  mergeRuntimeMessages();
  await nextTick();
  if (!current() || !pendingBubbleIds.value.has(message.id)) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      signal.removeEventListener("abort", stop);
      if (presentationWaiters.get(message.id) === finish)
        presentationWaiters.delete(message.id);
      resolve();
    };
    const stop = () => {
      stoppedBubbleIds.value.add(message.id);
      finish();
    };
    presentationWaiters.set(message.id, finish);
    signal.addEventListener("abort", stop, { once: true });
    if (signal.aborted) stop();
  });
}
const seenMessageIds = new Set<string>();
const messagesLoaded = ref(false);
let displayedUnreadRevision: number | undefined;
let confirmedReadMessages: Map<string, string> | undefined;
let confirmedUnreadRevision: number | undefined;
let readingObserver: MutationObserver | undefined;
const corePending = computed(() => {
  // Queue ownership lives in chat core and survives switching away and back.
  void chatRuntime.revision;
  return isConversationPending(id.value);
});
const running = computed(
  () =>
    !!runtime.value ||
    corePending.value ||
    sending.value ||
    pendingSubmissions.value > 0,
);
const replyTyping = computed(
  () => !!runtime.value || pendingBubbleIds.value.size > 0 || sending.value,
);
const assistantTyping = ref(false);
watch(
  [id, replyTyping],
  ([current, typing], [previous], onCleanup) => {
    if (current !== previous || typing) assistantTyping.value = typing;
    else if (assistantTyping.value) {
      const timer = setTimeout(() => (assistantTyping.value = false), 180);
      onCleanup(() => clearTimeout(timer));
    }
  },
  { immediate: true, flush: "post" },
);
const typingLabel = computed(() => {
  const phase = runtime.value?.phase;
  if (phase && !["准备中", "正在回复", "正在整理结果"].includes(phase))
    return phase;
  if (space.value) {
    const name = store.personas.find(
      (item) => item.id === runtime.value?.personaId,
    )?.name;
    return name ? `${name}正在输入…` : "对方正在输入…";
  }
  return "对方正在输入…";
});
const latestReplyFailure = computed<SubmissionFailure | undefined>(() => {
  const visible = messages.value.filter((message) => !message.hidden);
  const latestPrompt = [...visible]
    .reverse()
    .find((message) => message.senderType === "user");
  const replies = visible.filter(
    (message) =>
      message.senderType === "assistant" &&
      (message.promptMessageId
        ? message.promptMessageId === latestPrompt?.id
        : !latestPrompt || message.createdAt >= latestPrompt.createdAt),
  );
  const failed = [...replies]
    .reverse()
    .find(
      (message, index, reversed) =>
        message.status === "failed" &&
        message.errorCode !== "CANCELLED" &&
        !reversed
          .slice(0, index)
          .some((later) => later.senderPersonaId === message.senderPersonaId),
    );
  return failed
    ? {
        kind: "reply",
        message: failed,
        detail: failed.errorMessage ?? "请稍后重试。",
        code: failed.errorCode,
      }
    : undefined;
});
const currentFailure = computed(() =>
  running.value
    ? undefined
    : (submissionFailure.value ?? latestReplyFailure.value),
);
const failureLabel = computed(() =>
  currentFailure.value?.kind === "send"
    ? "发送失败"
    : currentFailure.value?.code === "INTERRUPTED"
      ? "回复已中断"
      : "回复失败",
);
const deletingMessage = ref(false);
const messageActions = useMessageActions(
  id,
  computed(() => running.value || deletingMessage.value),
);
const {
  selectedId: actionMessageId,
  anchor: messageActionAnchor,
  selectedText: selectedActionText,
  touchSelection: touchMessageSelection,
} = messageActions;
const actionMessage = computed(() =>
  messages.value.find((message) => message.id === actionMessageId.value),
);
const messageMenuActions = computed<ContextAction[]>(() => {
  const message = actionMessage.value;
  if (!message) return [];
  const actions: ContextAction[] = [
    { id: "copy", label: "复制", disabled: !message.content.trim() },
    {
      id: "quote",
      label: "引用",
      disabled: !message.content.trim() && !message.attachments?.length,
    },
    { id: "delete", label: "删除", danger: true },
  ];
  if (message.senderType === "user")
    actions.push({ id: "edit", label: "编辑" });
  else if (message.senderType === "assistant")
    actions.push({ id: "retry", label: "重新生成" });
  return actions;
});
const replying = ref<MessageReplyReference>();
const attachments = ref<MessageAttachment[]>([]);
const mediaBusy = ref(false);
const petTyping = ref(false);
const petActivity = computed<PetActivity>(() =>
  running.value ? "thinking" : petTyping.value ? "typing" : "idle",
);
const petSignal = ref<PetSignal>();
let petSignalSequence = 0;
let petTypingTimer: ReturnType<typeof setTimeout> | undefined;
const cropBackground = ref(false);
const backgroundSaving = ref(false);
const personalBackground = computed(() =>
  isChatBackground(conversation.value?.chatBackground)
    ? conversation.value!.chatBackground
    : undefined,
);
const backgroundSource = computed(() => {
  if (personalBackground.value) return personalBackground.value;
  const selected =
    themePreview.value ??
    store.settings.customThemes?.find(
      (item) => item.id === store.settings.activeCustomThemeId,
    );
  return isChatBackground(selected?.background)
    ? selected.background
    : undefined;
});
const backgroundIsVideo = computed(() =>
  isVideoBackground(backgroundSource.value),
);
const backgroundStyle = computed(() => {
  const background = backgroundSource.value;
  return background && !backgroundIsVideo.value
    ? { backgroundImage: `url("${background}")` }
    : undefined;
});
const list = ref<HTMLElement>(),
  messageThread = ref<HTMLElement>(),
  textarea = ref<HTMLTextAreaElement>(),
  hasOlder = ref(false);
const historyOpen = ref(false);
const historyKeyword = ref("");
const locatedMessageId = ref("");
const locatedKeyword = ref("");
const highlightedMessageId = ref("");
let positionedMessages = false;
let hydratingMessages = true;
let revealRequested = false;
let lastScrollTop = 0;
let touchY: number | undefined;
const bottomFollower = createBottomFollower({
  element: () => list.value,
  shouldFollow: () =>
    stickToBottom.value &&
    !historyOpen.value &&
    !locatedMessageId.value &&
    !document.hidden,
  reducedMotion: () =>
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false,
  detach: () => {
    stickToBottom.value = false;
  },
});
const historyLocationError = ref("");
const historyLocating = ref(false);
const mentionCandidates = computed(() =>
  space.value ? groupMembers.value : persona.value ? [persona.value] : [],
);
const composerLocked = computed(() => acceptingSubmission.value);
const mentions = useMentions(
  draft,
  textarea,
  mentionCandidates,
  id,
  composerLocked,
);
const {
  open: mentionOpen,
  filtered: mentionPeople,
  active: mentionActive,
  selectedIds: mentionIds,
} = mentions;
let readSequence = 0;
let operationSequence = 0;
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
const defaultLink = markdown.renderer.rules.link_open;
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index]!.attrSet("target", "_blank");
  tokens[index]!.attrSet("rel", "noopener noreferrer nofollow");
  return defaultLink
    ? defaultLink(tokens, index, options, env, self)
    : self.renderToken(tokens, index, options);
};
const renderedMessages = computed(
  (
    previous?: Map<
      string,
      { content: string; combined: boolean; bubbles: string[] }
    >,
  ) =>
    new Map(
      visibleMessages.value.map((message) => {
        const cached = previous?.get(message.id);
        const combined =
          combinedBubbleStyle.value &&
          Boolean(
            message.replyTo ||
            (message.content && message.attachments?.length) ||
            (message.senderType === "assistant" &&
              message.content.trim().length > 100),
          );
        return [
          message.id,
          cached?.content === message.content && cached.combined === combined
            ? cached
            : {
                content: message.content,
                combined,
                bubbles: renderMessageBubbles(
                  markdown,
                  message.content,
                  message.senderType === "assistant" && !combined,
                ),
              },
        ];
      }),
    ),
);
const estimatedCalls = computed(() =>
  !space.value
    ? 1
    : mentionIds.value.length
      ? Math.min(space.value.maxCalls, mentionIds.value.length)
      : space.value.turnPolicy === "mention"
        ? 1
        : Math.min(
            space.value.maxCalls,
            groupMembers.value.length *
              space.value.maxRounds *
              (space.value.turnPolicy === "moderator" ? 2 : 1) +
              (space.value.turnPolicy === "moderator" ? 1 : 0),
          ),
);
const missingConfig = computed(() =>
  space.value
    ? groupMembers.value
        .filter(
          (member) =>
            !mentionIds.value.length || mentionIds.value.includes(member.id),
        )
        .some(
          (p) =>
            !store.connections.find(
              (c) => c.id === p.connectionId && c.enabled,
            ),
        )
    : !connection.value?.enabled,
);
const targetHost = computed(() => {
  try {
    return new URL(connection.value?.baseUrl || "").host;
  } catch {
    return "";
  }
});
function sender(message: Message) {
  return store.personas.find((p) => p.id === message.senderPersonaId);
}
function time(value: number) {
  return new Date(value).toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
  });
}
function messageTime(value: number) {
  const date = new Date(value);
  return date.toDateString() === new Date().toDateString()
    ? time(value)
    : `${date.getMonth() + 1}/${date.getDate()} ${time(value)}`;
}
function showMessageTime(index: number) {
  const current = visibleMessages.value[index];
  const previous = visibleMessages.value[index - 1];
  return (
    !!current &&
    (!previous ||
      current.createdAt - previous.createdAt >= 300_000 ||
      new Date(current.createdAt).toDateString() !==
        new Date(previous.createdAt).toDateString())
  );
}
function status(message: Message) {
  return {
    sending: "",
    streaming: "",
    sent: "",
    failed: "",
    cancelled: "已停止",
  }[message.status];
}
async function confirmAgentTool(decision: { id: string; approved: boolean }) {
  try {
    if (!confirmToolExecution(id.value, decision.id, decision.approved))
      store.notify("这项操作已结束，请重新发起。", "error");
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "这项操作已失效，请重新发起。",
      "error",
    );
  }
}
async function scrollDown(immediate = false) {
  const sequence = operationSequence;
  await nextTick();
  if (sequence !== operationSequence) return;
  const animate =
    !immediate &&
    positionedMessages &&
    (running.value || revealRequested || bottomFollower.active);
  revealRequested = false;
  bottomFollower.request(animate);
  if (list.value) {
    positionedMessages = true;
    lastScrollTop = list.value.scrollTop;
  }
}
function onBubbleReveal(messageId: string) {
  if (!animatedMessageIds.value.has(messageId)) return;
  revealRequested = positionedMessages;
  void scrollDown();
}
watch(
  () => [list.value, messageThread.value] as const,
  ([surface, thread], _previous, onCleanup) => {
    if (!surface || !thread || typeof ResizeObserver === "undefined") return;
    // Cached history renders before attachments and the composer finish sizing.
    // Follow the final layout as well as message changes, unless the reader left
    // the bottom or is restoring a history location.
    const observer = new ResizeObserver(() => {
      if (messagesLoaded.value && stickToBottom.value) void scrollDown();
    });
    observer.observe(surface);
    observer.observe(thread);
    onCleanup(() => observer.disconnect());
  },
  { flush: "post" },
);
function detachScroll() {
  stickToBottom.value = false;
  bottomFollower.cancel();
}
function onWheel(event: WheelEvent) {
  if (event.deltaY < 0) detachScroll();
}
function onTouchStart(event: TouchEvent) {
  touchY = event.touches[0]?.clientY;
}
function onTouchMove(event: TouchEvent) {
  const current = event.touches[0]?.clientY;
  if (current !== undefined && touchY !== undefined && current > touchY + 2)
    detachScroll();
  touchY = current;
}
function stopPetTyping() {
  if (petTypingTimer !== undefined) clearTimeout(petTypingTimer);
  petTypingTimer = undefined;
  petTyping.value = false;
}
function onComposerInput(event: Event) {
  mentions.sync();
  stopPetTyping();
  // v-model waits for compositionend; pre-edit text should still get feedback.
  const value =
    event.target instanceof HTMLTextAreaElement
      ? event.target.value
      : draft.value;
  if (value.trim()) noteConversationInput(id.value);
  if (conversation.value?.chatPetEnabled !== true || running.value || !value)
    return;
  petTyping.value = true;
  petTypingTimer = setTimeout(stopPetTyping, 1800);
}
function signalPet(kind: PetSignal["kind"]) {
  if (
    conversation.value?.chatPetEnabled !== true ||
    document.hidden ||
    historyOpen.value ||
    locatedMessageId.value
  )
    return;
  petSignal.value = { kind, sequence: ++petSignalSequence };
}
function displayMessages(next: Message[], animateIncoming = true) {
  animateIncoming &&= !hydratingMessages;
  if (!animateIncoming) {
    for (const message of next) animatedMessageIds.value.delete(message.id);
  }
  if (messagesLoaded.value && animateIncoming) {
    const previous = new Map(
      messages.value.map((message) => [message.id, message]),
    );
    for (const message of next) {
      const old = previous.get(message.id);
      if (
        !message.hidden &&
        message.conversationId === id.value &&
        (message.content.trim() || message.attachments?.length)
      ) {
        if (
          message.senderType === "user" &&
          message.status === "sent" &&
          !seenMessageIds.has(message.id)
        )
          signalPet("sent");
        else if (
          message.senderType === "assistant" &&
          message.status === "sent" &&
          (!seenMessageIds.has(message.id) || (old && old.status !== "sent"))
        )
          signalPet("received");
      }
      if (
        message.senderType === "assistant" &&
        (!seenMessageIds.has(message.id) ||
          (old && message.status === "streaming" && old.status !== "streaming"))
      ) {
        animatedMessageIds.value.add(message.id);
        if (message.status === "streaming")
          stoppedBubbleIds.value.delete(message.id);
      }
    }
  }
  for (const message of next) seenMessageIds.add(message.id);
  messagesLoaded.value = true;
  messages.value = next;
}
function displayedMessageSignatures() {
  return new Map(
    visibleMessages.value.map((message) => [
      message.id,
      JSON.stringify([message.content, message.status, message.attachments]),
    ]),
  );
}
async function markDisplayedMessagesRead(
  snapshot: string,
  sequence: number,
  accountId: string | undefined,
  lastMessageAt: number,
  unreadRevision: number,
) {
  if (
    sequence !== readSequence ||
    snapshot !== id.value ||
    accountId !== activeAccountId() ||
    !conversation.value ||
    !isConversationBeingRead(snapshot)
  )
    return;
  const signatures = displayedMessageSignatures();
  if (!conversation.value.unread) {
    confirmedReadMessages = signatures;
    confirmedUnreadRevision = unreadRevision;
    return;
  }
  // A metadata-only change must preserve a manual unread marker on this page.
  if (
    confirmedReadMessages &&
    confirmedUnreadRevision !== unreadRevision &&
    [...signatures].every(
      ([messageId, signature]) =>
        confirmedReadMessages?.get(messageId) === signature,
    )
  )
    return;
  const readThrough = messages.value.reduce(
    (latest, message) => Math.max(latest, message.createdAt),
    lastMessageAt,
  );
  const accepted = await store
    .markConversationRead(snapshot, readThrough, unreadRevision)
    .catch(() => false);
  if (
    accepted &&
    sequence === readSequence &&
    snapshot === id.value &&
    accountId === activeAccountId()
  ) {
    confirmedReadMessages = signatures;
    confirmedUnreadRevision = unreadRevision;
  }
}
async function loadMessages(older = false, animateIncoming = true) {
  if (!conversation.value) return;
  if (!older && (historyOpen.value || locatedMessageId.value)) {
    mergeRuntimeMessages(animateIncoming);
    return;
  }
  const snapshot = id.value,
    sequence = ++readSequence,
    accountId = activeAccountId(),
    lastMessageAt = conversation.value.lastMessageAt,
    unreadRevision = conversation.value.unreadRevision ?? 0;
  const first = messages.value[0];
  const historyStart = !older && hasOlder.value ? first : undefined;
  const withinHistory = (message: Message) =>
    !historyStart || compareMessages(message, historyStart) >= 0;
  if (
    !older &&
    !conversation.value.unread &&
    displayedUnreadRevision === unreadRevision
  ) {
    const live = getLiveMessages(snapshot);
    if (live) {
      const visibleLive = live.filter(withinHistory);
      const liveIds = new Set(visibleLive.map((message) => message.id));
      displayMessages(
        [
          ...messages.value.filter((message) => !liveIds.has(message.id)),
          ...visibleLive.map((message) => ({ ...message })),
        ].sort(compareMessages),
        animateIncoming,
      );
      await scrollDown();
      await markDisplayedMessagesRead(
        snapshot,
        sequence,
        accountId,
        lastMessageAt,
        unreadRevision,
      );
      return;
    }
  }
  // Metadata refreshes must keep the history pages the user already expanded.
  const pageSize = older ? 50 : Math.max(50, messages.value.length);
  const chunk: Message[] = [];
  let cursor =
    older && first ? { createdAt: first.createdAt, id: first.id } : undefined;
  while (chunk.length < pageSize) {
    const limit = Math.min(1000, pageSize - chunk.length);
    const page = await repository.messages(snapshot, cursor, limit);
    if (
      sequence !== readSequence ||
      snapshot !== id.value ||
      accountId !== activeAccountId()
    )
      return;
    chunk.unshift(...page);
    if (page.length < limit || !page[0]) break;
    cursor = { createdAt: page[0].createdAt, id: page[0].id };
  }
  if (
    sequence !== readSequence ||
    snapshot !== id.value ||
    accountId !== activeAccountId()
  )
    return;
  const cached = !older ? repository.cachedMessages(snapshot) : undefined;
  if (cached && cached.messages.length >= chunk.length)
    chunk.splice(0, chunk.length, ...cached.messages);
  // The reply engine can cache more history than the reader has opened.
  const page = chunk.filter(withinHistory);
  // 数据库读取期间可能又收到流式分片，以实时缓冲为准。
  const live = getLiveMessages(snapshot)?.filter(withinHistory);
  if (live && !older)
    displayMessages(
      [
        ...page.filter(
          (message) => !live.some((item) => item.id === message.id),
        ),
        ...live.map((message) => ({ ...message })),
      ].sort(compareMessages),
      animateIncoming,
    );
  else
    displayMessages(
      older
        ? [
            ...chunk,
            ...messages.value.filter((m) => !chunk.some((c) => c.id === m.id)),
          ]
        : [
            ...page,
            ...getEphemeralMessages(snapshot).filter(
              (m) => withinHistory(m) && !page.some((c) => c.id === m.id),
            ),
          ].sort(compareMessages),
      !older && animateIncoming,
    );
  if (!historyStart)
    hasOlder.value = cached ? !cached.complete : chunk.length === pageSize;
  if (!older) {
    displayedUnreadRevision = unreadRevision;
    await scrollDown();
    await markDisplayedMessagesRead(
      snapshot,
      sequence,
      accountId,
      lastMessageAt,
      unreadRevision,
    );
  } else if (!conversation.value?.unread && !document.hidden) {
    confirmedReadMessages = displayedMessageSignatures();
    confirmedUnreadRevision = unreadRevision;
  }
}
async function refreshMessages(older = false, animateIncoming = true) {
  const conversationId = id.value;
  const account = activeAccountId();
  const loading = loadMessages(older, animateIncoming);
  const sequence = readSequence;
  const loaded = await loading.then(
    () => true,
    () => false,
  );
  if (
    sequence === readSequence &&
    conversationId === id.value &&
    account === activeAccountId()
  )
    messageReadFailure.value = loaded ? undefined : older ? "older" : "latest";
  return loaded;
}
function resize() {
  if (!textarea.value) return;
  // Keep the viewport steady while the cleared draft is being saved locally.
  if (acceptingSubmission.value && !draft.value) return;
  textarea.value.style.height = "auto";
  textarea.value.style.height =
    Math.min(textarea.value.scrollHeight, 155) + "px";
}
function insertEmoji(value: string) {
  if (composerLocked.value) return;
  // 在当前光标处插入，避免打断用户已经写好的消息。
  const start = textarea.value?.selectionStart ?? draft.value.length;
  const end = textarea.value?.selectionEnd ?? start;
  draft.value = draft.value.slice(0, start) + value + draft.value.slice(end);
  void nextTick(() => {
    if (!route.meta.stickerPanel)
      textarea.value?.focus({ preventScroll: true });
    textarea.value?.setSelectionRange(
      start + value.length,
      start + value.length,
    );
  });
}
function showHistory() {
  for (const messageId of pendingBubbleIds.value)
    stoppedBubbleIds.value.add(messageId);
  releasePresentationWaiters();
  readSequence++;
  mentions.close();
  historyLocationError.value = "";
  historyOpen.value = true;
}
function changeHistoryKeyword(value: string) {
  if (historyKeyword.value === value) return;
  historyKeyword.value = value;
  // A result chosen for the previous query must not close or move the new search.
  readSequence++;
  historyLocating.value = false;
  historyLocationError.value = "";
}
function mergeRuntimeMessages(animateIncoming = true) {
  const snapshot = id.value;
  const merged = new Map(
    messages.value
      .filter((message) => message.conversationId === snapshot)
      .map((message) => [message.id, message]),
  );
  for (const message of [
    ...getEphemeralMessages(snapshot),
    ...(getLiveMessages(snapshot) ?? []),
  ]) {
    if (message.conversationId === snapshot)
      merged.set(message.id, { ...message });
  }
  displayMessages([...merged.values()].sort(compareMessages), animateIncoming);
}
function closeHistory() {
  readSequence++;
  historyOpen.value = false;
  historyLocating.value = false;
  historyLocationError.value = "";
  mergeRuntimeMessages();
  if (!messages.value.length) void refreshMessages();
}
async function locateMessage(messageId: string) {
  const snapshot = id.value;
  const query = historyKeyword.value.trim();
  const sequence = ++readSequence;
  historyLocating.value = true;
  historyLocationError.value = "";
  try {
    const chunk = await repository.messagesAround(snapshot, messageId, 25);
    if (snapshot !== id.value || sequence !== readSequence) return;
    const local = [
      ...getEphemeralMessages(snapshot),
      ...(getLiveMessages(snapshot) ?? []),
    ];
    const target =
      chunk.find(
        (message) =>
          message.id === messageId && message.conversationId === snapshot,
      ) ??
      local.find(
        (message) =>
          message.id === messageId && message.conversationId === snapshot,
      );
    if (!target) {
      historyLocationError.value = "这条消息已不存在，请重新搜索。";
      return;
    }
    displayMessages(
      chunk.filter((message) => message.conversationId === snapshot),
      false,
    );
    mergeRuntimeMessages(false);
    hasOlder.value =
      chunk.findIndex((message) => message.id === messageId) >= 25;
    stickToBottom.value = false;
    locatedMessageId.value = messageId;
    locatedKeyword.value = query;
    highlightedMessageId.value = messageId;
    historyOpen.value = false;
    await nextTick();
    if (snapshot !== id.value || sequence !== readSequence) return;
    const element = document.getElementById("message-" + messageId);
    element?.scrollIntoView?.({ block: "center", behavior: "smooth" });
    element?.focus({ preventScroll: true });
  } catch (cause) {
    if (snapshot === id.value && sequence === readSequence)
      historyLocationError.value = safeError(cause).safeMessage;
  } finally {
    if (snapshot === id.value && sequence === readSequence)
      historyLocating.value = false;
  }
}
async function returnToLatest() {
  const snapshot = id.value;
  const operation = operationSequence;
  // 终止历史定位的平滑滚动，避免其滚动事件在读取期间解除跟随状态。
  if (list.value)
    list.value.scrollTo?.({ top: list.value.scrollTop, behavior: "instant" });
  locatedMessageId.value = "";
  locatedKeyword.value = "";
  highlightedMessageId.value = "";
  stickToBottom.value = true;
  if (!(await refreshMessages(false, false))) return;
  if (
    snapshot !== id.value ||
    operation !== operationSequence ||
    historyOpen.value ||
    locatedMessageId.value
  )
    return;
  // 读取与重绘可能产生 scroll 事件；按钮的明确意图以完成后的滚动为准。
  stickToBottom.value = true;
  await scrollDown(true);
}
function chooseMention(personaId: string) {
  const snapshot = id.value;
  const position = mentions.choose(personaId);
  if (position === undefined) return;
  void nextTick(() => {
    if (snapshot !== id.value || running.value) return;
    textarea.value?.focus({ preventScroll: true });
    textarea.value?.setSelectionRange(position, position);
    resize();
  });
}
function activateAvatarMention(personaId?: string) {
  mentions.show(personaId);
  if (space.value && personaId) chooseMention(personaId);
}
watch([draft, acceptingSubmission], resize, { flush: "post" });
watch(
  () => [id.value, store.ready] as const,
  ([conversationId], _previous, onCleanup) => {
    const releaseReader = registerConversationReader(
      conversationId,
      () =>
        !!list.value &&
        stickToBottom.value &&
        !historyOpen.value &&
        !locatedMessageId.value,
    );
    const releasePresenter = registerReplyPresenter(
      conversationId,
      presentReply,
    );
    onCleanup(() => {
      releaseReader();
      releasePresenter();
      releasePresentationWaiters();
    });
  },
  { immediate: true, flush: "sync" },
);
function openInfo() {
  rememberInfoDraft(id.value, {
    text: draft.value,
    attachments: attachments.value,
    reply: replying.value,
    scrollTop: list.value?.scrollTop,
  });
  void router.push("/chats/" + encodeURIComponent(id.value) + "/info");
}
watch(
  id,
  async (_current, _previous, onCleanup) => {
    let active = true;
    onCleanup(() => {
      active = false;
    });
    const snapshot = id.value;
    bottomFollower.reset();
    positionedMessages = false;
    hydratingMessages = true;
    revealRequested = false;
    lastScrollTop = 0;
    const infoDraft = takeInfoDraft(snapshot);
    // 会话切换只清理当前页面状态，底层请求仍可在原会话继续。
    operationSequence++;
    sending.value = false;
    acceptingSubmission.value = false;
    pendingSubmissions.value = 0;
    submissionFailure.value = undefined;
    messageReadFailure.value = undefined;
    submissionSequence++;
    messagesLoaded.value = false;
    displayedUnreadRevision = undefined;
    confirmedReadMessages = undefined;
    confirmedUnreadRevision = undefined;
    seenMessageIds.clear();
    animatedMessageIds.value = new Set();
    pendingBubbleIds.value = new Set();
    stoppedBubbleIds.value = new Set();
    messages.value = [];
    hasOlder.value = false;
    draft.value = "";
    attachments.value = [];
    mediaBusy.value = false;
    stopPetTyping();
    petSignal.value = undefined;
    error.value = "";
    mentions.close();
    mentions.cancelPress();
    historyOpen.value = false;
    historyKeyword.value = "";
    locatedMessageId.value = "";
    locatedKeyword.value = "";
    highlightedMessageId.value = "";
    historyLocationError.value = "";
    historyLocating.value = false;
    replying.value = undefined;
    cropBackground.value = false;
    stickToBottom.value = true;
    if (infoDraft) {
      draft.value = infoDraft.text;
      attachments.value = infoDraft.attachments;
      replying.value = infoDraft.reply;
      stickToBottom.value = false;
    }
    const cached = repository.cachedMessages(snapshot);
    if (cached) {
      displayMessages(cached.messages, false);
      hasOlder.value = !cached.complete;
      mergeRuntimeMessages(false);
    } else if (
      getLiveMessages(snapshot)?.length ||
      getEphemeralMessages(snapshot).length
    ) {
      mergeRuntimeMessages(false);
    }
    await refreshMessages(false, false);
    if (!active || snapshot !== id.value) return;
    hydratingMessages = false;
    if (snapshot === id.value && infoDraft?.scrollTop !== undefined) {
      await nextTick();
      if (list.value) {
        list.value.scrollTop = infoDraft.scrollTop;
        // Restoring the same position need not emit scroll (for example 0 in
        // a short chat). Recompute reading state explicitly after returning.
        stickToBottom.value =
          Math.abs(
            list.value.scrollHeight -
              list.value.scrollTop -
              list.value.clientHeight,
          ) < 100;
        if (conversation.value && displayedUnreadRevision !== undefined)
          await markDisplayedMessagesRead(
            snapshot,
            readSequence,
            activeAccountId(),
            conversation.value.createdAt,
            displayedUnreadRevision,
          );
      }
    }
  },
  { immediate: true },
);
watch(
  () => route.query.action,
  async (value) => {
    if (
      typeof value !== "string" ||
      !conversationActions.includes(value as ConversationAction)
    )
      return;
    const snapshot = id.value,
      sequence = operationSequence;
    const query = { ...route.query };
    delete query.action;
    await router.replace({ path: route.path, query, hash: route.hash });
    if (snapshot !== id.value || sequence !== operationSequence) return;
    if (!(await refreshMessages())) return;
    if (snapshot !== id.value || sequence !== operationSequence) return;
    if (value === "history") showHistory();
    else if (value === "background") cropBackground.value = true;
    else if (value === "reset-background") await saveBackground("");
    else if (value === "summary") await summarize();
    else if (value === "export") await exportChat();
  },
  { immediate: true },
);
watch(
  () => chatRuntime.revision,
  () => {
    if (!deletingMessage.value) void refreshMessages();
  },
);
watch(
  () => store.conversations,
  () => {
    if (!deletingMessage.value) void refreshMessages();
  },
);
function onScroll() {
  mentions.cancelPress();
  if (!list.value) return;
  if (stickToBottom.value && bottomFollower.ownsScroll()) {
    lastScrollTop = list.value.scrollTop;
    return;
  }
  // 阅读更早消息时不强制跳回底部。
  const wasAtBottom = stickToBottom.value;
  const distance =
    list.value.scrollHeight - list.value.scrollTop - list.value.clientHeight;
  if (distance > 2 && list.value.scrollTop < lastScrollTop - 1) detachScroll();
  else stickToBottom.value = distance < (wasAtBottom ? 100 : 2);
  lastScrollTop = list.value.scrollTop;
  if (!wasAtBottom && stickToBottom.value) void refreshMessages();
}
function onKeyboardChange() {
  void scrollDown(!bottomFollower.active);
}
function dismissComposerFromChat(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    !(event.target instanceof Element) ||
    event.target.closest(
      'button, a, input, textarea, select, [role="button"], .conversation-pet',
    ) ||
    window.getSelection()?.isCollapsed === false
  )
    return;
  textarea.value?.blur();
  mentions.close();
  if (!route.meta.stickerPanel) return;
  const target = `/chats/${encodeURIComponent(id.value)}`;
  if (router.options.history.state.back === target) router.back();
  else void router.replace(target);
}
function onVisibilityChange() {
  presentationVisible.value = !document.hidden;
  if (document.hidden) releasePresentationWaiters();
  if (!document.hidden) void refreshMessages();
}
function beginOperation() {
  const sequence = ++operationSequence,
    snapshot = id.value,
    account = activeAccountId();
  stopPetTyping();
  sending.value = true;
  error.value = "";
  submissionFailure.value = undefined;
  stickToBottom.value = true;
  locatedMessageId.value = "";
  locatedKeyword.value = "";
  highlightedMessageId.value = "";
  // 返回同一会话也不能接收此前失效操作的回写。
  return () =>
    sequence === operationSequence &&
    snapshot === id.value &&
    account === activeAccountId();
}
function keepComposerFocus(event: PointerEvent) {
  // Keep an open keyboard through Send without reopening a dismissed keyboard.
  if (event.button === 0 && document.activeElement === textarea.value)
    event.preventDefault();
}
async function send() {
  const chat = conversation.value,
    text = draft.value.trim();
  if (
    !chat ||
    (!text && !attachments.value.length) ||
    composerLocked.value ||
    mediaBusy.value
  )
    return;
  const selectedAttachments = attachments.value.map((attachment) => ({
    ...attachment,
  }));
  const selectedDraftAttachments = new Set(attachments.value);
  const selectedMentions = [...mentionIds.value];
  if (space.value?.turnPolicy === "mention" && !selectedMentions.length) {
    error.value = "请选择发言 AI。";
    return;
  }
  const sequence = operationSequence,
    submission = ++submissionSequence,
    conversationId = id.value,
    account = activeAccountId();
  const isCurrent = () =>
    sequence === operationSequence &&
    conversationId === id.value &&
    account === activeAccountId();
  pendingSubmissions.value++;
  acceptingSubmission.value = true;
  stopPetTyping();
  error.value = "";
  submissionFailure.value = undefined;
  stickToBottom.value = true;
  locatedMessageId.value = "";
  locatedKeyword.value = "";
  highlightedMessageId.value = "";
  const existingMessageIds = new Set(
    messages.value.map((message) => message.id),
  );
  const replyTo = replying.value ? { ...replying.value } : undefined;
  const rawDraft = draft.value;
  mentions.close();
  draft.value = "";
  const clearedDraftRevision = draftRevision;
  replying.value = undefined;
  let accepted = false;
  let acceptedPromptId: string | undefined;
  const clearAcceptedAttachments = (promptId?: string, prompt?: Message) => {
    if (promptId) acceptedPromptId = promptId;
    if (accepted) return;
    accepted = true;
    if (isCurrent()) {
      // Render the saved bubble in the same update that shrinks the composer.
      if (
        prompt &&
        !messages.value.some((message) => message.id === prompt.id)
      ) {
        displayMessages([...messages.value, prompt].sort(compareMessages));
      }
      acceptingSubmission.value = false;
      attachments.value = attachments.value.filter(
        (attachment) => !selectedDraftAttachments.has(attachment),
      );
    }
  };
  try {
    await sendMessage({ ...chat }, text, {
      batch: true,
      onAccepted: clearAcceptedAttachments,
      mentionPersonaIds: selectedMentions,
      ...(replyTo ? { replyTo } : {}),
      ...(selectedAttachments.length
        ? { attachments: selectedAttachments }
        : {}),
    });
    await store.refresh();
    if (isCurrent()) await refreshMessages();
  } catch (e) {
    if (isCurrent()) {
      await loadMessages().catch(() => undefined);
      if (!isCurrent()) return;
      const savedPrompt = messages.value.find(
        (m) =>
          m.senderType === "user" &&
          (!acceptedPromptId || m.id === acceptedPromptId) &&
          m.content === text &&
          (m.attachments ?? []).map((attachment) => attachment.id).join(",") ===
            selectedAttachments.map((attachment) => attachment.id).join(",") &&
          !existingMessageIds.has(m.id),
      );
      const failure = safeError(e);
      if (failure.code !== "CANCELLED" && submission === submissionSequence) {
        submissionFailure.value = {
          kind: accepted || savedPrompt ? "reply" : "send",
          detail: failure.safeMessage,
          code: failure.code,
          text,
          attachments: selectedAttachments,
          draftAttachments: selectedDraftAttachments,
          mentionPersonaIds: selectedMentions,
          replyTo,
          promptId: acceptedPromptId ?? savedPrompt?.id,
        };
        signalPet("error");
      }
      if (!accepted && !savedPrompt) {
        if (draftRevision === clearedDraftRevision) {
          draft.value = rawDraft;
          mentions.restore(selectedMentions);
          replying.value = replyTo;
        }
      } else {
        clearAcceptedAttachments();
      }
    }
  } finally {
    if (isCurrent()) {
      pendingSubmissions.value--;
      if (!accepted) acceptingSubmission.value = false;
    }
  }
}
function onKey(event: KeyboardEvent) {
  if (mentions.keydown(event)) {
    if (event.key === "Enter") {
      event.preventDefault();
      const person = mentionPeople.value[mentionActive.value];
      if (person) chooseMention(person.id);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      void nextTick(() =>
        document
          .getElementById("mention-option-" + mentionActive.value)
          ?.scrollIntoView?.({ block: "nearest" }),
      );
    }
    return;
  }
  if (
    event.key === "Enter" &&
    !event.shiftKey &&
    !event.isComposing &&
    !mentions.composing.value &&
    event.keyCode !== 229 &&
    store.settings.enterToSend
  ) {
    event.preventDefault();
    void send();
  }
}
async function retry(message: Message) {
  const chat = conversation.value;
  if (!chat || running.value) return;
  const isCurrent = beginOperation();
  const submission = ++submissionSequence;
  try {
    await retryMessage({ ...chat }, { ...message });
    if (isCurrent()) await refreshMessages();
  } catch (cause) {
    if (isCurrent()) {
      await loadMessages().catch(() => undefined);
      const failure = safeError(cause);
      if (
        isCurrent() &&
        submission === submissionSequence &&
        failure.code !== "CANCELLED"
      )
        submissionFailure.value = {
          kind: "reply",
          message,
          detail: failure.safeMessage,
          code: failure.code,
        };
    }
  } finally {
    if (isCurrent()) sending.value = false;
  }
}
async function retryFailedSubmission() {
  const failure = currentFailure.value;
  if (!failure || running.value) return;
  if (failure.message) {
    await retry(failure.message);
    return;
  }
  const chat = conversation.value;
  if (!chat || failure.text === undefined) return;
  const isCurrent = beginOperation();
  const submission = ++submissionSequence;
  const selectedDraftRevision = draftRevision;
  const sameDraft = draft.value.trim() === failure.text;
  let accepted = failure.kind === "reply";
  acceptingSubmission.value = !accepted;
  const onAccepted = () => {
    accepted = true;
    if (!isCurrent()) return;
    acceptingSubmission.value = false;
    attachments.value = attachments.value.filter(
      (attachment) => !failure.draftAttachments?.has(attachment),
    );
    if (sameDraft && draftRevision === selectedDraftRevision) {
      draft.value = "";
      if (replying.value?.messageId === failure.replyTo?.messageId)
        replying.value = undefined;
    }
  };
  try {
    await sendMessage({ ...chat }, failure.text, {
      attachments: failure.attachments,
      mentionPersonaIds: failure.mentionPersonaIds,
      replyTo: failure.replyTo,
      ...(failure.kind === "reply" && failure.promptId
        ? { retry: true, retryUserId: failure.promptId }
        : { onAccepted }),
    });
    await store.refresh();
    if (isCurrent()) await refreshMessages();
  } catch (cause) {
    if (isCurrent()) {
      await loadMessages().catch(() => undefined);
      const next = safeError(cause);
      if (
        isCurrent() &&
        submission === submissionSequence &&
        next.code !== "CANCELLED"
      )
        submissionFailure.value = {
          ...failure,
          kind: accepted ? "reply" : "send",
          detail: next.safeMessage,
          code: next.code,
        };
    }
  } finally {
    if (isCurrent()) {
      sending.value = false;
      acceptingSubmission.value = false;
    }
  }
}
async function summarize() {
  const chat = conversation.value;
  if (!chat || running.value || !visibleMessages.value.length) return;
  const isCurrent = beginOperation();
  try {
    await sendMessage({ ...chat }, "", { summary: true });
    if (isCurrent()) await refreshMessages();
  } catch {
    if (isCurrent()) await loadMessages().catch(() => undefined);
  } finally {
    if (isCurrent()) sending.value = false;
  }
}
function selectedMessageText(message: Message) {
  if (actionMessageId.value === message.id && selectedActionText.value)
    return selectedActionText.value;
  const selection = window.getSelection();
  const selected = selection?.toString().trim();
  const article = document.getElementById("message-" + message.id);
  return selected &&
    selection?.anchorNode &&
    selection.focusNode &&
    article?.contains(selection.anchorNode) &&
    article.contains(selection.focusNode)
    ? selected
    : undefined;
}
async function copy(message: Message, selected = selectedMessageText(message)) {
  const snapshot = id.value;
  const account = activeAccountId();
  try {
    await navigator.clipboard.writeText(selected ?? message.content);
    if (snapshot === id.value && account === activeAccountId())
      store.notify("已复制", "success");
  } catch {
    if (snapshot === id.value && account === activeAccountId())
      store.notify("复制失败，请重试或检查剪贴板权限。", "error");
  }
}
function edit(message: Message) {
  draft.value = message.content;
  attachments.value = (message.attachments ?? [])
    .filter((attachment) => attachment.kind !== "audio")
    .map((attachment) => ({ ...attachment }));
  mentions.restore(message.mentionPersonaIds ?? []);
  replying.value = message.replyTo ? { ...message.replyTo } : undefined;
  void nextTick(() => {
    textarea.value?.focus({ preventScroll: true });
    resize();
  });
}
function quote(message: Message, selected = selectedMessageText(message)) {
  if (
    running.value ||
    (!message.content.trim() && !message.attachments?.length)
  )
    return;
  replying.value = {
    messageId: message.id,
    senderName: (message.senderType === "user"
      ? store.settings.userName
      : sender(message)?.name || "AI 伙伴"
    ).slice(0, 100),
    content: (selected
      ? selected
      : message.content ||
        message.attachments
          ?.map((attachment) =>
            attachment.kind === "sticker"
              ? "[表情；引用摘要不含图片内容]"
              : attachment.kind === "audio"
                ? "[语音]"
                : "[图片]",
          )
          .join(" ") ||
        ""
    ).slice(0, 4000),
  };
  void nextTick(() => textarea.value?.focus({ preventScroll: true }));
}
function selectMessageAction(action: ContextActionId) {
  const message = actionMessage.value;
  if (
    !message ||
    message.conversationId !== id.value ||
    running.value ||
    deletingMessage.value ||
    ["sending", "streaming"].includes(message.status) ||
    !messageMenuActions.value.some(
      (item) => item.id === action && !item.disabled,
    )
  )
    return;
  if (action === "delete") {
    void removeMessage();
    return;
  }
  const selected = selectedMessageText(message);
  if (action === "copy") {
    void copy(message, selected);
    messageActions.close();
  } else {
    messageActions.close(false);
    if (action === "quote") quote(message, selected);
    else if (action === "edit") edit(message);
    else if (action === "retry") void retry(message);
  }
}
async function removeMessage() {
  const message = actionMessage.value;
  if (!message || running.value || deletingMessage.value) return;
  const snapshot = id.value;
  const operation = operationSequence;
  messageActions.close();
  deletingMessage.value = true;
  try {
    await deleteMessage(snapshot, message.id);
    if (snapshot === id.value && operation === operationSequence) {
      readSequence++;
      messages.value = messages.value.filter((item) => item.id !== message.id);
      if (replying.value?.messageId === message.id) replying.value = undefined;
      if (highlightedMessageId.value === message.id)
        highlightedMessageId.value = "";
    }
    await store.refresh();
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "删除消息失败，请重试。",
      "error",
    );
  } finally {
    await nextTick();
    deletingMessage.value = false;
  }
}
async function saveBackground(background: string) {
  const snapshot = id.value;
  if (backgroundSaving.value || (background && !isChatBackground(background)))
    return;
  backgroundSaving.value = true;
  try {
    await repository.setConversationBackground(snapshot, background);
    await store.refresh();
    if (snapshot === id.value) {
      cropBackground.value = false;
    }
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "背景保存失败，请重试。",
      "error",
    );
  } finally {
    backgroundSaving.value = false;
  }
}
async function exportChat() {
  if (!conversation.value) return;
  const snapshot = id.value;
  try {
    // 完整导出逐页读取的历史，合并未持久化的本次消息。
    const all: Message[] = [];
    let cursor: Pick<Message, "createdAt" | "id"> | undefined;
    while (true) {
      const page = await repository.messages(snapshot, cursor, 500);
      all.unshift(...page);
      if (page.length < 500) break;
      cursor = page[0];
    }
    const live = getLiveMessages(snapshot) ?? getEphemeralMessages(snapshot);
    const merged = new Map(all.map((m) => [m.id, m]));
    for (const message of live) merged.set(message.id, message);
    const exported = [...merged.values()]
      .filter((message) => !message.hidden)
      .sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const text =
      "# " +
      conversation.value?.title +
      "\n\n" +
      exported
        .map(
          (m) =>
            "### " +
            (m.senderType === "user"
              ? store.settings.userName
              : sender(m)?.name || "AI") +
            "\n\n" +
            m.content +
            (m.attachments?.length
              ? "\n\n" +
                m.attachments
                  .map(
                    (attachment) =>
                      `[${attachment.kind === "sticker" ? "表情" : attachment.kind === "audio" ? "语音" : "图片"}：${attachment.name}]（媒体请通过完整备份导出）`,
                  )
                  .join("\n")
              : ""),
        )
        .join("\n\n");
    await exportTextFile({
      content: text,
      filename: (conversation.value?.title || "对话") + ".md",
      mimeType: "text/markdown;charset=utf-8",
    });
  } catch (cause) {
    store.notify(
      cause instanceof Error ? cause.message : "导出对话失败，请重试。",
      "error",
    );
  }
}
function closeMentionOutside(event: Event) {
  if (
    event.target instanceof Element &&
    !event.target.closest(".mention-avatar")
  )
    mentions.cancelPress();
  if (
    event.target instanceof Element &&
    !event.target.closest(
      ".mention-picker, .composer textarea, .mention-avatar",
    )
  )
    mentions.close();
}
function onMenuKeydown(event: KeyboardEvent) {
  if (event.key === "Escape" && mentionOpen.value) {
    mentions.close();
    textarea.value?.focus({ preventScroll: true });
    event.preventDefault();
    return;
  }
}
onMounted(() => {
  const appRoot = document.getElementById("app");
  // Confirm pending messages when a preview or announcement closes and the
  // latest messages become visible again.
  readingObserver = new MutationObserver(() => {
    if (conversation.value?.unread && isConversationBeingRead(id.value))
      void refreshMessages();
  });
  readingObserver.observe(document.body, { childList: true });
  if (appRoot) {
    readingObserver.observe(appRoot, {
      attributes: true,
      attributeFilter: ["inert"],
    });
  }
  window.addEventListener("stellatalk:keyboard", onKeyboardChange);
  document.addEventListener("keydown", onMenuKeydown);
  document.addEventListener("pointerdown", closeMentionOutside);
  document.addEventListener("scroll", mentions.cancelPress, true);
  document.addEventListener("visibilitychange", onVisibilityChange);
});
onBeforeUnmount(() => {
  bottomFollower.reset();
  releasePresentationWaiters();
  readingObserver?.disconnect();
  stopPetTyping();
  window.removeEventListener("stellatalk:keyboard", onKeyboardChange);
  readSequence++;
  operationSequence++;
  document.removeEventListener("keydown", onMenuKeydown);
  document.removeEventListener("pointerdown", closeMentionOutside);
  document.removeEventListener("scroll", mentions.cancelPress, true);
  document.removeEventListener("visibilitychange", onVisibilityChange);
});
</script>

<template>
  <div v-if="!conversation" class="empty-state">
    <MessageCircle :size="34" />
    <h2>对话不存在</h2>
    <RouterLink to="/chats" class="btn primary">返回聊天</RouterLink>
  </div>
  <section
    v-else
    class="conversation"
    :class="{
      'has-chat-background': !!personalBackground,
      'has-theme-background': !personalBackground && !!backgroundSource,
      'private-conversation': !space,
      'classic-bubbles': !combinedBubbleStyle,
    }"
    :style="backgroundStyle"
  >
    <BackgroundMedia
      v-if="backgroundSource && backgroundIsVideo"
      :src="backgroundSource"
      class="conversation-video-background"
    />
    <header class="conversation-header">
      <RouterLink
        to="/chats"
        class="btn icon back-link"
        aria-label="返回聊天列表"
        @click.prevent="navigateBack(router)"
        ><ArrowLeft :size="18" /></RouterLink
      ><UserAvatar
        :avatar="space ? space.icon : persona?.avatar"
        :name="conversation.title"
        :size="36"
      />
      <div class="conversation-title">
        <h1>
          {{ space ? conversation.title : persona?.name || conversation.title }}
        </h1>
        <p
          v-if="assistantTyping"
          class="conversation-typing"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {{ typingLabel }}
        </p>
        <p v-else-if="space">
          <UsersRound :size="12" />{{ groupMembers.length }} 位 AI ·
          {{
            space.turnPolicy === "moderator"
              ? "主持人模式"
              : space.turnPolicy === "mention"
                ? "用户点名"
                : "轮流发言"
          }}
        </p>
        <p v-else class="desktop-conversation-subtitle">
          <i class="status-dot"></i>{{ persona?.name || "AI 伙伴" }} ·
          {{ persona?.model || connection?.defaultModel || "尚未配置模型" }}
        </p>
      </div>
      <button
        class="btn icon"
        aria-label="更多对话操作"
        title="聊天信息"
        @click="openInfo"
      >
        <MoreHorizontal :size="20" />
      </button>
    </header>
    <div v-if="space" class="group-strip">
      <div class="member-avatars">
        <UserAvatar
          v-for="member in groupMembers"
          :key="member.id"
          :title="member.name"
          :avatar="member.avatar"
          :name="member.name"
          :size="24"
        />
      </div>
      <span>{{ groupMembers.map((m) => m.name).join("、") }}</span
      ><span class="group-budget">最多 {{ estimatedCalls }} 次调用</span>
    </div>
    <div v-if="locatedMessageId" class="history-location-bar">
      <span :title="locatedKeyword">
        {{ locatedKeyword ? `已定位“${locatedKeyword}”` : "已定位原消息" }}
      </span>
      <button class="btn small secondary" @click="showHistory">继续查找</button>
      <button class="btn small secondary" @click="returnToLatest">
        返回最新消息
      </button>
    </div>
    <div class="conversation-message-area" @click="dismissComposerFromChat">
      <div
        ref="list"
        class="messages-scroll"
        aria-live="polite"
        aria-relevant="additions text"
        :aria-busy="running || !messagesLoaded"
        @scroll="onScroll"
        @wheel.passive="onWheel"
        @touchstart.passive="onTouchStart"
        @touchmove.passive="onTouchMove"
      >
        <div ref="messageThread" class="message-thread">
          <button
            v-if="hasOlder"
            class="load-older"
            :disabled="running"
            @click="refreshMessages(true)"
          >
            加载更早的消息
          </button>
          <div
            v-if="messagesLoaded && !visibleMessages.length"
            class="conversation-empty"
          >
            <UserAvatar
              :avatar="space ? space.icon : persona?.avatar"
              :name="conversation.title"
              :size="52"
            />
            <p>发送消息，开始聊天</p>
          </div>
          <template
            v-for="(message, messageIndex) in visibleMessages"
            :key="message.id"
          >
            <time
              v-if="showMessageTime(messageIndex)"
              class="message-time"
              :datetime="new Date(message.createdAt).toISOString()"
              >{{ messageTime(message.createdAt) }}</time
            >
            <article
              :id="'message-' + message.id"
              tabindex="-1"
              class="message"
              :class="[
                'message-' + message.senderType,
                'message-' + message.status,
                { 'message-found': highlightedMessageId === message.id },
              ]"
            >
              <button
                v-if="message.senderType !== 'user'"
                class="message-avatar mention-avatar"
                type="button"
                :aria-label="'提及 ' + (sender(message)?.name || 'AI 伙伴')"
                :title="space ? '长按提及该成员' : '长按选择提及伙伴'"
                :disabled="running || !mentionCandidates.length"
                @pointerdown="
                  mentions.startPress(
                    $event,
                    message.senderPersonaId,
                    activateAvatarMention,
                  )
                "
                @pointermove="mentions.movePress"
                @pointerup="mentions.cancelPress"
                @pointercancel="mentions.cancelPress"
                @pointerleave="mentions.cancelPress"
                @contextmenu.prevent="
                  mentions.contextPress(
                    message.senderPersonaId,
                    activateAvatarMention,
                  )
                "
                @keydown.enter.prevent="
                  activateAvatarMention(message.senderPersonaId)
                "
                @keydown.space.prevent="
                  activateAvatarMention(message.senderPersonaId)
                "
              >
                <UserAvatar
                  :avatar="sender(message)?.avatar"
                  :name="sender(message)?.name || 'AI'"
                  :size="combinedBubbleStyle ? 38 : 36"
                />
              </button>
              <div
                class="message-body"
                :class="{ 'touch-actions': touchMessageSelection }"
                tabindex="0"
                aria-label="消息操作"
                aria-haspopup="menu"
                :aria-expanded="actionMessageId === message.id"
                @pointerdown="messageActions.startPress($event, message)"
                @pointermove="messageActions.movePress"
                @pointerup="messageActions.finishPress"
                @pointercancel="messageActions.cancelPress"
                @pointerleave="messageActions.cancelPress"
                @selectstart="messageActions.guardSelection"
                @contextmenu="messageActions.contextMenu($event, message)"
                @keydown="messageActions.keydown($event, message)"
              >
                <div class="message-meta">
                  <strong>{{
                    message.senderType === "user"
                      ? store.settings.userName
                      : sender(message)?.name || "AI 伙伴"
                  }}</strong
                  ><span>{{ time(message.createdAt) }}</span
                  ><span v-if="message.durationMs"
                    >{{ (message.durationMs / 1000).toFixed(1) }}s</span
                  >
                </div>
                <AgentToolActivity
                  v-if="
                    message.senderType === 'assistant' &&
                    visibleToolExecutions(message).length
                  "
                  :executions="visibleToolExecutions(message)"
                  :conversation-id="id"
                  @confirm="confirmAgentTool"
                />
                <div
                  v-if="
                    message.replyTo ||
                    message.content ||
                    message.attachments?.length
                  "
                  class="message-surface"
                  :class="{
                    'message-surface--combined': renderedMessages.get(
                      message.id,
                    )?.combined,
                  }"
                >
                  <blockquote
                    v-if="message.replyTo"
                    class="message-reply"
                    aria-label="引用消息"
                  >
                    <strong>{{ message.replyTo.senderName }}</strong>
                    <p>{{ message.replyTo.content }}</p>
                  </blockquote>
                  <MessageBubbles
                    v-if="message.content"
                    :bubbles="renderedMessages.get(message.id)?.bubbles ?? []"
                    :continuous="renderedMessages.get(message.id)?.combined"
                    :animate="animatedMessageIds.has(message.id)"
                    :streaming="message.status === 'streaming'"
                    :stopped="
                      !presentationVisible ||
                      stoppedBubbleIds.has(message.id) ||
                      (message.status === 'sent' &&
                        !runtime &&
                        !corePending &&
                        !sending) ||
                      ['cancelled', 'failed'].includes(message.status)
                    "
                    :speed="store.settings.replySpeed ?? 'natural'"
                    @pending="onBubblePending(message.id, $event)"
                    @reveal="onBubbleReveal(message.id)"
                    v-slot="{ html, index: bubbleIndex }"
                  >
                    <div
                      :key="bubbleIndex"
                      class="message-content markdown"
                      v-html="html"
                    ></div>
                  </MessageBubbles>
                  <MessageMedia
                    v-if="message.attachments?.length"
                    :attachments="message.attachments"
                  />
                </div>
                <p
                  v-if="message.errorMessage && message.status !== 'failed'"
                  class="message-error"
                >
                  {{ message.errorMessage }}
                </p>
                <div
                  v-if="
                    message.status !== 'streaming' &&
                    !pendingBubbleIds.has(message.id) &&
                    (status(message) ||
                      (showCacheUsage &&
                        message.status === 'sent' &&
                        (message.promptCacheHitTokens !== undefined ||
                          message.promptCacheMissTokens !== undefined)))
                  "
                  class="message-tools"
                >
                  <span v-if="status(message)" class="message-status">{{
                    status(message)
                  }}</span>
                  <div
                    v-if="
                      showCacheUsage &&
                      message.status === 'sent' &&
                      (message.promptCacheHitTokens !== undefined ||
                        message.promptCacheMissTokens !== undefined)
                    "
                    class="message-cache-tokens"
                  >
                    <span v-if="message.promptTokens !== undefined"
                      >输入 {{ message.promptTokens }}</span
                    >
                    <span v-if="message.promptCacheHitTokens !== undefined"
                      >缓存命中 {{ message.promptCacheHitTokens }}</span
                    >
                    <span v-if="message.promptCacheMissTokens !== undefined"
                      >未命中 {{ message.promptCacheMissTokens }}</span
                    >
                    <span v-if="message.completionTokens !== undefined"
                      >输出 {{ message.completionTokens }}</span
                    >
                  </div>
                </div>
                <span
                  v-else-if="
                    personalBackground &&
                    message.senderType === 'assistant' &&
                    message.status === 'sent' &&
                    !pendingBubbleIds.has(message.id) &&
                    (message.content || message.attachments?.length)
                  "
                  class="message-wallpaper-pill"
                  aria-hidden="true"
                ></span>
              </div>
              <UserAvatar
                v-if="message.senderType === 'user'"
                class="message-avatar self-avatar"
                :avatar="store.settings.userAvatar"
                :name="store.settings.userName"
                :size="combinedBubbleStyle ? 38 : 36"
              />
            </article>
          </template>
        </div>
      </div>
      <ConversationPet
        v-if="conversation.chatPetEnabled === true"
        :key="id"
        :pet-id="conversation.chatPetId"
        :custom-pet="conversation.customChatPet"
        :activity="petActivity"
        :signal="petSignal"
        :suspended="
          historyOpen ||
          cropBackground ||
          !!route.meta.stickerPanel ||
          !!actionMessageId
        "
        @unavailable="
          store.notify('会话宠物暂时无法显示，请关闭后重试。', 'error')
        "
      />
    </div>
    <div class="composer-area">
      <div v-if="messageReadFailure" class="composer-error" role="alert">
        <span>聊天记录暂时无法读取。</span>
        <button
          type="button"
          @click="refreshMessages(messageReadFailure === 'older')"
        >
          重试读取
        </button>
      </div>
      <div
        v-if="currentFailure"
        class="composer-error reply-failure"
        role="alert"
      >
        <span>{{ failureLabel }}。{{ currentFailure.detail }}</span>
        <button
          type="button"
          aria-label="重试失败消息"
          @click="retryFailedSubmission"
        >
          <RefreshCw :size="13" />重试
        </button>
      </div>
      <div v-if="error" class="composer-error" role="alert">
        {{ error }}
        <RouterLink to="/settings/connections">检查连接 →</RouterLink>
      </div>
      <div v-if="missingConfig" class="composer-error">
        <Settings2 :size="14" />伙伴还没有可用的 AI 连接。<RouterLink
          to="/settings/personas"
          >去配置 →</RouterLink
        >
      </div>
      <form class="composer" @submit.prevent="send">
        <section
          v-if="mentionOpen"
          class="mention-picker"
          aria-label="选择提及伙伴"
        >
          <header>
            <strong>选择提及伙伴</strong
            ><button
              type="button"
              aria-label="取消提及选择"
              @click="mentions.close"
            >
              <X :size="16" />
            </button>
          </header>
          <div id="mention-options" role="listbox" aria-label="可提及伙伴">
            <button
              v-for="(person, index) in mentionPeople"
              :id="'mention-option-' + index"
              :key="person.id"
              type="button"
              role="option"
              :aria-selected="mentionIds.includes(person.id)"
              :class="{ active: mentionActive === index }"
              @mousedown.prevent
              @click="chooseMention(person.id)"
            >
              <UserAvatar
                :avatar="person.avatar"
                :name="person.name"
                :size="34"
              /><span class="mention-person-details"
                ><strong>{{ person.name }}</strong
                ><small>{{ person.description || "AI 伙伴" }}</small></span
              ><Check v-if="mentionIds.includes(person.id)" :size="15" />
            </button>
            <p v-if="!mentionPeople.length" class="mention-empty">
              没有匹配的伙伴
            </p>
          </div>
        </section>
        <div v-if="replying" class="composer-reply" aria-label="正在引用">
          <div>
            <strong>回复 {{ replying.senderName }}</strong>
            <p>{{ replying.content }}</p>
          </div>
          <button
            type="button"
            aria-label="取消引用"
            @click="replying = undefined"
          >
            <X :size="16" />
          </button>
        </div>
        <MediaComposer
          v-slot="media"
          :key="id"
          v-model="attachments"
          :conversation-id="id"
          :persona="persona"
          :disabled="false"
          @library-changed="store.refresh"
          @error="error = $event"
          @emoji="insertEmoji"
          @busy="mediaBusy = $event"
        >
          <textarea
            ref="textarea"
            v-model="draft"
            aria-label="聊天消息"
            placeholder="发送消息…"
            rows="1"
            maxlength="100000"
            :aria-expanded="mentionOpen"
            :aria-controls="mentionOpen ? 'mention-options' : undefined"
            :aria-activedescendant="
              mentionOpen && mentionPeople.length
                ? 'mention-option-' + mentionActive
                : undefined
            "
            @input="onComposerInput"
            @focus="media.focusComposer()"
            @blur="(media.blurComposer(), stopPetTyping())"
            @beforeinput="mentions.beforeInput"
            @click="mentions.sync"
            @compositionstart="
              mentions.composing.value = true;
              mentions.close();
            "
            @compositionend="
              mentions.composing.value = false;
              nextTick(mentions.sync);
            "
            @keydown="onKey"
          ></textarea>
          <div class="composer-toolbar">
            <div class="composer-options">
              <div class="desktop-composer-tools">
                <button
                  type="button"
                  aria-label="总结聊天"
                  title="总结聊天"
                  :disabled="running || !visibleMessages.length"
                  @click="summarize"
                >
                  <FileText :size="20" />
                </button>
                <button
                  type="button"
                  aria-label="导出聊天"
                  title="导出聊天"
                  :disabled="!visibleMessages.length"
                  @click="exportChat"
                >
                  <Download :size="20" />
                </button>
              </div>
              <button
                v-if="space && runtime"
                type="button"
                class="composer-model skip-current"
                @click="skipCurrent(id)"
              >
                <SkipForward :size="12" />跳过当前
              </button>
              <span v-else class="composer-model"
                >✦
                {{
                  space
                    ? "群聊"
                    : persona?.model || connection?.defaultModel || "尚未配置"
                }}</span
              ><span
                v-if="targetHost"
                class="composer-host"
                :title="'消息会发送到 ' + targetHost"
                >{{ targetHost }}</span
              >
            </div>
            <div class="composer-send-actions">
              <button
                type="button"
                class="composer-media-button"
                aria-label="添加图片"
                title="添加图片"
                :disabled="media.busy || attachments.length >= 4"
                @click="media.openImages"
              >
                <ImagePlus :size="22" />
              </button>
              <button
                type="button"
                class="composer-media-button"
                aria-label="拍照"
                title="拍照"
                :disabled="media.busy || attachments.length >= 4"
                @click="media.openCamera"
              >
                <Camera :size="22" />
              </button>
              <button
                type="button"
                class="composer-media-button"
                :class="{ active: media.opened }"
                aria-label="打开表情包"
                title="表情"
                :aria-expanded="media.opened"
                :disabled="media.busy"
                @pointerdown="keepComposerFocus"
                @click="media.toggleStickers"
              >
                <Smile :size="22" />
              </button>
              <button
                class="send-button"
                type="submit"
                :disabled="
                  composerLocked ||
                  (!draft.trim() && !attachments.length) ||
                  missingConfig ||
                  mediaBusy
                "
                aria-label="发送消息"
                @pointerdown="keepComposerFocus"
              >
                <ArrowUp :size="19" /><span class="desktop-send-label"
                  >发送</span
                >
              </button>
            </div>
          </div>
        </MediaComposer>
      </form>
      <p v-if="!store.settings.historyEnabled" class="composer-footnote">
        新消息仅保留在当前页面
      </p>
    </div>
    <ChatBackgroundCropper
      v-if="cropBackground"
      :has-background="!!backgroundStyle"
      :saving="backgroundSaving"
      @close="cropBackground = false"
      @save="saveBackground"
    />
    <ChatHistoryDialog
      v-if="historyOpen"
      :keyword="historyKeyword"
      :conversation-id="id"
      :locating="historyLocating"
      :navigation-error="historyLocationError"
      @close="closeHistory"
      @update:keyword="changeHistoryKeyword"
      @select="locateMessage"
    />
    <Teleport to="body">
      <div
        v-if="actionMessage"
        class="message-context-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="消息操作"
        @pointerdown.self="messageActions.close()"
        @click.self="messageActions.close()"
        @contextmenu.prevent
        @selectstart.prevent
        @keydown.esc.stop.prevent="messageActions.close()"
        @keydown.tab.prevent="messageActions.close()"
      >
        <ContextActionMenu
          class="message-context-menu"
          label="消息操作"
          :anchor="messageActionAnchor"
          :actions="messageMenuActions"
          @select="selectMessageAction"
          @close="messageActions.close()"
        />
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
.conversation-message-area {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}
.message-context-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1600;
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
.message-body:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 4px;
}
.message-body.touch-actions {
  -webkit-touch-callout: none;
  -webkit-user-select: none;
  user-select: none;
}
@media (hover: none) and (pointer: coarse) {
  .message-body {
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }
}
.history-location-bar {
  display: flex;
  align-items: center;
  gap: calc(8px * var(--ui-space-scale, 1));
  flex-shrink: 0;
  padding: calc(8px * var(--ui-space-scale, 1))
    calc(14px * var(--ui-space-scale, 1));
  border-bottom: 1px solid var(--line);
  background: var(--panel);
}
.history-location-bar > span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.history-location-bar .btn {
  flex-shrink: 0;
}
.message-found {
  outline: 2px solid var(--accent);
  outline-offset: 7px;
  border-radius: 7px;
  background: var(--soft);
}
.message-avatar.mention-avatar {
  border: 0;
  padding: 0;
  background: transparent;
  width: 38px;
  height: 38px;
  touch-action: pan-y;
  cursor: pointer;
}
.classic-bubbles .message-avatar.mention-avatar {
  width: 36px;
  height: 36px;
}
.mention-avatar:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.composer {
  position: relative;
}
.mention-picker {
  position: absolute;
  left: 0;
  bottom: calc(100% + 8px);
  z-index: 65;
  width: min(390px, 100%);
  border: 1px solid var(--line);
  border-radius: 12px;
  box-shadow: 0 8px 32px #0002;
  background: var(--panel);
  color: var(--ink);
  overflow: hidden;
}
.mention-picker header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: calc(11px * var(--ui-space-scale, 1))
    calc(13px * var(--ui-space-scale, 1));
  border-bottom: 1px solid var(--line);
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.mention-picker header button {
  display: grid;
  place-items: center;
  border: 0;
  background: transparent;
  color: var(--muted);
  padding: 3px;
}
.mention-picker [role="listbox"] {
  max-height: min(280px, 35dvh);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.mention-picker [role="option"] {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--ui-space-scale, 1));
  width: 100%;
  padding: 11px 13px;
  text-align: left;
  border: 0;
  background: transparent;
  color: var(--ink);
  cursor: pointer;
}
.mention-picker [role="option"].active,
.mention-picker [role="option"]:hover {
  background: var(--soft);
}
.mention-picker .mention-person-details {
  flex: 1;
  min-width: 0;
}
.mention-picker .user-avatar {
  flex: 0 0 auto;
}
.mention-picker strong {
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.mention-picker small {
  display: block;
  margin-top: 3px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: calc(11px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.mention-empty {
  padding: calc(15px * var(--ui-space-scale, 1));
  margin: 0;
  font-size: calc(13px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.message-reply {
  margin: 0 0 8px;
  padding: calc(9px * var(--ui-space-scale, 1))
    calc(12px * var(--ui-space-scale, 1));
  border-left: 3px solid var(--accent);
  border-radius: 4px;
  background: var(--panel);
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
  overflow-wrap: anywhere;
}
.message-reply strong {
  color: var(--ink);
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.message-reply p {
  margin: 4px 0 0;
  white-space: pre-wrap;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.composer-reply {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--ui-space-scale, 1));
  padding: calc(8px * var(--ui-space-scale, 1))
    calc(10px * var(--ui-space-scale, 1));
  margin: 0 0 8px;
  border-left: 3px solid var(--accent);
  border-radius: 4px;
  background: var(--soft);
}
.composer-reply > div {
  flex: 1;
  min-width: 0;
}
.composer-reply strong {
  font-size: calc(12px * var(--ui-font-scale, 1));
  font-weight: 500;
}
.composer-reply p {
  margin: 3px 0 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.composer-reply button {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  flex-shrink: 0;
  border: 0;
  border-radius: 4px;
  color: var(--muted);
  background: transparent;
}
.conversation {
  height: 100%;
  display: flex;
  flex-direction: column;
  min-height: 0;
  max-width: none;
  margin: 0 auto;
}
.desktop-send-label {
  display: none;
}
.desktop-composer-tools {
  display: none;
}
.conversation-header {
  display: flex;
  align-items: center;
  gap: calc(12px * var(--ui-space-scale, 1));
  padding: calc(16px * var(--ui-space-scale, 1))
    calc(24px * var(--ui-space-scale, 1));
  border-bottom: 1px solid var(--line);
  flex-shrink: 0;
}
.back-link {
  margin-left: -11px;
}
.conversation-header .avatar {
  width: 39px;
  height: 39px;
  font-size: calc(20px * var(--ui-font-scale, 1));
}
.conversation-header .btn.icon {
  width: 36px;
  height: 36px;
  min-height: 36px;
  border-radius: 8px;
}
.conversation-title {
  flex: 1;
  min-width: 0;
}
.conversation-title h1 {
  font-size: calc(14px * var(--ui-font-scale, 1));
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.conversation-title p {
  font-size: calc(10px * var(--ui-font-scale, 1));
  color: var(--muted);
  display: flex;
  align-items: center;
  gap: calc(7px * var(--ui-space-scale, 1));
  margin-top: 4px;
}
.conversation-title .status-dot {
  width: 4px;
  height: 4px;
}
.conversation-title .conversation-typing {
  color: var(--accent);
  min-height: 14px;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.more-menu {
  position: relative;
}
.dropdown {
  position: absolute;
  right: 0;
  top: 39px;
  min-width: 180px;
  padding: calc(6px * var(--ui-space-scale, 1));
  background: var(--panel);
  border: 1px solid var(--line);
  border-radius: 11px;
  box-shadow: 0 10px 35px #00000012;
  z-index: 30;
}
.dropdown button,
.dropdown a {
  display: flex;
  align-items: center;
  gap: calc(9px * var(--ui-space-scale, 1));
  font-size: calc(11px * var(--ui-font-scale, 1));
  border: 0;
  background: transparent;
  width: 100%;
  padding: 10px;
  border-radius: 6px;
}
.dropdown button:hover,
.dropdown a:hover {
  background: var(--soft);
}
.dropdown .danger-action {
  color: var(--danger);
}
.group-strip {
  display: flex;
  align-items: center;
  gap: calc(11px * var(--ui-space-scale, 1));
  padding: calc(12px * var(--ui-space-scale, 1))
    calc(39px * var(--ui-space-scale, 1));
  border-bottom: 1px solid var(--line);
  font-size: calc(10px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.member-avatars {
  display: flex;
  padding-left: 4px;
}
.member-avatars span {
  display: grid;
  place-items: center;
  width: 25px;
  height: 25px;
  border: 2px solid var(--panel);
  border-radius: 50%;
  background: var(--soft);
  color: var(--accent);
  margin-left: -4px;
  font-size: calc(13px * var(--ui-font-scale, 1));
}
.group-budget {
  margin-left: auto;
  font-size: calc(9px * var(--ui-font-scale, 1));
}
.messages-scroll {
  flex: 1;
  min-height: 0;
  overflow: auto;
  overscroll-behavior: contain;
  padding: calc(24px * var(--ui-space-scale, 1))
    calc(28px * var(--ui-space-scale, 1));
}
.message-thread {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 100%;
}
.conversation-empty {
  display: flex;
  flex: 1;
  min-height: 320px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: calc(30px * var(--ui-space-scale, 1)) 0
    calc(45px * var(--ui-space-scale, 1));
}
.conversation-emblem {
  width: 73px;
  height: 73px;
  border-radius: 25px;
  background: var(--soft);
  color: var(--accent);
  font-size: calc(37px * var(--ui-font-scale, 1));
  display: grid;
  place-items: center;
  margin-bottom: calc(25px * var(--ui-space-scale, 1));
}

.conversation-empty h2 {
  font-size: calc(23px * var(--ui-font-scale, 1));
  margin-top: 8px;
}
.conversation-empty > p {
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
  margin-top: 10px;
}
.message {
  display: flex;
  gap: calc(13px * var(--ui-space-scale, 1));
  margin: 0 0 29px;
  align-items: flex-start;
}
.message-avatar {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  background: var(--soft);
  color: var(--accent);
  font-size: calc(17px * var(--ui-font-scale, 1));
  flex-shrink: 0;
}
.message-body {
  min-width: 0;
  flex: 1;
}
.message-meta {
  display: flex;
  gap: calc(10px * var(--ui-space-scale, 1));
  align-items: center;
  color: var(--muted);
  font-size: calc(9px * var(--ui-font-scale, 1));
  margin-bottom: calc(8px * var(--ui-space-scale, 1));
  min-height: 24px;
}
.message-meta strong {
  font-size: calc(11px * var(--ui-font-scale, 1));
  font-weight: 500;
  color: var(--ink);
}
.message-content {
  font-size: calc(13px * var(--ui-font-scale, 1));
  line-height: 1.9;
  overflow-wrap: anywhere;
}
.message-bubbles {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: calc(8px * var(--ui-space-scale, 1));
  min-width: 0;
}
.message-bubbles .message-content {
  max-width: 100%;
  min-width: 0;
}
.message-user .message-bubbles {
  align-items: flex-end;
}
.message-user :deep(.message-media) {
  justify-content: flex-end;
}
.message-user :deep(.media-item img) {
  margin-left: auto;
}
.message-content:deep(p) {
  margin: 0 0 12px;
}
.message-content:deep(p:last-child) {
  margin-bottom: 0;
}
.message-content:deep(ul),
.message-content:deep(ol) {
  padding-left: 21px;
  margin: 8px 0;
}
.message-content:deep(pre) {
  overflow: auto;
  border: 1px solid var(--line);
  border-radius: 11px;
  padding: calc(16px * var(--ui-space-scale, 1));
  background: var(--sidebar);
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.8;
  white-space: pre;
}
.message-content:deep(code) {
  font-family: Consolas, "SFMono-Regular", monospace;
  background: var(--soft);
  border-radius: 4px;
  padding: calc(2px * var(--ui-space-scale, 1))
    calc(5px * var(--ui-space-scale, 1));
  font-size: 0.9em;
}
.message-content:deep(pre code) {
  background: none;
  padding: 0;
}
.message-content:deep(h1),
.message-content:deep(h2),
.message-content:deep(h3) {
  margin: 18px 0 10px;
  font-size: 1.15em;
}
.message-content:deep(blockquote) {
  border-left: 3px solid var(--accent);
  margin: 12px 0;
  padding-left: 14px;
  color: var(--muted);
}
.message-content:deep(a) {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.message-content:deep(table) {
  display: block;
  overflow: auto;
  border-collapse: collapse;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.message-content:deep(td),
.message-content:deep(th) {
  padding: calc(8px * var(--ui-space-scale, 1))
    calc(11px * var(--ui-space-scale, 1));
  border: 1px solid var(--line);
}
.message-user {
  justify-content: flex-end;
  padding-left: 40px;
}
.message-user .message-body {
  flex: 0 1 auto;
  max-width: 90%;
}
.message-user .message-meta {
  justify-content: flex-end;
}
.message-user .message-content {
  padding: calc(12px * var(--ui-space-scale, 1))
    calc(19px * var(--ui-space-scale, 1));
  background: var(--soft);
  border-radius: 16px 4px 16px 16px;
  min-width: 40px;
}
.message-user .message-tools {
  justify-content: flex-end;
}
.message-tools {
  display: flex;
  gap: calc(10px * var(--ui-space-scale, 1));
  align-items: center;
  margin-top: 10px;
  color: var(--muted);
}
.message-tools button {
  border: 0;
  background: transparent;
  padding: 3px;
  color: var(--muted);
  display: grid;
  place-items: center;
}
.message-tools button:hover {
  color: var(--accent);
}
.message-status {
  font-size: calc(9px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.message-failed .message-status,
.message-error {
  color: var(--danger);
}
.message-error {
  font-size: calc(10px * var(--ui-font-scale, 1));
  margin-top: 10px;
  line-height: 1.9;
}
.message-cache-tokens {
  display: flex;
  flex-wrap: wrap;
  min-width: 0;
  column-gap: 8px;
  font-size: calc(10px * var(--ui-font-scale, 1));
}
.load-older {
  border: 0;
  background: transparent;
  color: var(--muted);
  font-size: calc(10px * var(--ui-font-scale, 1));
  align-self: center;
  padding: 8px 15px;
  margin-bottom: calc(20px * var(--ui-space-scale, 1));
}
.composer-area {
  width: 100%;
  max-width: 845px;
  margin: 0 auto;
  padding: calc(8px * var(--ui-space-scale, 1))
    calc(37px * var(--ui-space-scale, 1)) calc(19px * var(--ui-space-scale, 1));
  flex-shrink: 0;
}
.composer {
  border: 1px solid var(--line);
  background: var(--panel);
  border-radius: 17px;
  padding: calc(16px * var(--ui-space-scale, 1))
    calc(16px * var(--ui-space-scale, 1)) calc(12px * var(--ui-space-scale, 1));
  box-shadow: 0 4px 23px #1c402b04;
}
.composer:focus-within {
  border-color: var(--accent);
  box-shadow: none;
}
.composer textarea {
  display: block;
  width: 100%;
  resize: none;
  background: transparent;
  border: 0;
  outline: none;
  padding: 0 calc(2px * var(--ui-space-scale, 1));
  line-height: 1.9;
  font-size: calc(12px * var(--ui-font-scale, 1));
  min-height: 37px;
  max-height: 155px;
  box-shadow: none;
}
.composer textarea:focus-visible {
  outline: none;
}
.composer-toolbar {
  display: flex;
  align-items: center;
  gap: calc(10px * var(--ui-space-scale, 1));
  justify-content: space-between;
  margin-top: 10px;
}
.composer-options {
  display: flex;
  align-items: center;
  gap: calc(12px * var(--ui-space-scale, 1));
  min-width: 0;
  flex: 1;
}
.composer-model {
  display: flex;
  gap: calc(6px * var(--ui-space-scale, 1));
  align-items: center;
  font-size: calc(9px * var(--ui-font-scale, 1));
  color: var(--accent);
  max-width: 65%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.skip-current {
  max-width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: pointer;
}
.composer-host {
  font-size: calc(8px * var(--ui-font-scale, 1));
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.send-button {
  width: 32px;
  height: 32px;
  display: grid;
  place-items: center;
  border: 0;
  border-radius: 10px;
  background: var(--accent);
  color: var(--on-accent);
  flex-shrink: 0;
}
.send-button:hover {
  background: var(--accent-hover);
}
.send-button:disabled {
  background: var(--soft);
  color: var(--muted);
  opacity: 1;
}
.composer-footnote {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: calc(6px * var(--ui-space-scale, 1));
  font-size: calc(8px * var(--ui-font-scale, 1));
  line-height: 1.8;
  color: var(--muted);
  margin-top: 10px;
  flex-wrap: wrap;
}
.composer-footnote > span {
  margin-left: 4px;
}
.composer-error {
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.9;
  color: var(--danger);
  margin-bottom: calc(10px * var(--ui-space-scale, 1));
  display: flex;
  align-items: center;
  gap: calc(7px * var(--ui-space-scale, 1));
  flex-wrap: wrap;
}
.composer-error a {
  text-decoration: underline;
  white-space: nowrap;
}
.reply-failure > span {
  min-width: 0;
  overflow-wrap: anywhere;
}
.composer-error > button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  white-space: nowrap;
  cursor: pointer;
}
.generating-dots {
  display: flex;
  gap: calc(3px * var(--ui-space-scale, 1));
  padding: calc(8px * var(--ui-space-scale, 1)) 0;
}
.generating-dots i {
  width: 4px;
  height: 4px;
  background: var(--accent);
  border-radius: 50%;
  animation: breathe 1.2s infinite;
}
.generating-dots i:nth-child(2) {
  animation-delay: 0.2s;
}
.generating-dots i:nth-child(3) {
  animation-delay: 0.4s;
}
.spin {
  animation: spin 1.8s linear infinite;
}
@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
@keyframes breathe {
  50% {
    opacity: 0.3;
  }
}
@media (max-width: 1100px) {
  .conversation-header {
    padding: calc(20px * var(--ui-space-scale, 1))
      calc(28px * var(--ui-space-scale, 1));
  }
  .messages-scroll {
    padding: calc(25px * var(--ui-space-scale, 1))
      calc(29px * var(--ui-space-scale, 1));
  }
  .composer-area {
    padding: calc(8px * var(--ui-space-scale, 1))
      calc(27px * var(--ui-space-scale, 1))
      calc(17px * var(--ui-space-scale, 1));
  }
  .group-strip {
    padding: calc(12px * var(--ui-space-scale, 1))
      calc(28px * var(--ui-space-scale, 1));
  }
  .group-budget {
    display: none;
  }
}
@media (max-width: 760px) {
  .conversation {
    height: 100%;
  }
  .conversation-header {
    padding: calc(13px * var(--ui-space-scale, 1))
      calc(20px * var(--ui-space-scale, 1));
    gap: calc(9px * var(--ui-space-scale, 1));
  }
  .conversation-header .avatar {
    width: 32px;
    height: 32px;
    border-radius: 11px;
    font-size: calc(18px * var(--ui-font-scale, 1));
  }
  .conversation-title h1 {
    font-size: calc(12px * var(--ui-font-scale, 1));
  }
  .conversation-title p {
    font-size: calc(9px * var(--ui-font-scale, 1));
    gap: calc(5px * var(--ui-space-scale, 1));
  }
  .conversation-header .back-link {
    margin-left: -8px;
    width: 29px;
  }
  .conversation-header .btn.icon.back-link {
    width: 29px;
  }
  .messages-scroll {
    padding: calc(23px * var(--ui-space-scale, 1))
      calc(20px * var(--ui-space-scale, 1));
  }
  .message {
    gap: calc(10px * var(--ui-space-scale, 1));
  }
  .message-content {
    font-size: calc(12px * var(--ui-font-scale, 1));
  }
  .message-user {
    padding-left: 24px;
  }
  .message-user .message-content {
    padding: calc(10px * var(--ui-space-scale, 1))
      calc(15px * var(--ui-space-scale, 1));
  }
  .message-meta {
    font-size: calc(8px * var(--ui-font-scale, 1));
    gap: calc(7px * var(--ui-space-scale, 1));
    margin-bottom: calc(5px * var(--ui-space-scale, 1));
  }
  .message-meta strong {
    font-size: calc(10px * var(--ui-font-scale, 1));
  }
  .composer-area {
    padding: calc(7px * var(--ui-space-scale, 1))
      calc(15px * var(--ui-space-scale, 1))
      calc(10px * var(--ui-space-scale, 1));
  }
  .composer {
    padding: calc(13px * var(--ui-space-scale, 1))
      calc(13px * var(--ui-space-scale, 1))
      calc(10px * var(--ui-space-scale, 1));
    border-radius: 14px;
  }
  .composer textarea {
    font-size: calc(12px * var(--ui-font-scale, 1));
    min-height: 29px;
  }
  .composer-host {
    display: none;
  }
  .composer-footnote {
    font-size: calc(7px * var(--ui-font-scale, 1));
    gap: calc(3px * var(--ui-space-scale, 1));
    margin-top: 7px;
  }
  .conversation-empty {
    min-height: 240px;
    padding: calc(15px * var(--ui-space-scale, 1)) 0
      calc(30px * var(--ui-space-scale, 1));
  }
  .conversation-empty h2 {
    font-size: calc(19px * var(--ui-font-scale, 1));
  }
  .conversation-empty > p {
    font-size: calc(11px * var(--ui-font-scale, 1));
  }
  .conversation-emblem {
    width: 62px;
    height: 62px;
    border-radius: 21px;
    font-size: calc(31px * var(--ui-font-scale, 1));
    margin-bottom: calc(22px * var(--ui-space-scale, 1));
  }

  .group-strip {
    padding: calc(8px * var(--ui-space-scale, 1))
      calc(20px * var(--ui-space-scale, 1));
    gap: calc(7px * var(--ui-space-scale, 1));
    font-size: calc(9px * var(--ui-font-scale, 1));
  }
  .group-strip > span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .member-avatars span {
    width: 22px;
    height: 22px;
    font-size: calc(11px * var(--ui-font-scale, 1));
  }
  .composer-error {
    font-size: calc(10px * var(--ui-font-scale, 1));
  }
}

/* Rounded, borderless chat bubbles keep the same shape across split replies. */
.message-assistant .message-body {
  flex: 0 1 auto;
  max-width: min(80%, calc(100% - 48px));
}
.message-assistant .message-content {
  padding: calc(11px * var(--ui-space-scale, 1))
    calc(14px * var(--ui-space-scale, 1));
  border: 0;
  border-radius: 13px;
  background: var(--chat-message, var(--panel));
}
.message-user .message-content {
  background: var(--chat-self, var(--soft));
  border-radius: 13px;
}
.message-content {
  font-size: calc(14px * var(--ui-font-scale, 1));
  line-height: 1.8;
}
.message-meta {
  font-size: calc(10px * var(--ui-font-scale, 1));
}
.message-meta strong {
  font-size: calc(12px * var(--ui-font-scale, 1));
}
.composer-area {
  max-width: 845px;
  padding: calc(12px * var(--ui-space-scale, 1))
    calc(28px * var(--ui-space-scale, 1)) calc(18px * var(--ui-space-scale, 1));
}
.composer-model {
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.composer-host {
  font-size: calc(10px * var(--ui-font-scale, 1));
}
.composer textarea {
  font-size: calc(14px * var(--ui-font-scale, 1));
}
.conversation-header .back-link {
  display: none;
}
.conversation-emblem {
  width: 52px;
  height: 52px;
  border-radius: 17px;
  font-size: calc(27px * var(--ui-font-scale, 1));
  margin-bottom: calc(14px * var(--ui-space-scale, 1));
}
@media (max-width: 760px) {
  .conversation-header .back-link {
    display: flex;
  }
  .conversation-header {
    padding-top: calc(13px + env(safe-area-inset-top));
  }
  .composer-area {
    padding: 10px 14px calc(14px + env(safe-area-inset-bottom));
  }
  .message-content {
    font-size: calc(14px * var(--ui-font-scale, 1));
  }
  .composer textarea {
    font-size: max(16px, calc(16px * var(--ui-font-scale, 1)));
  }
  .messages-scroll {
    padding: calc(20px * var(--ui-space-scale, 1))
      calc(16px * var(--ui-space-scale, 1));
  }
}

.composer-send-actions {
  display: flex;
  align-items: center;
  gap: calc(5px * var(--ui-space-scale, 1));
  flex-shrink: 0;
}
.composer-media-button {
  display: grid;
  place-items: center;
  flex-shrink: 0;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--muted);
}
.composer-media-button:hover,
.composer-media-button.active {
  background: var(--soft);
  color: var(--accent);
}
.composer-media-button:disabled {
  opacity: 0.4;
}
.composer:has(.sticker-panel, .sticker-keyboard-spacer) {
  max-height: none;
}
@media (min-width: 761px) {
  .composer > :deep(.media-composer) {
    flex: 1;
  }
  .composer-send-actions {
    align-self: flex-end;
    margin-top: 0;
    gap: calc(10px * var(--ui-space-scale, 1));
  }
  .composer-send-actions .send-button {
    margin-top: 0;
  }
}

/* A centered reading column and compact dock share the same geometry. */
.conversation {
  background: var(--chat-canvas, var(--bg));
}
:global(html[data-theme="light"]) .conversation {
  --chat-canvas: #f0f0f2;
  --chat-message: #fff;
  --chat-self: #fff;
}
.conversation-header {
  background: var(--panel);
}
.message-avatar:deep(.user-avatar) {
  border: 0;
  border-radius: 50%;
}
.self-avatar {
  border: 0;
  border-radius: 50%;
}
.private-conversation .message-meta {
  display: none;
}
.message-time {
  align-self: center;
  margin: 0 0 20px;
  color: var(--muted);
  font-size: calc(11px * var(--ui-font-scale, 1));
  line-height: 1.4;
}
.classic-bubbles .message-time {
  margin: 4px 0 22px;
}
.message-user {
  padding-left: 0;
}
.message-user .message-body {
  max-width: min(80%, calc(100% - 48px));
}
.group-strip {
  margin: 0 18px;
  padding: 10px 12px;
  border-bottom: 0;
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.messages-scroll {
  padding: 28px 24px 12px;
}
.message-thread {
  max-width: var(--reading-width, 760px);
  margin: 0 auto;
}
.message {
  margin-bottom: 24px;
  gap: 10px;
}
.message-content {
  font-size: calc(16px * var(--ui-font-scale, 1));
  line-height: 1.6;
}
.message-meta {
  font-size: calc(11px * var(--ui-font-scale, 1));
  margin-bottom: 6px;
}
.message-meta strong {
  font-size: calc(12px * var(--ui-font-scale, 1));
  color: var(--muted);
}
.message-tools {
  gap: 8px;
}
.message-tools button {
  min-width: 32px;
  min-height: 32px;
  border-radius: 50%;
}
.message-tools button:hover {
  background: var(--soft);
}
.message-status {
  font-size: calc(11px * var(--ui-font-scale, 1));
}
.composer-area {
  max-width: 808px;
  width: 100%;
  margin: 0 auto;
  padding: 8px 24px 20px;
}
.composer {
  min-height: 0;
  padding: 14px 14px 10px;
  border: 1px solid var(--line);
  border-radius: 26px;
  background: var(--surface-float);
  box-shadow: var(--shadow);
}
.composer:focus-within {
  border-color: color-mix(in srgb, var(--accent) 60%, var(--line));
  box-shadow: var(--shadow);
}
.composer textarea {
  min-height: 32px;
  max-height: 150px;
  font-size: 16px;
  line-height: 1.7;
}
.composer-toolbar {
  display: flex;
  gap: 8px;
  margin-top: 8px;
}
.composer-options {
  min-width: 0;
  gap: 8px;
}
.composer-model {
  max-width: 100%;
  font-size: 11px;
  color: var(--muted);
}
.composer-host {
  display: none;
}
.desktop-composer-tools {
  display: none;
}
.send-button {
  width: 40px;
  height: 40px;
  min-width: 40px;
  border-radius: 50%;
}
.send-button:not(.stop) > svg {
  display: block;
}
.desktop-send-label {
  display: none;
}
@media (max-width: 760px) {
  .private-conversation .conversation-title {
    position: relative;
  }
  .private-conversation .conversation-title .conversation-typing {
    position: absolute;
    top: 100%;
    left: 0;
    right: 0;
    margin-top: 1px;
    line-height: 14px;
  }
  .messages-scroll {
    padding: 16px 12px 18px;
  }
  .message {
    gap: 9px;
    margin-bottom: calc(19px * var(--ui-space-scale, 1));
  }
  .message-assistant .message-body,
  .message-user .message-body {
    max-width: min(76%, calc(100% - 47px));
  }
  .message-bubbles {
    gap: calc(9px * var(--ui-space-scale, 1));
  }
  .message-assistant .message-content,
  .message-user .message-content {
    padding: calc(8px * var(--ui-space-scale, 1))
      calc(10px * var(--ui-space-scale, 1));
    border-radius: 10px;
    font-size: calc(16px * var(--ui-font-scale, 1));
    line-height: 1.45;
  }
  .classic-bubbles .messages-scroll {
    padding: 28px 16px 16px;
  }
  .classic-bubbles .message {
    gap: max(12px, calc(12px * var(--ui-space-scale, 1)));
    margin-bottom: max(28px, calc(32px * var(--ui-space-scale, 1)));
  }
  .classic-bubbles .message-body {
    max-width: min(82%, calc(100% - 52px));
  }
  .classic-bubbles .message-bubbles {
    gap: max(20px, calc(22px * var(--ui-space-scale, 1)));
  }
  .classic-bubbles .message .message-content {
    padding: max(10px, calc(10px * var(--ui-space-scale, 1)));
    border-radius: 13px;
    font-size: max(14px, calc(15px * var(--ui-font-scale, 1)));
    line-height: 1.65;
  }
  .message-user {
    padding-left: 0;
  }
  .composer-area {
    padding: 8px 12px calc(12px + env(safe-area-inset-bottom));
  }
  .composer {
    padding: 12px 12px 8px;
  }
  .composer-model {
    font-size: 11px;
  }
  .group-budget {
    display: none;
  }
}
@media (max-height: 480px) {
  .group-strip {
    display: none;
  }
  .composer-area {
    padding-top: 4px;
    padding-bottom: max(6px, env(safe-area-inset-bottom));
  }
  .composer {
    padding-top: 8px;
  }
}

.conversation-title .desktop-conversation-subtitle {
  display: none;
}
@media (max-width: 760px) {
  .conversation-header {
    background: linear-gradient(
      110deg,
      color-mix(in srgb, var(--accent) 2%, var(--panel)),
      var(--panel) 68%
    );
    border-bottom-color: color-mix(in srgb, var(--line) 72%, transparent);
    box-shadow: 0 3px 14px color-mix(in srgb, var(--ink) 4%, transparent);
  }
  .conversation-header > .user-avatar {
    border-color: color-mix(in srgb, var(--accent) 15%, var(--line));
    box-shadow:
      0 0 0 3px color-mix(in srgb, var(--accent) 4%, transparent),
      0 2px 6px color-mix(in srgb, var(--ink) 7%, transparent);
  }
  .conversation-title {
    padding-left: 2px;
  }
  .conversation-title h1 {
    font-size: max(14px, calc(14px * var(--ui-font-scale, 1)));
    font-weight: 600;
    line-height: 1.45;
    letter-spacing: 0.01em;
  }
  .conversation-title p {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .conversation-header .btn.icon {
    flex-shrink: 0;
    border-radius: 12px;
  }
  .conversation-header .btn.icon:not(.back-link) {
    background: color-mix(in srgb, var(--soft) 65%, transparent);
    border-color: color-mix(in srgb, var(--line) 45%, transparent);
  }
  .conversation-header .btn.icon:active {
    background: color-mix(in srgb, var(--accent) 10%, var(--panel));
    border-color: color-mix(in srgb, var(--accent) 20%, transparent);
  }
  @media (hover: hover) {
    .conversation-header .btn.icon:hover {
      background: var(--soft);
      border-color: var(--line);
    }
  }
}
/* 桌面端采用 QQ 式平直分区，手机端继续使用原有输入与消息布局。 */
@media (min-width: 761px) {
  .conversation-title .desktop-conversation-subtitle {
    display: flex;
  }
  .conversation {
    background: var(--sidebar);
  }
  .conversation-header {
    min-height: 68px;
    padding: calc(12px * var(--ui-space-scale, 1))
      calc(28px * var(--ui-space-scale, 1));
    gap: calc(12px * var(--ui-space-scale, 1));
    background: var(--sidebar);
  }
  .conversation-header > .user-avatar {
    display: none;
  }
  .conversation-title h1 {
    font-size: calc(18px * var(--ui-font-scale, 1));
    font-weight: 600;
  }
  .conversation-title p {
    font-size: calc(11px * var(--ui-font-scale, 1));
    margin-top: 3px;
  }
  .more-menu > .btn {
    width: 36px;
    height: 36px;
  }
  .group-strip {
    padding: calc(8px * var(--ui-space-scale, 1))
      calc(28px * var(--ui-space-scale, 1));
    gap: calc(9px * var(--ui-space-scale, 1));
    font-size: calc(11px * var(--ui-font-scale, 1));
    background: var(--sidebar);
  }
  .group-budget {
    font-size: calc(10px * var(--ui-font-scale, 1));
  }
  .messages-scroll {
    padding: calc(22px * var(--ui-space-scale, 1))
      calc(28px * var(--ui-space-scale, 1))
      calc(12px * var(--ui-space-scale, 1));
  }
  .message-thread {
    max-width: none;
    margin: 0;
  }
  .message {
    gap: calc(12px * var(--ui-space-scale, 1));
    margin-bottom: calc(24px * var(--ui-space-scale, 1));
  }
  .message-meta {
    gap: calc(9px * var(--ui-space-scale, 1));
    min-height: 18px;
    margin-bottom: calc(5px * var(--ui-space-scale, 1));
    font-size: calc(11px * var(--ui-font-scale, 1));
  }
  .message-meta strong {
    color: var(--muted);
    font-size: calc(12px * var(--ui-font-scale, 1));
    font-weight: 400;
  }
  .message-assistant .message-body,
  .message-user .message-body {
    flex: 0 1 auto;
    max-width: min(82%, 900px);
  }
  .message-assistant .message-content,
  .message-user .message-content {
    padding: calc(10px * var(--ui-space-scale, 1))
      calc(14px * var(--ui-space-scale, 1));
    border: 0;
    border-radius: 12px;
    background: var(--panel);
    font-size: calc(15px * var(--ui-font-scale, 1));
    line-height: 1.7;
  }
  .message-user {
    padding-left: 28px;
  }
  .message-user .message-content {
    background: var(--soft);
  }
  .message-tools {
    gap: calc(8px * var(--ui-space-scale, 1));
    margin-top: 5px;
  }
  .message-tools button {
    padding: 4px;
  }
  .message-content:deep(pre) {
    border-radius: 6px;
    padding: calc(12px * var(--ui-space-scale, 1));
    font-size: calc(12px * var(--ui-font-scale, 1));
  }
  .conversation-empty {
    min-height: 200px;
  }
  .composer-area {
    max-width: none;
    margin: 0;
    padding: 0;
    border-top: 1px solid var(--line);
    background: var(--sidebar);
  }
  .composer {
    display: flex;
    flex-direction: column;
    min-height: 190px;
    max-height: 42vh;
    padding: calc(12px * var(--ui-space-scale, 1))
      calc(24px * var(--ui-space-scale, 1))
      calc(16px * var(--ui-space-scale, 1));
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }
  .composer:focus-within {
    box-shadow: none;
  }
  .composer-toolbar {
    display: contents;
  }
  .composer-options {
    order: -1;
    flex: 0 0 auto;
    min-height: 24px;
    margin-bottom: calc(8px * var(--ui-space-scale, 1));
    gap: calc(14px * var(--ui-space-scale, 1));
  }
  .composer-model {
    max-width: 100%;
    margin-left: auto;
    font-size: calc(11px * var(--ui-font-scale, 1));
    color: var(--muted);
  }
  .composer-host {
    display: none;
  }
  .desktop-composer-tools {
    display: flex;
    align-items: center;
    gap: calc(17px * var(--ui-space-scale, 1));
  }
  .desktop-composer-tools button {
    display: grid;
    place-items: center;
    padding: 2px;
    border: 0;
    background: transparent;
    color: var(--ink);
  }
  .desktop-composer-tools button:hover {
    color: var(--accent);
  }
  .desktop-composer-tools button:disabled {
    opacity: 0.35;
  }
  .composer textarea {
    flex: 1 1 auto;
    min-height: 74px;
    max-height: 155px;
    padding: 0;
    font-size: calc(15px * var(--ui-font-scale, 1));
    line-height: 1.7;
  }
  .send-button {
    align-self: flex-end;
    width: 92px;
    height: 34px;
    margin-top: 12px;
    border-radius: 6px;
    font-size: calc(13px * var(--ui-font-scale, 1));
  }
  .send-button:not(.stop) > svg {
    display: none;
  }
  .desktop-send-label {
    display: inline;
  }
  .send-button.stop {
    display: flex;
    justify-content: center;
    gap: calc(7px * var(--ui-space-scale, 1));
  }
  .composer-error {
    margin: 0;
    padding: calc(9px * var(--ui-space-scale, 1))
      calc(24px * var(--ui-space-scale, 1)) 0;
    font-size: calc(11px * var(--ui-font-scale, 1));
  }
  .composer-footnote {
    margin: 0;
    padding: 0 calc(24px * var(--ui-space-scale, 1))
      calc(8px * var(--ui-space-scale, 1));
    justify-content: flex-start;
    font-size: calc(10px * var(--ui-font-scale, 1));
  }
}

@media (min-width: 761px) {
  .private-conversation .message-meta {
    display: flex;
  }
  .message-time {
    display: none;
  }
  .composer-send-actions {
    margin-top: 12px;
  }
  .send-button {
    min-width: 92px;
  }
}

/* One wallpaper stays behind the header, message scroller and composer. */
.conversation.has-theme-background {
  position: relative;
  isolation: isolate;
}
.conversation.has-chat-background {
  --chat-layer: color-mix(in srgb, var(--panel) 76%, transparent);
  --chat-bubble: color-mix(in srgb, var(--panel) 76%, transparent);
  --chat-divider: color-mix(in srgb, var(--ink) 14%, transparent);
  --muted: color-mix(in srgb, var(--ink) 88%, var(--panel));
  position: relative;
  isolation: isolate;
  background-color: var(--bg);
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
}
.conversation.has-chat-background::before {
  content: "";
  position: absolute;
  inset: 0;
  z-index: -1;
  background: color-mix(in srgb, var(--bg) 8%, transparent);
  pointer-events: none;
}
.conversation-video-background {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  z-index: -2;
  pointer-events: none;
}
.has-chat-background .conversation-header,
.has-chat-background .group-strip,
.has-chat-background .history-location-bar {
  background: var(--chat-layer);
  border-bottom-color: var(--chat-divider);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
}
.has-chat-background .conversation-header {
  position: relative;
  z-index: 20;
}
.has-chat-background .messages-scroll {
  background: transparent;
}
.has-chat-background .message-assistant .message-content,
.has-chat-background .message-user .message-content {
  background: var(--chat-bubble);
  border-color: var(--chat-divider);
  -webkit-backdrop-filter: blur(6px);
  backdrop-filter: blur(6px);
}
.has-chat-background .message-user .message-content {
  background: color-mix(in srgb, var(--soft) 76%, transparent);
}
.message-surface--combined {
  min-width: 0;
  max-width: 100%;
  border-radius: 12px;
  padding: calc(8px * var(--ui-space-scale, 1))
    calc(10px * var(--ui-space-scale, 1));
  background: var(--chat-message, var(--panel));
}
.message-surface--combined:has(> .message-bubbles:empty):not(
    :has(> .message-reply, > .message-media)
  ) {
  padding: 0;
}
.message-user .message-surface--combined {
  background: var(--chat-self, var(--soft));
}
.has-chat-background .message-surface--combined {
  background: var(--chat-bubble);
}
.has-chat-background .message-user .message-surface--combined {
  background: color-mix(in srgb, var(--soft) 76%, transparent);
}
.message .message-surface--combined .message-content {
  padding: 0;
  background: transparent;
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}
.message .message-surface--combined .message-reply {
  margin: 0 0 7px;
  padding: 7px 9px;
  background: color-mix(in srgb, currentColor 7%, transparent);
  border: 0;
  border-radius: 7px;
  color: inherit;
}
.message-surface--combined .message-reply strong {
  color: inherit;
}
.message-surface--combined .message-reply p {
  margin-top: 3px;
}
.message-surface--combined :deep(.message-media) {
  padding: 7px 0 0;
}
.message-surface--combined .message-content:deep(p) {
  margin-bottom: 8px;
}
.message-surface--combined .message-content:deep(p:last-child) {
  margin-bottom: 0;
}
@media (max-width: 760px) {
  :global(html[data-theme="light"])
    .conversation:not(.has-chat-background, .classic-bubbles) {
    --chat-canvas: #efeff1;
  }
  .message-surface--combined {
    border-radius: 10px;
  }
}
.has-chat-background .message-time,
.has-chat-background .message-meta,
.has-chat-background .message-tools {
  width: fit-content;
  padding: calc(4px * var(--ui-space-scale, 1))
    calc(7px * var(--ui-space-scale, 1));
  border-radius: 7px;
  background: var(--chat-layer);
}
.has-chat-background .message-user .message-meta,
.has-chat-background .message-user .message-tools {
  margin-left: auto;
}
.message-wallpaper-pill {
  display: block;
  width: calc(14px * var(--ui-space-scale, 1));
  height: calc(8px * var(--ui-space-scale, 1));
  margin-top: 10px;
  border-radius: 7px;
  background: var(--chat-layer);
}
@media (min-width: 761px) {
  .message-wallpaper-pill {
    margin-top: 5px;
  }
}
.has-chat-background .conversation-empty > p,
.has-chat-background .load-older {
  padding: calc(8px * var(--ui-space-scale, 1))
    calc(12px * var(--ui-space-scale, 1));
  border-radius: 8px;
  background: var(--chat-layer);
  color: var(--ink);
}
.has-chat-background .composer-area {
  position: relative;
  z-index: 10;
  background: transparent;
  border-top-color: var(--chat-divider);
}
.has-chat-background .composer {
  background: var(--chat-layer);
  border-color: var(--chat-divider);
  -webkit-backdrop-filter: blur(12px);
  backdrop-filter: blur(12px);
}
.has-chat-background .composer:focus-within {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
}
.has-chat-background .composer-reply,
.has-chat-background .send-button:disabled {
  background: color-mix(in srgb, var(--soft) 60%, transparent);
}
.has-chat-background .message-reply,
.has-chat-background .message-error {
  background: var(--chat-bubble);
}
.has-chat-background .message-error {
  padding: 6px 10px;
  border-radius: 7px;
}
.has-chat-background :deep(.sticker-panel),
.has-chat-background :deep(.sticker-panel-tabs) {
  background: color-mix(in srgb, var(--panel) 36%, transparent);
  border-color: var(--chat-divider);
}
.has-chat-background .composer-error,
.has-chat-background .composer-footnote {
  background: var(--chat-layer);
  border-radius: 7px;
}
.has-chat-background .dropdown,
.has-chat-background .mention-picker {
  background: color-mix(in srgb, var(--panel) 94%, transparent);
  border-color: var(--chat-divider);
}
@media (min-width: 761px) {
  .has-chat-background .composer-area {
    background: var(--chat-layer);
    -webkit-backdrop-filter: blur(12px);
    backdrop-filter: blur(12px);
  }
  .has-chat-background .composer {
    background: transparent;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }
}
</style>
