<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useId,
  watch,
} from "vue";
import { useRoute, useRouter } from "vue-router";
import {
  ArrowLeft,
  ArrowRight,
  Heart,
  MessageCircle,
  Palette,
  Plug,
  UserRound,
} from "lucide-vue-next";
import { ONBOARDING_STEPS, type OnboardingOutcome } from "../core/onboarding";

const props = defineProps<{
  restoreFocus?: () => boolean;
  suspended?: boolean;
}>();
const emit = defineEmits<{
  finish: [outcome: OnboardingOutcome];
  profile: [open: boolean];
}>();
const router = useRouter(),
  route = useRoute();
const titleId = useId(),
  descriptionId = useId();
const panel = ref<HTMLElement>();
const priorFocus =
  document.activeElement instanceof HTMLElement
    ? document.activeElement
    : undefined;
const stepIndex = ref(0),
  navigating = ref(false),
  interacting = ref(false),
  navigationError = ref("");
const copy = [
  {
    title: "从个人主页出发",
    icon: UserRound,
    description: "从这里管理 AI 伙伴、连接与任务。",
  },
  {
    title: "连接你的 AI",
    icon: Plug,
    description: "点击「添加连接」，填写密钥和模型。",
  },
  {
    title: "创建你的伙伴",
    icon: Heart,
    description: "点击「创建伙伴」，设置名字、性格与连接。",
  },
  {
    title: "开始第一段聊天",
    icon: MessageCircle,
    description: "点击亮起的按钮，选择伙伴开始对话。",
  },
  {
    title: "把空间变成你的样子",
    icon: Palette,
    description: "点击主题即可切换，随时都能调整。",
  },
] as const;
const currentStep = computed(() => ({
  ...ONBOARDING_STEPS[stepIndex.value]!,
  ...copy[stepIndex.value]!,
}));
type Box = { top: number; left: number; width: number; height: number };
const targetRect = ref<Box>();
const panelSize = ref({ width: 280, height: 154 });
const viewport = ref({ width: window.innerWidth, height: window.innerHeight });
let mounted = true,
  frame: number | undefined,
  observer: ResizeObserver | undefined,
  mutationObserver: MutationObserver | undefined;
let targetElement: HTMLElement | undefined;
const focusSelector =
  'button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,[tabindex="0"]';
