import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  deactivateAccountDatabase,
} from "../src/data/db";
import {
  DshClient,
  type DshUpdate,
  type JsonMap,
} from "../src/core/dsh/client";
import type { DshHost } from "../src/core/dsh/hosts";
import type { DshSocketEvent, DshTransport } from "../src/core/dsh/transport";

const host: DshHost = {
  id: "test-host",
  name: "测试电脑",
  baseUrl: "http://192.168.1.10:3080",
  createdAt: 1,
};
const cookie = "dsh-auth-test=v1.fixture";
const emptySnapshot = () => ({
  type: "snapshot",
  header: { id: "session-1", version: 4 },
  cursor: -1,
  records: [],
  hasMore: false,
  projections: { asOfSeq: -1, values: { title: "电脑任务" } },
  assistantStream: { revision: 0, activeAttempt: null },
});

class FixtureTransport implements DshTransport {
  callback?: (event: DshSocketEvent) => void;
  socketId = "";
  eventsId = "";
  followId = "";
  generation = 0;
  sent: JsonMap[] = [];
  requests: JsonMap[] = [];
  status = 200;
  autoSnapshot = true;
  request = vi.fn(async (options: Parameters<DshTransport["request"]>[0]) => {
    const envelope = JSON.parse(options.body!);
    this.requests.push({ ...envelope, options });
    const value =
      envelope.method === "session/list"
        ? {
            items: [
              {
                sessionId: "session-1",
                running: false,
                updatedAt: 100,
                cwd: "C:\\work",
                projections: { asOfSeq: 1, values: { title: "电脑任务" } },
              },
            ],
          }
        : envelope.method === "session/create"
          ? { sessionId: "session-2" }
          : { accepted: true };
    return {
      status: this.status,
      body: JSON.stringify({
        type: "server-response",
        rpcId: envelope.rpcId,
        result: { ok: true, value },
      }),
      setCookies: [],
    };
  });
  openSocket = vi.fn(
    async (options: Parameters<DshTransport["openSocket"]>[0]) => {
      this.socketId = options.id;
    },
  );
  closeSocket = vi.fn(async () => undefined);
  addListener = vi.fn(
    async (
      _event: "socketEvent",
      callback: (event: DshSocketEvent) => void,
    ) => {
      this.callback = callback;
      return {
        remove: vi.fn(async () => {
          this.callback = undefined;
        }),
      };
    },
  );
  sendSocket = vi.fn(
    async (options: Parameters<DshTransport["sendSocket"]>[0]) => {
      const frame = JSON.parse(options.data);
      this.sent.push(frame);
      if (frame.type === "open" && frame.endpoint === "$events") {
        this.eventsId = frame.streamId;
        this.item({
          type: "ready",
          clientId: `client-${++this.generation}`,
          host: { home: "C:\\Users\\fixture" },
        });
      }
      if (frame.type === "open" && frame.endpoint === "session/follow") {
        this.followId = frame.streamId;
        if (this.autoSnapshot) this.follow(emptySnapshot());
      }
    },
  );
  item(value: unknown) {
    this.frame({ type: "item", streamId: this.eventsId, value });
  }
  follow(value: unknown) {
    this.frame({ type: "item", streamId: this.followId, value });
  }
  frame(frame: unknown, socketId = this.socketId) {
    this.callback?.({
      id: socketId,
      type: "message",
      data: JSON.stringify(frame),
    });
  }
  approval(eventId = "approval-1") {
    this.item({
      type: "waterfall",
      event: "approval/request",
      eventId,
      agentId: "session-1",
      request: {
        toolName: "Pwsh",
        callId: "call-1",
        reason: "run command",
        displayReason: { "zh-CN": "运行这条命令？" },
      },
    });
  }
}

let client: DshClient;
let transport: FixtureTransport;
let latest: DshUpdate;
beforeEach(async () => {
  await activateAccountDatabase("dsh-fixture-account");
  transport = new FixtureTransport();
  latest = { connection: "closed", error: "" };
  client = new DshClient(
    host,
    cookie,
    (value) => {
      latest = value;
    },
    transport,
  );
});
afterEach(async () => {
  await client.close();
  vi.useRealTimers();
  deactivateAccountDatabase();
});

