import { activeAccountId } from "../../data/db";
import { type DshHost, requireDshAccount } from "./hosts";
import {
  type DshSocketEvent,
  type DshTransport,
  dshTransport,
} from "./transport";

export type JsonMap = Record<string, unknown>;
export const asMap = (value: unknown): JsonMap =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as JsonMap)
    : {};
const text = (value: unknown) => (typeof value === "string" ? value : "");
const array = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

export interface DshSessionSummary {
  sessionId: string;
  title: string;
  cwd: string;
  running: boolean;
  updatedAt: number;
}
export interface DshLogEvent {
  seq: number;
  time: number;
  type: string;
  data: JsonMap;
}
export interface DshQuestion {
  id: string;
  question: string;
  detail: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
}
export interface DshPendingRequest {
  eventId: string;
  sessionId: string;
  kind: "approval" | "question";
  toolName: string;
  callId: string;
  reason: string;
  questions: DshQuestion[];
  timed: boolean;
  generation: number;
}
export interface DshSessionState {
  sessionId: string;
  title: string;
  events: DshLogEvent[];
  cursor: number;
  hasMore: boolean;
  synced: boolean;
  running: boolean;
  draft: string;
  reasoning: string;
  requests: DshPendingRequest[];
}
export type DshConnectionState =
  "connecting" | "connected" | "reconnecting" | "unauthorized" | "closed";
export interface DshUpdate {
  connection: DshConnectionState;
  error: string;
  session?: DshSessionState;
}

function logEvent(raw: unknown): DshLogEvent {
  const value = asMap(raw);
  if (!Number.isSafeInteger(value.seq) || typeof value.type !== "string")
    throw new Error("会话记录缺少有效序号。");
  return {
    seq: value.seq as number,
    time: typeof value.time === "number" ? value.time : 0,
    type: value.type,
    data: asMap(value.data),
  };
}

export function dshMessageText(raw: unknown, kind = "text"): string {
  return array(asMap(raw).content)
    .map(asMap)
    .filter((part) => part.type === kind)
    .map((part) => text(part.text))
    .join("");
}

/** DSH 0.2 SessionV3 protocol. Each connection is owned by one local account. */
export class DshClient {
  private readonly owner = requireDshAccount();
  private socketId = "";
  private eventsStreamId = "";
  private followStreamId = "";
  private clientId = "";
  private generation = 0;
  private closed = false;
  private listener?: { remove(): Promise<void> };
  private connecting?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private readyTimer?: ReturnType<typeof setTimeout>;
  private attempt = 0;
  private readyResolve?: () => void;
  private readyReject?: (error: Error) => void;
  private readonly pending = new Map<string, DshPendingRequest>();
  private readonly running = new Map<string, boolean>();
  private blocks = new Map<number, { type: string; text: string }>();
  private streamRevision = -1;
  private streamAttempt = "";
  private endedCommitSeq: number | undefined;
  private followVersion = 0;
  private connection: DshConnectionState = "connecting";
  private error = "";
  private session?: DshSessionState;

  constructor(
    readonly host: DshHost,
    private readonly cookie: string,
    private readonly onUpdate: (update: DshUpdate) => void,
    private readonly transport: DshTransport = dshTransport(),
  ) {
    this.host = Object.freeze({ ...host });
  }

  private current() {
    if (this.closed || activeAccountId() !== this.owner) {
      void this.close();
      throw new Error("远程连接已结束，请重新连接主机。");
    }
    requireDshAccount(this.owner);
  }

  private publish() {
    if (this.closed || activeAccountId() !== this.owner) return;
    if (this.session)
      this.session.requests = [...this.pending.values()].filter(
        (item) =>
          item.sessionId === this.session?.sessionId &&
          item.generation === this.generation,
      );
    this.onUpdate({
      connection: this.connection,
      error: this.error,
      session: this.session
        ? {
            ...this.session,
            events: [...this.session.events],
            requests: [...this.session.requests],
          }
        : undefined,
    });
  }

