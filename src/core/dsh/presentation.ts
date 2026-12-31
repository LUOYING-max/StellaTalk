import type { DshLogEvent, JsonMap } from "./client";

/**
 * Explicit model-facing context sources in DSH 0.2.2-rc.1. These are message
 * provenance tags, never words to search for inside a person's text.
 *
 * Core kinds come from dsh-llm's MessageSourceMap. The time, tmux, repeat-tool
 * and skill-catalog kinds come from their plugins' createUserMessage calls.
 * Relayed agent/team/webhook inputs and human question replies stay visible.
 */
export const DSH_SYNTHETIC_USER_SOURCES = Object.freeze([
  "system-prompt",
  "model-selection",
  "tool-registry",
  "action-cards",
  "runtime-context",
  "working-directory",
  "user-approval",
  "skill-invocation",
  "skill-catalog",
  "time-context",
  "tmux-context",
  "repeat-tool-reminder",
  "ptc-mode",
  "compact-checkpoint",
  "cordis-host-runner",
  "goal",
  "plan-mode",
  "schedule",
  "session-reference",
] as const);

const synthetic = new Set<string>(DSH_SYNTHETIC_USER_SOURCES);

function object(value: unknown): JsonMap | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonMap)
    : undefined;
}

function sourceKind(source: unknown): string | undefined {
  const kind = object(source)?.kind;
  return typeof kind === "string" ? kind : undefined;
}

function presentationMessage(message: JsonMap): JsonMap | undefined {
  const inherited = sourceKind(message.source);
  const hidden = inherited !== undefined && synthetic.has(inherited);
  if (!Array.isArray(message.content)) return hidden ? undefined : message;

  let changed = false;
  const content = message.content.filter((part) => {
    // Current DSH ContentBlock has message-level provenance. Honor an explicit
    // block-level source if an extension supplies one, without parsing text or
    // assuming unknown source/form/metadata fields identify injected context.
    const kind = sourceKind(object(part)?.source) ?? inherited;
    if (kind !== undefined && synthetic.has(kind)) {
      changed = true;
      return false;
    }
    return true;
  });
  if (content.length === 0 && (hidden || changed)) return undefined;
  return changed ? { ...message, content } : message;
}

/**
 * Derive a chat row without modifying the durable event, its seq, or its data.
 * SessionV3 user/message normally stores Message directly in data; accept a
 * nested message envelope too. Every other event type passes through unchanged.
 */
export function dshPresentationEvent(
  event: DshLogEvent,
): DshLogEvent | undefined {
  if (event.type !== "user/message") return event;
  const nested = !Array.isArray(event.data.content)
    ? object(event.data.message)
    : undefined;
  const message = nested ?? event.data;
  const presented = presentationMessage(message);
  if (!presented) return undefined;
  if (presented === message) return event;
  return {
    ...event,
    data: nested ? { ...event.data, message: presented } : presented,
  };
}

/** Presentation only: callers must keep raw events for follow/replay cursors. */
export function dshPresentationEvents(
  events: readonly DshLogEvent[],
): DshLogEvent[] {
  return events.flatMap((event) => {
    const presented = dshPresentationEvent(event);
    return presented ? [presented] : [];
  });
}