describe("DSH SessionV3 native protocol", () => {
  it("removes a native listener that finishes registering after close, including concurrent connect callers", async () => {
    let finishRegistration!: () => void;
    const remove = vi.fn(async () => undefined);
    transport.addListener.mockImplementationOnce(
      (_name, callback) =>
        new Promise((resolve) => {
          finishRegistration = () => {
            transport.callback = callback;
            resolve({ remove });
          };
        }),
    );
    const first = client.connect();
    const second = client.connect();
    const completed = Promise.allSettled([first, second]);
    await vi.waitFor(() => expect(transport.addListener).toHaveBeenCalledTimes(1));
    await client.close();
    finishRegistration();
    expect((await completed).map((result) => result.status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(transport.openSocket).not.toHaveBeenCalled();
  });

  it("retires a late native listener after the account changes without opening a socket", async () => {
    let finishRegistration!: () => void;
    const remove = vi.fn(async () => undefined);
    transport.addListener.mockImplementationOnce(
      (_name, callback) =>
        new Promise((resolve) => {
          finishRegistration = () => {
            transport.callback = callback;
            resolve({ remove });
          };
        }),
    );
    const operation = client.connect();
    const completed = Promise.allSettled([operation]);
    await vi.waitFor(() => expect(transport.addListener).toHaveBeenCalledTimes(1));
    deactivateAccountDatabase();
    finishRegistration();
    expect((await completed)[0]?.status).toBe("rejected");
    expect(remove).toHaveBeenCalledTimes(1);
    expect(transport.openSocket).not.toHaveBeenCalled();
  });

  it("waits for real host ready, reads official projections and opens address-based follow", async () => {
    await client.connect();
    expect(latest.connection).toBe("connected");
    expect(await client.listSessions()).toEqual([
      {
        sessionId: "session-1",
        title: "电脑任务",
        cwd: "C:\\work",
        running: false,
        updatedAt: 100,
      },
    ]);
    await client.follow("session-1");
    expect(transport.sent.at(-1)).toMatchObject({
      type: "open",
      endpoint: "session/follow",
      payload: {
        args: {
          request: {
            address: { kind: "session", sessionId: "session-1" },
            assistantStream: true,
          },
        },
      },
    });
    expect(latest.session).toMatchObject({
      title: "电脑任务",
      synced: true,
      events: [],
    });
    expect(transport.openSocket).toHaveBeenCalledWith(
      expect.objectContaining({ baseUrl: host.baseUrl, cookie }),
    );
  });

  it("does not permit prompts or approvals before a real follow snapshot", async () => {
    await client.connect();
    transport.autoSnapshot = false;
    await client.follow("session-1");
    transport.approval();
    expect(latest.session?.synced).toBe(false);
    await expect(client.prompt("session-1", "hello")).rejects.toThrow(
      "实时同步",
    );
    await expect(
      client.answer("approval-1", { kind: "result", value: "allowed-once" }),
    ).rejects.toThrow("失效");
    expect(transport.requests).toHaveLength(0);
  });

  it("reconciles streamed text with the committed assistant message without duplicate output", async () => {
    await client.connect();
    await client.follow("session-1");
    transport.follow({
      type: "event",
      event: { seq: 0, time: 1, type: "turn/start", data: { turn: 0 } },
    });
    transport.follow({
      type: "assistant-stream",
      frame: {
        type: "start",
        attemptId: "attempt-1",
        revision: 1,
        startedAfterSeq: 0,
      },
    });
    transport.follow({
      type: "assistant-stream",
      frame: {
        type: "chunk",
        attemptId: "attempt-1",
        revision: 2,
        index: 0,
        chunk: { type: "text-delta", index: 0, text: "你好" },
      },
    });
    expect(latest.session?.draft).toBe("你好");
    transport.follow({
      type: "assistant-stream",
      frame: {
        type: "end",
        attemptId: "attempt-1",
        revision: 3,
        outcome: { kind: "committed", eventType: "assistant/message", seq: 1 },
      },
    });
    expect(latest.session?.draft).toBe("你好");
    transport.follow({
      type: "event",
      event: {
        seq: 1,
        time: 2,
        type: "assistant/message",
        data: {
          message: {
            id: "message-1",
            role: "assistant",
            content: [{ type: "text", text: "你好" }],
          },
        },
      },
    });
    expect(latest.session?.draft).toBe("");
    expect(
      latest.session?.events.filter(
        (event) => event.type === "assistant/message",
      ),
    ).toHaveLength(1);
    transport.follow({
      type: "event",
      event: { seq: 1, time: 2, type: "assistant/message", data: {} },
    });
    expect(latest.session?.events).toHaveLength(2);
  });

  it("restores the in-progress compact stream from a real snapshot", async () => {
    await client.connect();
    await client.follow("session-1");
    transport.follow({
      ...emptySnapshot(),
      assistantStream: {
        revision: 4,
        activeAttempt: {
          attemptId: "restored",
          stream: [
            { type: "reasoning-chunks", index: 0, texts: ["思考"] },
            { type: "text-chunks", index: 1, texts: ["已", "完成"] },
          ],
        },
      },
    });
    expect(latest.session).toMatchObject({
      draft: "已完成",
      reasoning: "思考",
      running: true,
    });
    transport.follow({
      type: "assistant-stream",
      frame: {
        type: "chunk",
        attemptId: "restored",
        revision: 5,
        chunk: { type: "text-delta", index: 1, text: "。" },
      },
    });
    expect(latest.session?.draft).toBe("已完成。");
  });

  it("answers only live waterfalls using ready clientId and revokes cancelled approvals", async () => {
    await client.connect();
    await client.follow("session-1");
    transport.approval();
    expect(latest.session?.requests[0]).toMatchObject({
      eventId: "approval-1",
      reason: "运行这条命令？",
      toolName: "Pwsh",
    });
    await client.answer("approval-1", {
      kind: "result",
      value: "allowed-once",
    });
    expect(transport.requests.at(-1)).toMatchObject({
      method: "$events/result",
      payload: {
        args: {
          clientId: "client-1",
          eventId: "approval-1",
          outcome: { kind: "result", value: "allowed-once" },
        },
      },
    });
    expect(latest.session?.requests).toEqual([]);
    transport.approval("cancelled");
    transport.item({ type: "cancel", eventId: "cancelled" });
    await expect(
      client.answer("cancelled", { kind: "result", value: "allowed-once" }),
    ).rejects.toThrow("失效");
    expect(transport.requests).toHaveLength(1);
  });

  it("retires old socket approvals and accepts the new generation only after reconnect", async () => {
    vi.useFakeTimers();
    await client.connect();
    await client.follow("session-1");
    transport.approval();
    const oldSocket = transport.socketId,
      oldStream = transport.eventsId;
    transport.callback?.({ type: "closed", id: oldSocket });
    expect(latest.connection).toBe("reconnecting");
    expect(latest.session?.requests).toEqual([]);
    await expect(
      client.answer("approval-1", { kind: "result", value: "allowed-once" }),
    ).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(510);
    expect(latest.connection).toBe("connected");
    transport.frame(
      {
        type: "item",
        streamId: oldStream,
        value: {
          type: "waterfall",
          event: "approval/request",
          eventId: "stale",
          agentId: "session-1",
          request: {},
        },
      },
      oldSocket,
    );
    expect(latest.session?.requests).toEqual([]);
    transport.approval();
    await client.answer("approval-1", { kind: "result", value: "rejected" });
    expect(transport.requests.at(-1)).toMatchObject({
      payload: { args: { clientId: "client-2" } },
    });
  });

  it("resynchronizes sequence gaps and closes all control access when the account changes", async () => {
    vi.useFakeTimers();
    await client.connect();
    await client.follow("session-1");
    transport.follow({
      type: "event",
      event: { seq: 8, time: 1, type: "turn/start", data: {} },
    });
    expect(latest.session?.synced).toBe(false);
    expect(latest.connection).toBe("reconnecting");
    deactivateAccountDatabase();
    await expect(client.listSessions()).rejects.toThrow("连接已结束");
    expect(transport.requests).toHaveLength(0);
    expect(transport.closeSocket).toHaveBeenCalled();
  });

  it("sends official idempotent prompt/cancel payloads and never includes model API keys", async () => {
    await client.connect();
    await client.follow("session-1");
    await client.prompt("session-1", "检查工作目录", "retry-id");
    await client.stop("session-1");
    expect(transport.requests[0]).toMatchObject({
      type: "client-request",
      method: "session/prompt",
      payload: {
        args: {
          request: {
            sessionId: "session-1",
            requestId: "retry-id",
            mode: "queue",
            content: [{ type: "text", text: "检查工作目录" }],
          },
        },
      },
    });
    expect(transport.requests[1]).toMatchObject({
      method: "session/cancel",
      payload: { args: { request: { sessionId: "session-1" } } },
    });
  });

  it("withdraws all controls and stops reconnecting when the host rejects authentication", async () => {
    vi.useFakeTimers();
    await client.connect();
    await client.follow("session-1");
    transport.approval();
    transport.status = 401;
    await expect(client.listSessions()).rejects.toThrow("登录已失效");
    expect(latest.connection).toBe("unauthorized");
    expect(latest.session?.requests).toEqual([]);
    expect(latest.session?.synced).toBe(false);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(transport.openSocket).toHaveBeenCalledTimes(1);
    await expect(
      client.answer("approval-1", { kind: "result", value: "allowed-once" }),
    ).rejects.toThrow("失效");
  });
});