  async rpc(endpoint: string, args: JsonMap = {}): Promise<unknown> {
    this.current();
    const rpcId = crypto.randomUUID();
    let response;
    try {
      response = await this.transport.request({
        baseUrl: this.host.baseUrl,
        hostHeader: this.host.hostHeader,
        cookie: this.cookie,
        method: "POST",
        path: `/api/${endpoint}`,
        body: JSON.stringify({
          type: "client-request",
          rpcId,
          method: endpoint,
          payload: { args },
        }),
      });
    } catch {
      throw new Error("主机请求失败，请检查电脑与网络连接。");
    }
    this.current();
    if (response.status === 401 || response.status === 403) {
      this.connection = "unauthorized";
      this.error =
        response.status === 401
          ? "主机登录已失效，请重新登录。"
          : "主机拒绝此地址，请检查 Host 设置。";
      this.clientId = "";
      this.pending.clear();
      const socketId = this.socketId;
      this.socketId = "";
      clearTimeout(this.timer);
      this.timer = undefined;
      clearTimeout(this.readyTimer);
      this.readyReject?.(new Error(this.error));
      this.readyResolve = this.readyReject = undefined;
      if (socketId)
        void this.transport
          .closeSocket({ id: socketId })
          .catch(() => undefined);
      if (this.session) this.session.synced = false;
      this.publish();
      throw new Error(this.error);
    }
    if (response.status !== 200)
      throw new Error(`主机请求失败（HTTP ${response.status}）。`);
    let envelope: JsonMap;
    try {
      envelope = asMap(JSON.parse(response.body));
    } catch {
      throw new Error("主机返回了无效的协议数据。");
    }
    const result = asMap(envelope.result);
    if (
      envelope.type !== "server-response" ||
      (result.ok === true && envelope.rpcId !== rpcId)
    )
      throw new Error("主机响应与请求不匹配。");
    if (result.ok === false) {
      const code = text(asMap(result.error).code);
      const messages: Record<string, string> = {
        "session/writer-held": "此会话正被其他主机进程占用。",
        "session/agent-busy": "此会话由子智能体管理，请在 DSH 网页中打开。",
        "gateway/bad-request": "主机未接受请求，请检查会话与输入内容。",
        METHOD_NOT_ALLOWED: "当前主机不支持此操作。",
      };
      throw new Error(
        messages[code] ??
          `主机未完成请求${/^[\w/-]{1,80}$/u.test(code) ? `（${code}）` : ""}。`,
      );
    }
    if (result.ok !== true) throw new Error("主机返回了无效的结果。");
    return result.value;
  }

  async connect(): Promise<void> {
    this.current();
    if (this.clientId && this.connection === "connected") return;
    if (this.connecting) return this.connecting;
    const operation = (async () => {
      if (!this.listener) {
        const listener = await this.transport.addListener(
          "socketEvent",
          (event) => this.handleSocket(event),
        );
        // close() can run while the native listener is still being registered.
        // Retire that late handle before it can ever become an active listener.
        if (this.closed || activeAccountId() !== this.owner) {
          await listener.remove();
          this.current();
        }
        this.listener = listener;
      }
      this.current();
      clearTimeout(this.timer);
      this.timer = undefined;
      await this.openSocket();
    })();
    this.connecting = operation;
    try {
      await operation;
    } finally {
      if (this.connecting === operation) this.connecting = undefined;
    }
  }