function rendered(element: HTMLElement) {
  const box = element.getBoundingClientRect(),
    style = getComputedStyle(element);
  return (
    box.width > 0 &&
    box.height > 0 &&
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    !element.closest('[hidden],[inert],[aria-hidden="true"]')
  );
}
function locateTarget(scroll = false) {
  if (!mounted || props.suspended) return;
  viewport.value = {
    width: window.visualViewport?.width ?? window.innerWidth,
    height: window.visualViewport?.height ?? window.innerHeight,
  };
  const step = currentStep.value;
  const marker = document.querySelector<HTMLElement>(
    `[data-onboarding-editor="${step.id}"]`,
  );
  const editor = marker?.closest<HTMLElement>('[role="dialog"]') ?? marker;
  interacting.value = Boolean(editor && rendered(editor));
  if (interacting.value) document.body.dataset.onboardingInteracting = step.id;
  else delete document.body.dataset.onboardingInteracting;
  const candidates = [
    ...document.querySelectorAll<HTMLElement>(
      `[data-onboarding="${step.target}"]`,
    ),
  ];
  if (step.id === "appearance" && !candidates.length) {
    document
      .querySelector<HTMLElement>(".appearance-panel > summary")
      ?.click();
  }
  if (step.id === "appearance")
    for (const element of candidates) {
      const details = element.closest("details");
      if (details && !details.open) details.open = true;
    }
  targetElement = interacting.value
    ? (editor ?? undefined)
    : candidates.find(rendered);
  if (!targetElement && step.id === "chat" && route.path.startsWith("/chats/"))
    targetElement =
      document.querySelector<HTMLElement>(".conversation-title") ?? undefined;
  if (!targetElement) {
    targetRect.value = undefined;
    return;
  }
  if (scroll && !interacting.value)
    targetElement.scrollIntoView?.({
      block: "start",
      inline: "nearest",
      behavior: "instant",
    });
  const active = document.activeElement;
  const field = interacting.value
    ? active instanceof HTMLElement &&
      editor?.contains(active) &&
      active.matches("input:not([type=hidden]),textarea,select")
      ? active
      : [
          ...(editor?.querySelectorAll<HTMLElement>(
            "input:not([type=hidden]),textarea,select",
          ) ?? []),
        ].find(rendered)
    : undefined;
  const rect = (field ?? targetElement).getBoundingClientRect();
  const bottom = interacting.value
    ? Math.min(rect.bottom, rect.top + viewport.value.height * 0.32)
    : rect.bottom;
  const left = Math.max(8, rect.left - 7),
    top = Math.max(8, rect.top - 7);
  targetRect.value = {
    left,
    top,
    width: Math.max(
      0,
      Math.min(viewport.value.width - 8, rect.right + 7) - left,
    ),
    height: Math.max(0, Math.min(viewport.value.height - 8, bottom + 7) - top),
  };
  const measured = panel.value?.getBoundingClientRect();
  if (
    measured?.width &&
    measured.height &&
    (measured.width !== panelSize.value.width ||
      measured.height !== panelSize.value.height)
  )
    panelSize.value = { width: measured.width, height: measured.height };
}
function scheduleTarget() {
  if (frame !== undefined) cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    frame = undefined;
    locateTarget();
  });
}
async function activateStep(index: number) {
  if (navigating.value || index < 0 || index >= ONBOARDING_STEPS.length) return;
  navigating.value = true;
  navigationError.value = "";
  targetRect.value = undefined;
  emit("profile", false);
  stepIndex.value = index;
  try {
    const destination = ONBOARDING_STEPS[index]!.route;
    if (route.fullPath !== destination) await router.push(destination);
    if (!mounted) return;
    emit("profile", index === 0);
    await nextTick();
    if (!mounted) return;
    locateTarget(true);
    panel.value?.focus({ preventScroll: true });
    scheduleTarget();
  } catch {
    navigationError.value = "暂时无法打开这个页面，请重试。";
  } finally {
    if (mounted) navigating.value = false;
  }
}
watch(
  () => route.fullPath,
  async () => {
    if (navigating.value || !mounted) return;
    const index = ONBOARDING_STEPS.findIndex(
      (step, index) => index !== 0 && step.route === route.path,
    );
    if (index >= 0 && index !== stepIndex.value) {
      stepIndex.value = index;
      emit("profile", false);
    }
    await nextTick();
    locateTarget(true);
  },
);
const shades = computed(() => {
  const rect = targetRect.value,
    { width, height } = viewport.value;
  if (!rect) return [{ left: 0, top: 0, width, height }];
  return [
    { left: 0, top: 0, width, height: rect.top },
    { left: 0, top: rect.top, width: rect.left, height: rect.height },
    {
      left: rect.left + rect.width,
      top: rect.top,
      width: Math.max(0, width - rect.left - rect.width),
      height: rect.height,
    },
    {
      left: 0,
      top: rect.top + rect.height,
      width,
      height: Math.max(0, height - rect.top - rect.height),
    },
  ];
});
const boxStyle = (box: Box) => ({
  left: `${box.left}px`,
  top: `${box.top}px`,
  width: `${box.width}px`,
  height: `${box.height}px`,
});
const panelStyle = computed(() => {
  const { width: vw, height: vh } = viewport.value;
  const width = Math.min(interacting.value ? 240 : 280, vw - 24),
    height = panelSize.value.height;
  const rect = targetRect.value ?? { left: 12, top: 12, width: 0, height: 0 };
  const clamp = (value: number, max: number) =>
    Math.max(12, Math.min(value, max - 12));
  const middleX =
    interacting.value && targetElement
      ? clamp(targetElement.getBoundingClientRect().left + 12, vw - width)
      : clamp(rect.left + rect.width / 2 - width / 2, vw - width);
  const middleY = clamp(rect.top + rect.height / 2 - height / 2, vh - height);
  const below = { left: middleX, top: rect.top + rect.height + 12 };
  const above = { left: middleX, top: rect.top - height - 12 };
  const right = { left: rect.left + rect.width + 12, top: middleY };
  const left = { left: rect.left - width - 12, top: middleY };
  const candidates = interacting.value
    ? [right, left, above, below]
    : vw <= 760
      ? [below, above, right, left]
      : [right, left, below, above];
  const placement =
    candidates.find(
      (candidate) =>
        candidate.left >= 12 &&
        candidate.top >= 12 &&
        candidate.left + width <= vw - 12 &&
        candidate.top + height <= vh - 12,
    ) ??
    candidates
      .map((candidate) => ({
        left: clamp(candidate.left, vw - width),
        top: clamp(candidate.top, vh - height),
      }))
      .sort((a, b) => {
        const overlap = (point: { left: number; top: number }) =>
          Math.max(
            0,
            Math.min(point.left + width, rect.left + rect.width) -
              Math.max(point.left, rect.left),
          ) *
          Math.max(
            0,
            Math.min(point.top + height, rect.top + rect.height) -
              Math.max(point.top, rect.top),
          );
        return overlap(a) - overlap(b);
      })[0]!;
  return {
    left: `${placement.left}px`,
    top: `${placement.top}px`,
  };
});
function allowed(element: Node | null) {
  return (
    !!element &&
    (panel.value?.contains(element) || targetElement?.contains(element))
  );
}
function onFocus(event: FocusEvent) {
  if (props.suspended) return;
  if (mounted && event.target instanceof Node && !allowed(event.target))
    panel.value?.focus({ preventScroll: true });
  else if (interacting.value) scheduleTarget();
}
function onKey(event: KeyboardEvent) {
  if (props.suspended) return;
  if (event.key === "Escape") {
    if (interacting.value) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    emit("finish", "skipped");
    return;
  }
  if (event.key !== "Tab" || !panel.value) return;
  const controls = [
    ...panel.value.querySelectorAll<HTMLElement>(focusSelector),
    ...(targetElement?.matches(focusSelector) ? [targetElement] : []),
    ...(targetElement?.querySelectorAll<HTMLElement>(focusSelector) ?? []),
  ].filter((element) => !element.matches(":disabled") && rendered(element));
  if (!controls.length) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const index = controls.indexOf(document.activeElement as HTMLElement);
  controls[
    (index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length
  ]?.focus({ preventScroll: true });
}
watch(
  () => props.suspended,
  async (suspended) => {
    if (suspended) return;
    await nextTick();
    locateTarget();
    scheduleTarget();
  },
);
onMounted(async () => {
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("focusin", onFocus, true);
  window.addEventListener("resize", scheduleTarget);
  window.addEventListener("scroll", scheduleTarget, true);
  window.visualViewport?.addEventListener("resize", scheduleTarget);
  if (typeof ResizeObserver !== "undefined") {
    observer = new ResizeObserver(scheduleTarget);
    observer.observe(document.documentElement);
    if (panel.value) observer.observe(panel.value);
  }
  mutationObserver = new MutationObserver((changes) => {
    if (
      changes.some(
        (change) =>
          !(change.target instanceof Element) ||
          !change.target.closest(".onboarding-guide"),
      )
    )
      scheduleTarget();
  });
  mutationObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "hidden", "open"],
  });
  await activateStep(0);
});
onUnmounted(() => {
  mounted = false;
  if (frame !== undefined) cancelAnimationFrame(frame);
  observer?.disconnect();
  mutationObserver?.disconnect();
  delete document.body.dataset.onboardingInteracting;
  document.removeEventListener("keydown", onKey, true);
  document.removeEventListener("focusin", onFocus, true);
  window.removeEventListener("resize", scheduleTarget);
  window.removeEventListener("scroll", scheduleTarget, true);
  window.visualViewport?.removeEventListener("resize", scheduleTarget);
  void nextTick(() => {
    if (
      (!props.restoreFocus || props.restoreFocus()) &&
      priorFocus?.isConnected &&
      !priorFocus.closest("[inert]")
    )
      priorFocus.focus({ preventScroll: true });
  });
});
</script>

