import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
  type Ref,
} from "vue";
import type { Message } from "../../data/models";

/** Bubble actions share the same hold threshold as the conversation list. */
export function useMessageActions(
  conversationId: Ref<string>,
  disabled: Ref<boolean>,
) {
  const selectedId = ref("");
  const menu = ref<HTMLElement>();
  const position = ref({ left: "12px", top: "12px" });
  let origin: HTMLElement | undefined;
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
    if (wasOpen && restoreFocus && origin?.isConnected)
      origin.focus({ preventScroll: true });
  }
  function open(
    message: Message,
    target: EventTarget | null,
    x?: number,
    y?: number,
  ) {
    cancelPress();
    if (disabled.value || message.conversationId !== conversationId.value)
      return;
    origin = target instanceof HTMLElement ? target : undefined;
    const bounds = origin?.getBoundingClientRect();
    const left = x ?? (bounds?.left ?? 12) + 24;
    const top = (y ?? bounds?.top ?? 72) - 60;
    const viewport = window.visualViewport;
    const minX = (viewport?.offsetLeft ?? 0) + 12;
    const minY = (viewport?.offsetTop ?? 0) + 12;
    const right =
      (viewport?.offsetLeft ?? 0) + (viewport?.width ?? window.innerWidth) - 12;
    const bottom =
      (viewport?.offsetTop ?? 0) +
      (viewport?.height ?? window.innerHeight) -
      12;
    position.value = {
      left: `${Math.max(minX, Math.min(left, right - 140))}px`,
      top: `${Math.max(minY, Math.min(top, bottom - 56))}px`,
    };
    selectedId.value = message.id;
    void nextTick(() =>
      menu.value
        ?.querySelector<HTMLButtonElement>("button")
        ?.focus({ preventScroll: true }),
    );
  }
  function startPress(event: PointerEvent, message: Message) {
    cancelPress();
    if (
      !eligible(event, message) ||
      selectedId.value ||
      event.button !== 0 ||
      event.isPrimary === false ||
      !["touch", "pen"].includes(event.pointerType) ||
      window.getSelection()?.toString()
    )
      return;
    const snapshot = conversationId.value;
    const target = event.currentTarget;
    press = {
      pointer: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        if (
          !press ||
          snapshot !== conversationId.value ||
          window.getSelection()?.toString()
        )
          return;
        suppressClick = true;
        open(message, target, event.clientX, event.clientY);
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
    if (!eligible(event, message) || window.getSelection()?.toString()) return;
    event.preventDefault();
    suppressClick ||=
      !!press || ["touch", "pen"].includes((event as PointerEvent).pointerType);
    open(message, event.currentTarget, event.clientX, event.clientY);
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
    menu,
    position,
    close,
    startPress,
    movePress,
    finishPress,
    cancelPress,
    contextMenu,
    keydown,
  };
}