  private async openSocket(): Promise<void> {
    this.current();
    const oldId = this.socketId;
    this.socketId = crypto.randomUUID();
    this.clientId = "";
    this.eventsStreamId = crypto.randomUUID();
    this.followStreamId = "";
    this.pending.clear();
    if (this.session) this.session.synced = false;
    this.connection = this.generation ? "reconnecting" : "connecting";
    this.publish();
    if (oldId)
      void this.transport.closeSocket({ id: oldId }).catch(() => undefined);
    const socketId = this.socketId;
    const ready = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(
        () => this.lost("主机未完成连接握手，请重试。"),
        15_000,
      );
    });
    // Attach rejection handling before native open (which can itself take time).
    void ready.catch(() => undefined);
    try {
      await this.transport.openSocket({
        id: socketId,
        baseUrl: this.host.baseUrl,
        hostHeader: this.host.hostHeader,
        cookie: this.cookie,
      });
      this.current();
      if (socketId !== this.socketId) throw new Error("连接已被更新。");
      await this.send({
        type: "open",
        streamId: this.eventsStreamId,
        endpoint: "$events",
        payload: { args: {} },
      });
      await ready;
    } catch {
      if (socketId === this.socketId && !this.closed)
        this.lost("无法建立主机实时连接，请检查网络或重新登录。");
      throw new Error("无法建立主机实时连接，请检查网络或重新登录。");
    }
  }

  private async send(frame: JsonMap): Promise<void> {
    this.current();
    await this.transport.sendSocket({
      id: this.socketId,
      data: JSON.stringify(frame),
    });
    this.current();
  }

  private handleSocket(event: DshSocketEvent) {
    if (this.closed || event.id !== this.socketId) return;
    if (activeAccountId() !== this.owner) {
      void this.close();
      return;
    }
    if (event.type === "closed" || event.type === "error") {
      this.lost("连接已中断，正在重新连接…");
      return;
    }
    if (event.type !== "message" || typeof event.data !== "string") return;
    try {
      const frame = asMap(JSON.parse(event.data));
      if (frame.type === "item" && frame.streamId === this.eventsStreamId)
        this.hostEvent(asMap(frame.value));
      else if (frame.type === "item" && frame.streamId === this.followStreamId)
        this.followFrame(asMap(frame.value));
      else if (
        (frame.type === "error" || frame.type === "end") &&
        frame.streamId === this.eventsStreamId
      )
        this.lost("主机事件流已关闭，正在重新连接…");
      else if (
        (frame.type === "error" || frame.type === "end") &&
        frame.streamId === this.followStreamId
      ) {
        if (this.session) this.session.synced = false;
        this.error = "会话实时同步已结束，请重新打开会话。";
        this.publish();
      }
    } catch {
      this.lost("主机实时数据格式无效，正在重新同步…");
    }
  }

  private hostEvent(value: JsonMap) {
    if (value.type === "ready") {
      if (this.clientId || !text(value.clientId))
        throw new Error("invalid ready");
      clearTimeout(this.readyTimer);
      this.clientId = text(value.clientId);
      this.generation++;
      this.attempt = 0;
      this.connection = "connected";
      this.error = "";
      this.readyResolve?.();
      this.readyResolve = this.readyReject = undefined;
      if (this.session)
        void this.openFollow().catch(() =>
          this.lost("会话同步失败，正在重新连接…"),
        );
    } else if (!this.clientId) throw new Error("event before ready");
    else if (value.type === "cancel") this.pending.delete(text(value.eventId));
    else if (value.type === "waterfall") {
      const eventId = text(value.eventId),
        request = asMap(value.request);
      if (!eventId) throw new Error("missing event id");
      if (
        !["approval/request", "user-questions/request"].includes(
          text(value.event),
        )
      ) {
        void this.rpc("$events/result", {
          clientId: this.clientId,
          eventId,
          outcome: { kind: "next" },
        }).catch(() => undefined);
        return;
      }
      const display = asMap(request.displayReason);
      this.pending.set(eventId, {
        eventId,
        sessionId: text(value.agentId),
        generation: this.generation,
        kind: value.event === "approval/request" ? "approval" : "question",
        toolName: text(request.toolName),
        callId: text(request.callId) || text(asMap(request.wait).callId),
        reason:
          text(display["zh-CN"]) ||
          text(display.zh) ||
          text(display.en) ||
          text(request.reason),
        timed: asMap(request.wait).timed === true,
        questions: array(request.questions).map((raw) => {
          const question = asMap(raw);
          return {
            id: text(question.id),
            question: text(question.question),
            detail: text(question.detail),
            multiSelect: question.multiSelect === true,
            options: array(question.options).map((option) => ({
              label: text(asMap(option).label),
              description: text(asMap(option).description),
            })),
          };
        }),
      });
    } else if (value.type === "emit") {
      const args = array(value.args);
      if (value.event === "api-session/status" && typeof args[0] === "string")
        this.running.set(args[0], args[1] === true);
      if (
        value.event === "api-session/status" &&
        args[0] === this.session?.sessionId &&
        this.session
      )
        this.session.running = args[1] === true;
      if (
        value.event === "api-session/error" &&
        args[0] === this.session?.sessionId
      )
        this.error = "主机报告执行失败，请查看会话记录或在电脑上检查引擎。";
    }
    this.publish();
  }

  private lost(message: string) {
    if (this.closed || this.connection === "unauthorized") return;
    clearTimeout(this.readyTimer);
    this.readyReject?.(new Error(message));
    this.readyResolve = this.readyReject = undefined;
    this.clientId = "";
    this.pending.clear();
    const socketId = this.socketId;
    this.socketId = "";
    this.eventsStreamId = "";
    this.followVersion++;
    if (socketId)
      void this.transport.closeSocket({ id: socketId }).catch(() => undefined);
    this.followStreamId = "";
    if (this.session) this.session.synced = false;
    this.connection = "reconnecting";
    this.error = message;
    this.publish();
    if (!this.timer)
      this.timer = setTimeout(
        () => {
          this.timer = undefined;
          void this.connect().catch(() => undefined);
        },
        Math.min(10_000, 500 * 2 ** Math.min(this.attempt++, 5)),
      );
  }

  async listSessions(): Promise<DshSessionSummary[]> {
    const value = asMap(await this.rpc("session/list", { _request: {} }));
    const items = array(value.items)
      .map(asMap)
      .filter((item) => item.origin !== "subagent")
      .map((item) => ({
        sessionId: text(item.sessionId),
        title: text(asMap(asMap(item.projections).values).title) || "新会话",
        cwd: text(item.cwd),
        running: item.running === true,
        updatedAt: typeof item.updatedAt === "number" ? item.updatedAt : 0,
      }))
      .filter((item) => item.sessionId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    for (const item of items) this.running.set(item.sessionId, item.running);
    return items;
  }

  async createSession(cwd?: string): Promise<string> {
    const value = asMap(
      await this.rpc("session/create", {
        request: cwd?.trim() ? { cwd: cwd.trim() } : {},
      }),
    );
    if (!text(value.sessionId)) throw new Error("主机未返回会话编号。");
    return text(value.sessionId);
  }

  async getSession(sessionId: string): Promise<void> {
    return this.follow(sessionId);
  }

  async follow(sessionId: string): Promise<void> {
    this.current();
    if (!this.clientId) throw new Error("主机尚未连接，请稍后重试。");
    const previous = this.followStreamId;
    this.followStreamId = "";
    const version = ++this.followVersion;
    if (previous) await this.send({ type: "cancel", streamId: previous });
    if (version !== this.followVersion) return;
    this.session = {
      sessionId,
      title: "会话",
      events: [],
      cursor: -1,
      hasMore: false,
      synced: false,
      running: false,
      draft: "",
      reasoning: "",
      requests: [],
    };
    this.publish();
    await this.openFollow();
  }

  private async openFollow(): Promise<void> {
    if (!this.session || !this.clientId) return;
    this.followVersion++;
    this.blocks.clear();
    this.streamAttempt = "";
    this.streamRevision = -1;
    this.endedCommitSeq = undefined;
    this.followStreamId = crypto.randomUUID();
    await this.send({
      type: "open",
      streamId: this.followStreamId,
      endpoint: "session/follow",
      payload: {
        args: {
          request: {
            address: { kind: "session", sessionId: this.session.sessionId },
            assistantStream: true,
            maxMessages: 500,
            turnWindow: { minMessages: 50, minTurns: 2 },
          },
        },
      },
    });
  }

  private followFrame(value: JsonMap) {
    if (!this.session) return;
    if (value.type === "snapshot") {
      const events = array(value.records).map((record) =>
        logEvent(asMap(record).event),
      );
      const cursor = value.cursor;
      if (!Number.isSafeInteger(cursor)) throw new Error("invalid cursor");
      // Snapshot is the new authoritative baseline; no stale approval is inferred from history.
      this.session.events = events.sort((a, b) => a.seq - b.seq);
      this.session.cursor = cursor as number;
      this.session.hasMore = value.hasMore === true;
      this.session.title =
        text(asMap(asMap(value.projections).values).title) || "新会话";
      this.session.synced = true;
      const lastTurnEvent = [...events]
        .reverse()
        .find((event) => ["turn/start", "turn/end"].includes(event.type));
      this.session.running =
        asMap(value.assistantStream).activeAttempt != null ||
        (this.running.get(this.session.sessionId) ??
          lastTurnEvent?.type === "turn/start");
      const stream = asMap(value.assistantStream),
        active = asMap(stream.activeAttempt);
      this.streamRevision =
        typeof stream.revision === "number" ? stream.revision : -1;
      this.streamAttempt = text(active.attemptId);
      this.blocks.clear();
      for (const item of array(active.stream)) {
        const record = asMap(item);
        if (record.type === "chunk") this.applyChunk(asMap(record.chunk));
        else if (
          record.type === "text-chunks" ||
          record.type === "reasoning-chunks"
        )
          for (const member of array(record.texts))
            this.applyChunk({
              type:
                record.type === "text-chunks"
                  ? "text-delta"
                  : "reasoning-delta",
              index: record.index,
              text: member,
            });
      }
      this.refreshDraft();
      this.error = "";
    } else if (!this.session.synced) throw new Error("follow missing snapshot");
    else if (value.type === "event") {
      const event = logEvent(value.event);
      if (event.seq <= this.session.cursor) return;
      if (event.seq !== this.session.cursor + 1)
        throw new Error("sequence gap");
      this.session.events.push(event);
      this.session.cursor = event.seq;
      if (event.type === "session/title")
        this.session.title = text(event.data.title) || this.session.title;
      if (event.type === "turn/start" || event.type === "turn/end") {
        this.session.running = event.type === "turn/start";
        this.running.set(this.session.sessionId, this.session.running);
      }
      if (
        this.endedCommitSeq !== undefined &&
        event.seq >= this.endedCommitSeq
      ) {
        this.blocks.clear();
        this.refreshDraft();
        this.endedCommitSeq = undefined;
      }
    } else if (value.type === "assistant-stream") {
      const frame = asMap(value.frame);
      if (
        typeof frame.revision !== "number" ||
        frame.revision !== this.streamRevision + 1
      )
        throw new Error("assistant revision gap");
      this.streamRevision = frame.revision;
      if (frame.type === "start") {
        this.streamAttempt = text(frame.attemptId);
        this.blocks.clear();
        this.session.running = true;
      } else if (text(frame.attemptId) !== this.streamAttempt)
        throw new Error("assistant attempt mismatch");
      if (frame.type === "chunk") this.applyChunk(asMap(frame.chunk));
      if (frame.type === "end") {
        const outcome = asMap(frame.outcome);
        if (
          outcome.kind === "committed" &&
          typeof outcome.seq === "number" &&
          outcome.seq > this.session.cursor
        )
          this.endedCommitSeq = outcome.seq;
        else this.blocks.clear();
      }
      this.refreshDraft();
    }
    this.publish();
  }

  private applyChunk(chunk: JsonMap) {
    const index = typeof chunk.index === "number" ? chunk.index : 0;
    const previous = this.blocks.get(index) ?? { type: "text", text: "" };
    if (chunk.type === "block-start")
      this.blocks.set(index, { type: text(chunk.blockType), text: "" });
    if (chunk.type === "text-delta" || chunk.type === "reasoning-delta")
      this.blocks.set(index, {
        type: chunk.type === "text-delta" ? "text" : "reasoning",
        text: previous.text + text(chunk.text),
      });
    if (chunk.type === "block-end") {
      const block = asMap(chunk.block);
      this.blocks.set(index, {
        type: text(block.type),
        text: text(block.text),
      });
    }
  }

  private refreshDraft() {
    if (!this.session) return;
    const blocks = [...this.blocks.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, value]) => value);
    this.session.draft = blocks
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("");
    this.session.reasoning = blocks
      .filter((block) => block.type === "reasoning")
      .map((block) => block.text)
      .join("");
  }

  async history(): Promise<void> {
    this.current();
    const session = this.session;
    if (!session?.synced || !session.hasMore || !session.events.length) return;
    const version = this.followVersion;
    const result = asMap(
      await this.rpc("session/page", {
        request: {
          address: { kind: "session", sessionId: session.sessionId },
          throughSeq: session.cursor,
          beforeSeq: session.events[0]!.seq,
          maxMessages: 100,
          turnWindow: { minMessages: 50, minTurns: 2 },
        },
      }),
    );
    if (
      version !== this.followVersion ||
      this.session !== session ||
      !session.synced
    )
      return;
    const known = new Map(session.events.map((event) => [event.seq, event]));
    for (const row of array(result.records)) {
      const event = logEvent(asMap(row).event);
      known.set(event.seq, event);
    }
    session.events = [...known.values()].sort((a, b) => a.seq - b.seq);
    session.hasMore = result.hasMore === true;
    this.publish();
  }

  async prompt(
    sessionId: string,
    message: string,
    requestId: string = crypto.randomUUID(),
  ): Promise<string> {
    if (!message.trim()) throw new Error("请输入消息。");
    if (
      this.connection !== "connected" ||
      !this.session?.synced ||
      this.session.sessionId !== sessionId
    )
      throw new Error("会话尚未完成实时同步，请稍后重试。");
    await this.rpc("session/prompt", {
      request: {
        requestId,
        sessionId,
        mode: "queue",
        content: [{ type: "text", text: message }],
        clientTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
    return requestId;
  }

  async stop(sessionId: string): Promise<void> {
    await this.rpc("session/cancel", { request: { sessionId } });
  }

  async answer(eventId: string, outcome: JsonMap): Promise<void> {
    this.current();
    const pending = this.pending.get(eventId);
    if (
      !this.clientId ||
      !this.session?.synced ||
      !pending ||
      pending.generation !== this.generation ||
      pending.sessionId !== this.session.sessionId
    )
      throw new Error("这项请求已失效，请等待主机重新同步。");
    const generation = this.generation;
    await this.rpc("$events/result", {
      clientId: this.clientId,
      eventId,
      outcome,
    });
    if (generation === this.generation && this.pending.get(eventId) === pending)
      this.pending.delete(eventId);
    this.publish();
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.connection = "closed";
    this.pending.clear();
    this.clientId = "";
    clearTimeout(this.timer);
    clearTimeout(this.readyTimer);
    this.readyReject?.(new Error("连接已结束。"));
    this.readyResolve = this.readyReject = undefined;
    const socketId = this.socketId;
    this.socketId = "";
    await Promise.allSettled([
      this.listener?.remove(),
      socketId ? this.transport.closeSocket({ id: socketId }) : undefined,
    ]);
    this.listener = undefined;
    this.session = undefined;
  }
}
