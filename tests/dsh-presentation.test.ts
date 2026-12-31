import { describe, expect, it } from "vitest";
import type { DshLogEvent, JsonMap } from "../src/core/dsh/client";
import {
  DSH_SYNTHETIC_USER_SOURCES,
  dshPresentationEvent,
  dshPresentationEvents,
} from "../src/core/dsh/presentation";

function event(
  source?: unknown,
  content: unknown = [{ type: "text", text: "fixture message" }],
  type = "user/message",
): DshLogEvent {
  return {
    seq: 42,
    time: 1794412800000,
    type,
    data: {
      id: "fixture-message-id",
      role: type === "user/message" ? "user" : "assistant",
      content,
      ...(source === undefined ? {} : { source }),
    },
  };
}

function freeze<T>(value: T): T {
  if (value && typeof value === "object") {
    Object.freeze(value);
    for (const child of Object.values(value)) freeze(child);
  }
  return value;
}

describe("DSH chat presentation provenance", () => {
  // Direct-data shapes captured from dsh web 0.2.0-rc.2 follow fixtures. Time
  // shape is from dsh-time-context 0.2.2-rc.1's createUserMessage call.
  it.each([
    {
      kind: "runtime-context",
      form: "snapshot",
      sections: [{ name: "sandbox:policy", text: "fixture policy" }],
    },
    {
      kind: "skill-catalog",
      form: "catalog",
      entries: [{ name: "example-skill", description: "Fixture skill" }],
    },
    {
      kind: "time-context",
      form: "snapshot",
      sections: [{ name: "time-context", text: "fixture time sample" }],
    },
  ])("hides verified injected user/message source $kind", (source) => {
    const raw = freeze(event(source));
    expect(dshPresentationEvent(raw)).toBeUndefined();
    expect(raw.seq).toBe(42);
    expect(raw.data.source).toEqual(source);
    expect(raw.data.content).toEqual([
      { type: "text", text: "fixture message" },
    ]);
  });

  it.each(DSH_SYNTHETIC_USER_SOURCES)(
    "uses the explicit provenance tag for synthetic source %s",
    (kind) => {
      expect(dshPresentationEvent(event({ kind }))).toBeUndefined();
    },
  );

  it.each([
    "Current runtime context. This snapshot supersedes earlier runtime-context snapshots.",
    "<system-reminder>Available skills and time sampling</system-reminder>",
    '{"source":{"kind":"runtime-context"}}',
    "```ts\nconst source = { kind: 'skill-catalog' };\n```",
    "Current time context: 2026-11-11. Browser time zone for this request: Asia/Shanghai.",
    "runtime-context skill-catalog time-context repeat-tool-reminder goal schedule",
  ])("keeps a real user's text verbatim: %s", (text) => {
    const raw = freeze(
      event({ kind: "user", rpcId: "fixture-rpc-id" }, [
        { type: "text", text },
      ]),
    );
    expect(dshPresentationEvent(raw)).toBe(raw);
    expect(raw.data.content).toEqual([{ type: "text", text }]);
  });

  it.each([
    undefined,
    null,
    "runtime-context",
    {},
    { kind: 42 },
    { kind: "unknown-plugin", form: "snapshot" },
    {
      kind: "user-question-reply",
      callId: "fixture-call",
      outcome: "answered",
    },
    { kind: "agent-message", senderSessionId: "fixture-agent" },
    { kind: "team-message", senderName: "fixture-agent" },
    { kind: "subagent-settled", form: "notice", summary: "fixture output" },
    { kind: "webhook", form: "notice", summary: "fixture delivery" },
  ])(
    "preserves unknown, legacy, human-answer and relayed sources: %o",
    (source) => {
      const raw = freeze(event(source));
      expect(dshPresentationEvent(raw)).toBe(raw);
    },
  );

  it.each([
    "assistant/message",
    "tool/call",
    "tool/result",
    "approval/requested",
    "approval/decided",
    "turn/end",
  ])(
    "never changes non-user event %s even if it carries a synthetic-looking source",
    (type) => {
      const raw = freeze(
        event(
          { kind: "runtime-context" },
          [
            {
              type: "text",
              text: "<system-reminder>fixture</system-reminder>",
            },
          ],
          type,
        ),
      );
      expect(dshPresentationEvent(raw)).toBe(raw);
    },
  );

  it("does not use arbitrary metadata fields or a context form as a hiding signal", () => {
    const raw = freeze({
      ...event({ kind: "user", form: "snapshot" }),
      metadata: { source: { kind: "runtime-context" }, injected: true },
    });
    expect(dshPresentationEvent(raw)).toBe(raw);
  });

  it("supports nested user message envelopes without modifying wrapper metadata", () => {
    const original = event({ kind: "runtime-context" });
    const nested = freeze({
      ...original,
      data: { turn: 2, message: original.data },
    });
    expect(dshPresentationEvent(nested)).toBeUndefined();
    expect(nested.data.turn).toBe(2);
    expect(nested.data.message).toBe(original.data);
  });

  it("removes only source-tagged context blocks from mixed human input", () => {
    const user = {
      type: "text",
      text: "<system-reminder>this is my code</system-reminder>",
    };
    const context = {
      type: "text",
      text: "fixture runtime payload",
      source: { kind: "runtime-context" },
    };
    const image = {
      type: "image",
      attachment: { attachmentId: "fixture-image" },
    };
    const unknown = {
      type: "text",
      text: "fixture plugin input",
      source: { kind: "unknown-plugin" },
    };
    const raw = freeze(
      event({ kind: "user", rpcId: "fixture-rpc" }, [
        user,
        context,
        image,
        unknown,
      ]),
    );
    const presented = dshPresentationEvent(raw)!;
    expect(presented).not.toBe(raw);
    expect(presented.seq).toBe(raw.seq);
    expect(presented.time).toBe(raw.time);
    expect(presented.data.content).toEqual([user, image, unknown]);
    expect(presented.data.source).toBe(raw.data.source);
    expect(raw.data.content as unknown[]).toHaveLength(4);
  });

  it("keeps explicitly human blocks inside a synthetic envelope and inherits untagged context", () => {
    const user = {
      type: "text",
      text: "fixture user input",
      source: { kind: "user" },
    };
    const raw = freeze(
      event({ kind: "runtime-context" }, [
        { type: "text", text: "fixture inherited context" },
        user,
        {
          type: "text",
          text: "fixture time",
          source: { kind: "time-context" },
        },
      ]),
    );
    const presented = dshPresentationEvent(raw)!;
    expect(presented.data.content).toEqual([user]);
    expect(raw.data.content).toHaveLength(3);
  });

  it("preserves the nested envelope when projecting mixed content", () => {
    const raw = freeze({
      ...event(),
      data: {
        turn: 2,
        step: 3,
        message: event({ kind: "user" }, [
          { type: "text", text: "fixture human input" },
          {
            type: "text",
            text: "fixture time",
            source: { kind: "time-context" },
          },
        ]).data,
      },
    });
    const presented = dshPresentationEvent(raw)!;
    expect(presented.data.turn).toBe(2);
    expect(presented.data.step).toBe(3);
    expect((presented.data.message as JsonMap).content).toEqual([
      { type: "text", text: "fixture human input" },
    ]);
    expect((raw.data.message as JsonMap).content).toHaveLength(2);
  });

  it("does not create an empty user bubble when every explicitly tagged block is synthetic", () => {
    const raw = event({ kind: "user" }, [
      { type: "text", text: "fixture time", source: { kind: "time-context" } },
    ]);
    expect(dshPresentationEvent(raw)).toBeUndefined();
    expect(
      dshPresentationEvent(event({ kind: "runtime-context" }, [])),
    ).toBeUndefined();
  });

  it("keeps image/file-only real input and does not reinterpret text as an encoded message", () => {
    const raw = freeze(
      event({ kind: "user" }, [
        { type: "image", attachment: { attachmentId: "fixture-image" } },
        { type: "file", attachment: { attachmentId: "fixture-file" } },
      ]),
    );
    expect(dshPresentationEvent(raw)).toBe(raw);
    const encoded = event(undefined, [
      { type: "text", text: '{"source":{"kind":"time-context"}}' },
    ]);
    expect(dshPresentationEvent(encoded)).toBe(encoded);
  });

  it("leaves durable history, cursor and gaps intact while deriving snapshot or live rows", () => {
    const rawEvents = freeze([
      { ...event({ kind: "user" }), seq: 100 },
      { ...event({ kind: "runtime-context" }), seq: 101 },
      { ...event({ kind: "skill-catalog" }), seq: 102 },
      { ...event({ kind: "time-context" }), seq: 103 },
      {
        ...event(
          { kind: "model" },
          [{ type: "text", text: "fixture answer" }],
          "assistant/message",
        ),
        seq: 104,
      },
    ]);
    const snapshot = freeze({ events: rawEvents, cursor: 104, hasMore: true });
    expect(
      dshPresentationEvents(snapshot.events).map((row) => row.seq),
    ).toEqual([100, 104]);
    expect(snapshot.events).toBe(rawEvents);
    expect(snapshot.events.map((row) => row.seq)).toEqual([
      100, 101, 102, 103, 104,
    ]);
    expect(snapshot.cursor).toBe(104);
    expect(snapshot.hasMore).toBe(true);
    const appended = freeze({ ...event({ kind: "time-context" }), seq: 105 });
    expect(
      dshPresentationEvents([...rawEvents, appended]).map((row) => row.seq),
    ).toEqual([100, 104]);
    expect(appended.seq).toBe(105);
  });
});