<template>
  <Teleport to="body">
    <div
      v-show="!suspended"
      class="onboarding-guide"
      :class="{ 'is-editing': interacting }"
      :data-onboarding-step="currentStep.id"
    >
      <div
        v-for="(shade, index) in shades"
        :key="index"
        class="onboarding-shade"
        :style="boxStyle(shade)"
        aria-hidden="true"
        @pointerdown="!interacting && $event.preventDefault()"
        @wheel="!interacting && $event.preventDefault()"
        @touchmove="!interacting && $event.preventDefault()"
      ></div>
      <div
        v-if="targetRect"
        class="onboarding-spotlight"
        :style="boxStyle(targetRect)"
        aria-hidden="true"
      ></div>
      <section
        ref="panel"
        class="onboarding-dialog"
        :class="{ 'is-interacting': interacting }"
        :style="panelStyle"
        role="dialog"
        :aria-modal="interacting ? undefined : true"
        :aria-labelledby="titleId"
        :aria-describedby="descriptionId"
        tabindex="-1"
      >
        <h2 :id="titleId" class="sr-only">新手引导</h2>
        <header>
          <span class="onboarding-progress" aria-label="引导进度"
            >{{ stepIndex + 1 }} / {{ ONBOARDING_STEPS.length }}</span
          >
          <button
            type="button"
            class="onboarding-skip"
            aria-label="跳过引导"
            @click="emit('finish', 'skipped')"
          >
            跳过
          </button>
        </header>
        <div
          :id="descriptionId"
          class="onboarding-copy"
          aria-live="polite"
          aria-atomic="true"
        >
          <h3>
            <component :is="currentStep.icon" :size="17" aria-hidden="true" />{{
              currentStep.title
            }}
          </h3>
          <p v-if="navigationError" class="onboarding-error" role="alert">
            {{ navigationError }}
          </p>
          <p v-else>
            {{
              navigating
                ? "正在打开页面…"
                : interacting
                  ? "可以直接填写，关闭窗口后继续。"
                  : currentStep.description
            }}
          </p>
        </div>
        <footer v-if="!interacting">
          <button
            type="button"
            class="guide-previous"
            :disabled="stepIndex === 0 || navigating"
            @click="activateStep(stepIndex - 1)"
          >
            <ArrowLeft :size="13" />上一步
          </button>
          <button
            v-if="navigationError"
            type="button"
            class="guide-next"
            @click="activateStep(stepIndex)"
          >
            重试
          </button>
          <button
            v-else-if="stepIndex < ONBOARDING_STEPS.length - 1"
            type="button"
            class="guide-next"
            :disabled="navigating"
            @click="activateStep(stepIndex + 1)"
          >
            下一步<ArrowRight :size="13" />
          </button>
          <button
            v-else
            type="button"
            class="guide-next"
            :disabled="navigating"
            @click="emit('finish', 'completed')"
          >
            开始使用<ArrowRight :size="13" />
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.onboarding-guide {
  position: fixed;
  inset: 0;
  z-index: 2300;
  isolation: isolate;
  pointer-events: none;
}
.onboarding-shade {
  position: fixed;
  background: rgb(15 22 35 / 15%);
  backdrop-filter: blur(1px);
  -webkit-backdrop-filter: blur(1px);
  pointer-events: auto;
}
.is-editing .onboarding-shade {
  background: rgb(15 22 35 / 6%);
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  pointer-events: none;
}
.onboarding-spotlight {
  position: fixed;
  border: 2px solid var(--accent);
  border-radius: 12px;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
  pointer-events: none;
}
.onboarding-dialog {
  position: fixed;
  width: min(280px, calc(100vw - 24px));
  max-height: calc(100dvh - 24px);
  box-sizing: border-box;
  padding: 12px 14px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--panel);
  color: var(--ink);
  box-shadow: 0 6px 24px rgb(15 22 35 / 14%);
  outline: none;
  pointer-events: auto;
}
header,
footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.onboarding-progress {
  color: var(--muted);
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 0;
  border-radius: 9px;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
}
.onboarding-skip {
  min-height: 24px;
  padding: 2px 0 2px 10px;
  background: transparent;
  color: var(--muted);
}
.onboarding-copy h3 {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 5px 0 6px;
  font-size: 15px;
  line-height: 1.4;
  letter-spacing: -0.02em;
}
.onboarding-copy h3 svg {
  color: var(--accent);
  flex-shrink: 0;
}
.onboarding-copy p {
  margin: 0;
  font-size: 12px;
  line-height: 1.65;
  overflow-wrap: anywhere;
}
.onboarding-error {
  color: var(--danger, #b54254);
}
footer {
  margin-top: 11px;
}
footer button {
  min-height: 30px;
  padding: 5px 9px;
}
.guide-previous {
  color: var(--muted);
  background: transparent;
}
.guide-next {
  color: var(--on-accent, #fff);
  background: var(--accent);
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
button:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}
.is-interacting {
  width: min(240px, calc(100vw - 24px));
  padding-block: 9px 11px;
}
.is-interacting .onboarding-copy h3 {
  font-size: 13px;
  margin-top: 1px;
}
.is-interacting .onboarding-copy p {
  color: var(--muted);
  font-size: 11px;
}
:global([data-onboarding]) {
  scroll-margin-top: 88px;
}
</style>
