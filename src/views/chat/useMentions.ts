import { computed, onBeforeUnmount, ref, watch, type Ref } from "vue";
import type { Persona } from "../../data/models";

interface MentionToken {
  personaId: string;
  label: string;
  start: number;
  end: number;
}

export function useMentions(
  draft: Ref<string>,
  textarea: Ref<HTMLTextAreaElement | undefined>,
  candidates: Ref<Persona[]>,
  conversationId: Ref<string>,
  disabled: Ref<boolean>,
) {
  const open = ref(false);
  const query = ref("");
  const active = ref(0);
  const composing = ref(false);
  const tokens = ref<MentionToken[]>([]);
  let previous = draft.value;
  let inputRange: { start: number; end: number; value: string } | undefined;
  let insertion = { start: 0, end: 0, conversationId: "" };
  let press:
    { x: number; y: number; timer: ReturnType<typeof setTimeout> } | undefined;
  let pressActivated = false;
  const filtered = computed(() =>
    candidates.value.filter((person) =>
      person.name.toLocaleLowerCase().includes(query.value.toLocaleLowerCase()),
    ),
  );
  const selectedIds = computed(() => [
    ...new Set(
      tokens.value
        .filter(
          (token) =>
            draft.value.slice(token.start, token.end) === token.label &&
            candidates.value.some((person) => person.id === token.personaId),
        )
        .map((token) => token.personaId),
    ),
  ]);

  watch(
    draft,
    (value) => {
      let start = 0;
      while (
        start < previous.length &&
        start < value.length &&
        previous[start] === value[start]
      )
        start++;
      let oldEnd = previous.length;
      let newEnd = value.length;
      while (
        oldEnd > start &&
        newEnd > start &&
        previous[oldEnd - 1] === value[newEnd - 1]
      ) {
        oldEnd--;
        newEnd--;
      }
      const hint = inputRange;
      inputRange = undefined;
      if (hint?.value === previous) {
        const inserted = value.length - previous.length + hint.end - hint.start;
        if (
          inserted >= 0 &&
          value.slice(0, hint.start) === previous.slice(0, hint.start) &&
          value.slice(hint.start + inserted) === previous.slice(hint.end)
        ) {
          start = hint.start;
          oldEnd = hint.end;
          newEnd = start + inserted;
        }
      }
      const delta = newEnd - oldEnd;
      tokens.value = tokens.value.flatMap((token) => {
        if (token.end <= start) return [token];
        if (token.start >= oldEnd)
          return [
            { ...token, start: token.start + delta, end: token.end + delta },
          ];
        return [];
      });
      previous = value;
    },
    { flush: "sync" },
  );

  function close() {
    open.value = false;
    query.value = "";
    active.value = 0;
  }
  function beforeInput(event: Event) {
    inputRange = undefined;
    const field = textarea.value;
    if (!field || field.value !== draft.value) return;
    let start = field.selectionStart;
    let end = field.selectionEnd;
    const type = (event as InputEvent).inputType;
    if (start === end && type === "deleteContentBackward")
      start = Math.max(0, start - 1);
    else if (start === end && type === "deleteContentForward")
      end = Math.min(draft.value.length, end + 1);
    else if (start === end && type?.startsWith("delete")) return;
    inputRange = { start, end, value: draft.value };
  }
  function sync() {
    if (disabled.value || composing.value) return close();
    const end = textarea.value?.selectionStart ?? draft.value.length;
    const prefix = draft.value.slice(0, end);
    const start = prefix.lastIndexOf("@");
    const text = prefix.slice(start + 1);
    if (start < 0 || /[\s@]/u.test(text)) return close();
    insertion = { start, end, conversationId: conversationId.value };
    query.value = text;
    active.value = 0;
    open.value = true;
  }
  function show(personaId?: string) {
    if (disabled.value || !candidates.value.length) return;
    const start = textarea.value?.selectionStart ?? draft.value.length;
    insertion = {
      start,
      end: textarea.value?.selectionEnd ?? start,
      conversationId: conversationId.value,
    };
    query.value = "";
    active.value = Math.max(
      0,
      candidates.value.findIndex((person) => person.id === personaId),
    );
    open.value = true;
  }
  function choose(personaId: string) {
    if (
      !open.value ||
      insertion.conversationId !== conversationId.value ||
      disabled.value
    )
      return;
    const person = candidates.value.find((item) => item.id === personaId);
    if (!person) return close();
    const label = "@" + person.name;
    const { start, end } = insertion;
    inputRange = undefined;
    draft.value =
      draft.value.slice(0, start) + label + " " + draft.value.slice(end);
    tokens.value.push({ personaId, label, start, end: start + label.length });
    close();
    return start + label.length + 1;
  }
  function keydown(event: KeyboardEvent) {
    if (composing.value || event.isComposing || event.keyCode === 229)
      return false;
    if (!open.value) return false;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return true;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const length = filtered.value.length;
      if (length)
        active.value =
          (active.value + (event.key === "ArrowDown" ? 1 : -1) + length) %
          length;
      return true;
    }
    if (event.key === "Tab") close();
    return event.key === "Enter";
  }
  function cancelPress() {
    if (press) clearTimeout(press.timer);
    press = undefined;
  }
  function startPress(
    event: PointerEvent,
    personaId?: string,
    activate: (personaId?: string) => void = show,
  ) {
    cancelPress();
    pressActivated = false;
    if (disabled.value || (event.button !== undefined && event.button !== 0))
      return;
    const snapshot = conversationId.value;
    press = {
      x: event.clientX,
      y: event.clientY,
      timer: setTimeout(() => {
        press = undefined;
        if (snapshot === conversationId.value) {
          pressActivated = true;
          activate(personaId);
        }
      }, 500),
    };
  }
  function contextPress(
    personaId?: string,
    activate: (personaId?: string) => void = show,
  ) {
    cancelPress();
    if (pressActivated) {
      pressActivated = false;
      return;
    }
    activate(personaId);
  }
  function movePress(event: PointerEvent) {
    if (
      press &&
      Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10
    )
      cancelPress();
  }
  function restore(ids: string[]) {
    tokens.value = [];
    const used = new Set<number>();
    for (const personaId of ids) {
      const person = candidates.value.find((item) => item.id === personaId);
      if (!person) continue;
      const label = "@" + person.name;
      let start = draft.value.indexOf(label);
      while (start !== -1 && used.has(start))
        start = draft.value.indexOf(label, start + label.length);
      if (start !== -1) {
        used.add(start);
        tokens.value.push({
          personaId,
          label,
          start,
          end: start + label.length,
        });
      }
    }
  }
  watch(conversationId, () => {
    close();
    cancelPress();
    pressActivated = false;
    tokens.value = [];
    composing.value = false;
  });
  watch(disabled, (value) => {
    if (value) {
      close();
      cancelPress();
    }
  });
  onBeforeUnmount(cancelPress);
  return {
    open,
    query,
    active,
    composing,
    filtered,
    selectedIds,
    close,
    sync,
    show,
    choose,
    keydown,
    startPress,
    contextPress,
    movePress,
    cancelPress,
    restore,
    beforeInput,
  };
}
