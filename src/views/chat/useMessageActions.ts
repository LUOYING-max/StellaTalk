import { onBeforeUnmount, onMounted, ref, watch, type Ref } from "vue";
import type { Message } from "../../data/models";

/** Bubble actions share the same hold threshold as the conversation list. */
export function useMessageActions(
  conversationId: Ref<string>,
  disabled: Ref<boolean>,
) {
  const selectedId = ref("");
  const origin = ref<HTMLElement>();
  const anchor = ref<HTMLElement>();
  const selectedText = ref("");
  const touchSelection = ref(false);
  let press:
    | {
        pointer: number;
        x: number;
        y: number;
        timer: ReturnType<typeof setTimeout>;
      }
    | undefined;
  let suppressClick = false;

  function cancelPress() {
    if (press) clearTimeout(press.timer);
    press = undefined;
  }
  function eligible(event: Event, message: Message) {
    return (
      !disabled.value &&
      message.conversationId === conversationId.value &&
      message.status !== "streaming" &&
      message.status !== "sending" &&
      !(
        event.target instanceof Element &&
        event.target.closest("a,button,input,textarea,select")
      )
    );
  }
  function close(restoreFocus = true) {
    cancelPress();
    const wasOpen = !!selectedId.value;
    selectedId.value = "";
    selectedText.value = "";
    if (wasOpen && restoreFocus && origin.value?.isConnected)
      origin.value.focus({ preventScroll: true });
  }
  function open(
    message: Message,
    target: EventTarget | null,
    pressedTarget: EventTarget | null = target,
  ) {
    cancelPress();
    if (disabled.value || message.conversationId !== conversationId.value)
      return;
    origin.value = target instanceof HTMLElement ? target : undefined;
    const bubble =
      pressedTarget instanceof Element
        ? pressedTarget.closest<HTMLElement>(".message-content,.message-reply")
        : undefined;
    anchor.value =
      bubble && origin.value?.contains(bubble) ? bubble : origin.value;
    // Moving focus into the action card can collapse a desktop text selection.
    // Snapshot only a selection wholly inside this same logical message.
    const selection = window.getSelection();
    selectedText.value =
      selection?.anchorNode &&
      selection.focusNode &&
      origin.value?.contains(selection.anchorNode) &&
      origin.value.contains(selection.focusNode)
        ? selection.toString().trim()
        : "";
    selectedId.value = message.id;
  }
  function startPress(event: PointerEvent, message: Message) {
    cancelPress();
    // Some Android WebViews advertise a fine pointer even for real touch.
    // Apply the same local selection policy as soon as a touch starts.
    touchSelection.value = ["touch", "pen"].includes(event.pointerType);
    if (
      !eligible(event, message) ||
      selectedId.value ||
      event.button !== 0 ||
      event.isPrimary === false ||
      !touchSelection.value
    )
      return;
    const snapshot = conversationId.value;
    const target = event.currentTarget;
    const pressedTarget = event.target;
    press = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        if (!press || snapshot !== conversationId.value) return;
        suppressClick = true;
        open(message, target, pressedTarget);
      }, 550),
    };
  }
  function movePress(event: PointerEvent) {
    if (
      press &&
      press.pointer === event.pointerId &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) >= 7
    )
      cancelPress();
  }
  function finishPress(event: PointerEvent) {
    if (press?.pointer === event.pointerId) cancelPress();
  }
  function contextMenu(event: MouseEvent, message: Message) {
    if (!eligible(event, message)) return;
    event.preventDefault();
    suppressClick ||=
      !!press || ["touch", "pen"].includes((event as PointerEvent).pointerType);
    open(message, event.currentTarget, event.target);
  }
  function guardSelection(event: Event) {
    if (
      touchSelection.value &&
      !(
        event.target instanceof Element &&
        event.target.closest("input,textarea,select,[contenteditable]")
      )
    )
      event.preventDefault();
  }
  function keydown(event: KeyboardEvent, message: Message) {
    if (
      !eligible(event, message) ||
      (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
    )
      return;
    event.preventDefault();
    open(message, event.currentTarget);
  }
  function resetClick() {
    suppressClick = false;
  }
  function guardClick(event: MouseEvent) {
    if (!suppressClick || event.detail === 0) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  function onScroll() {
    close(false);
  }
  function onResize() {
    close();
  }
  watch(conversationId, () => close(false));
  watch(disabled, (value) => {
    if (value) close();
  });
  onMounted(() => {
    document.addEventListener("pointerdown", resetClick, true);
    document.addEventListener("click", guardClick, true);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
  });
  onBeforeUnmount(() => {
    cancelPress();
    document.removeEventListener("pointerdown", resetClick, true);
    document.removeEventListener("click", guardClick, true);
    document.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onResize);
  });
  return {
    selectedId,
    origin,
    anchor,
    selectedText,
    touchSelection,
    close,
    startPress,
    movePress,
    finishPress,
    cancelPress,
    contextMenu,
    keydown,
    guardSelection,
  };
}
