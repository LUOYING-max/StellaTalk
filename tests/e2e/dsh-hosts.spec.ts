import { mkdir } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { mockWorkspaceAccount } from "./workspace-account";
import { scannerFixture } from "../fixtures/qr-scanner";

interface NativeFixture {
  calls: {
    method: string;
    path: string;
    cookie?: string;
    args?: Record<string, unknown>;
  }[];
  frames: Record<string, unknown>[];
  closed: string[];
  finishPrompt(): void;
  requestApproval(id: string): void;
  requestQuestion(id: string): void;
  cancelApproval(id: string): void;
  approveDevice(): void;
  holdGatewayStatus(): void;
  releaseGatewayStatus(): void;
  injectPresentationMessages(phase: "snapshot" | "live"): {
    hiddenMarkers: string[];
    userText: string;
    assistantText: string;
  };
}
declare global {
  interface Window {
    __dshFixture: NativeFixture;
    __dshQrCamera: { requests: number; stream?: MediaStream };
    __dshHeldOperation: {
      entered: boolean;
      finished: boolean;
      release(): void;
    };
  }
}

/** Only replaces the native I/O boundary. The app's actual host store, crypto, RPC and mux run. */
async function installNativeFixture(page: Page) {
  await page.addInitScript(() => {
    type MapValue = Record<string, unknown>;
    type Event = {
      id: string;
      type: "open" | "message" | "closed" | "error";
      data?: string;
    };
    type State = {
      id: string;
      title: string;
      cwd: string;
      records: MapValue[];
      running: boolean;
      revision: number;
    };
    let cookie = "dsh-auth-e2e=v1.synthetic-native-session";
    let deviceId = "",
      gatewayApproved = false,
      holdGatewayStatus = false;
    let releaseGatewayStatus: (() => void) | undefined;
    const callbacks = new Set<(event: Event) => void>();
    const sessions = new Map<string, State>();
    let socketId = "",
      eventsId = "",
      followId = "",
      selectedId = "",
      clientNumber = 0;
    let promptNumber = 0,
      createdNumber = 0;
    let activePrompt:
      { session: State; attemptId: string; content: string } | undefined;
    const existing: State = {
      id: "existing-session",
      title: "整理周末的出行计划",
      cwd: "C:\\Users\\Stella\\Documents",
      records: [],
      running: false,
      revision: 0,
    };
    sessions.set(existing.id, existing);
    const append = (
      session: State,
      type: string,
      data: MapValue,
      live = true,
    ) => {
      const event = {
        seq: session.records.length,
        time: Date.now(),
        type,
        data,
      };
      session.records.push({ event });
      if (live && selectedId === session.id && followId)
        item({ type: "event", event }, followId);
      return event;
    };
    const message = (role: string, content: string, extra: MapValue = {}) => ({
      id: `${role}-${Date.now()}-${Math.random()}`,
      role,
      content: [{ type: "text", text: content }],
      source: { kind: role === "user" ? "user" : "model" },
      ...extra,
    });
    function item(value: MapValue, streamId = eventsId) {
      if (!socketId || !streamId) return;
      for (const callback of callbacks)
        callback({
          id: socketId,
          type: "message",
          data: JSON.stringify({ type: "item", streamId, value }),
        });
    }
    const status = (session: State, running: boolean) => {
      session.running = running;
      item({
        type: "emit",
        event: "api-session/status",
        args: [session.id, running],
      });
    };
    append(
      existing,
      "user/message",
      message("user", "想找个安静的地方过周末，帮我整理一下思路吧。"),
      false,
    );
    append(
      existing,
      "tool/call",
      {
        callId: "existing-tool",
        name: "read_file",
        arguments: '{"path":"旅行备忘.md"}',
      },
      false,
    );
    append(
      existing,
      "tool/result",
      {
        message: message("tool", "偏好安静的海边、轻松的步道与沿途的小店。", {
          toolCallId: "existing-tool",
        }),
      },
      false,
    );
    append(
      existing,
      "assistant/message",
      {
        message: message(
          "assistant",
          "已经看过你的旅行备忘。可以选一段轻松的海边步道，带一点喜欢的零食，留一下午给偶然遇见的风景。\n\n如果愿意，我们接下来一起整理路线和行李清单。",
        ),
      },
      false,
    );
    const fixture: NativeFixture = {
      calls: [],
      frames: [],
      closed: [],
      approveDevice() {
        gatewayApproved = true;
      },
      holdGatewayStatus() {
        holdGatewayStatus = true;
      },
      releaseGatewayStatus() {
        if (!releaseGatewayStatus)
          throw new Error("No gateway status request waiting");
        const release = releaseGatewayStatus;
        releaseGatewayStatus = undefined;
        holdGatewayStatus = false;
        release();
      },
      injectPresentationMessages(phase) {
        const session = sessions.get(selectedId) ?? existing;
        const hiddenMarkers = [
          `隐藏运行上下文_${phase}`,
          `隐藏技能目录_${phase}`,
          `隐藏时间上下文_${phase}`,
        ];
        append(
          session,
          "user/message",
          message("user", hiddenMarkers[0]!, {
            source: {
              kind: "runtime-context",
              form: "snapshot",
              sections: [{ name: "sandbox:policy", text: hiddenMarkers[0] }],
            },
          }),
        );
        append(
          session,
          "user/message",
          message("user", hiddenMarkers[1]!, {
            source: {
              kind: "skill-catalog",
              form: "catalog",
              entries: [
                { name: "example-skill", description: hiddenMarkers[1] },
              ],
            },
          }),
        );
        append(
          session,
          "user/message",
          message("user", hiddenMarkers[2]!, {
            source: {
              kind: "time-context",
              form: "snapshot",
              sections: [{ name: "time-context", text: hiddenMarkers[2] }],
            },
          }),
        );
        const userText = [
          `真实用户输入_${phase}：请解释 runtime context、time sampling 和 skill catalog。`,
          "<system-reminder>技能列表</system-reminder>",
          "```ts",
          'const source = { kind: "runtime-context" };',
          `const diagnostic = "${"runtime-context/skill-catalog/time-sampling/".repeat(9)}";`,
          'console.log("这是用户亲自输入的代码，应当保留");',
          "```",
        ].join("\n");
        const assistantText = `正常助手回答_${phase}：runtime context、技能列表和 time sampling 是你询问的术语。<system-reminder>这里是回答引用的代码文本</system-reminder>`;
        append(session, "user/message", message("user", userText));
        append(session, "assistant/message", {
          message: message("assistant", assistantText),
        });
        return { hiddenMarkers, userText, assistantText };
      },
      finishPrompt() {
        if (!activePrompt) throw new Error("No prompt awaiting commit");
        const { session, attemptId, content } = activePrompt;
        const commitSeq = session.records.length;
        item(
          {
            type: "assistant-stream",
            frame: {
              type: "end",
              attemptId,
              revision: ++session.revision,
              outcome: {
                kind: "committed",
                eventType: "assistant/message",
                seq: commitSeq,
              },
            },
          },
          followId,
        );
        append(session, "assistant/message", {
          turn: promptNumber,
          step: 0,
          message: message("assistant", content),
        });
        append(session, "turn/end", {
          turn: promptNumber,
          reason: { kind: "completed" },
        });
        status(session, false);
        activePrompt = undefined;
      },
      requestApproval(id) {
        const session = sessions.get(selectedId);
        if (!session) throw new Error("No followed session");
        status(session, true);
        append(session, "turn/start", { turn: promptNumber + 1 });
        append(session, "tool/call", {
          callId: `call-${id}`,
          name: "Pwsh",
          arguments: '{"command":"Get-ChildItem -Name"}',
        });
        item({
          type: "waterfall",
          event: "approval/request",
          eventId: id,
          agentId: session.id,
          request: {
            toolName: "Pwsh",
            callId: `call-${id}`,
            reason: "List working directory",
            displayReason: {
              "zh-CN": "读取当前工作目录的文件列表，以便整理你的出行资料。",
            },
          },
        });
      },
      requestQuestion(id) {
        const session = sessions.get(selectedId);
        if (!session) throw new Error("No followed session");
        item({
          type: "waterfall",
          event: "user-questions/request",
          eventId: id,
          agentId: session.id,
          request: {
            questions: [
              {
                id: "next-step",
                question: "接下来如何处理？",
                options: [],
              },
            ],
          },
        });
      },
      cancelApproval(id) {
        item({ type: "cancel", eventId: id });
        const session = sessions.get(selectedId)!;
        append(session, "turn/end", {
          turn: promptNumber + 1,
          reason: { kind: "aborted", source: "user" },
        });
        status(session, false);
      },
    };
    window.__dshFixture = fixture;
    const gatewayReply = () => {
      if (!gatewayApproved)
        return {
          status: 202,
          body: JSON.stringify({
            ok: false,
            code: "pending",
            pending: true,
            requestId: "fixture-device-request",
            pairCode: "246810",
            expiresAt: Date.now() + 300000,
          }),
          setCookies: [],
        };
      cookie = `dsh-gw=synthetic-gateway-session; dsh-device=${deviceId}`;
      return {
        status: 200,
        body: JSON.stringify({ ok: true, deviceId }),
        setCookies: [
          "dsh-gw=synthetic-gateway-session; Path=/; HttpOnly; SameSite=Strict",
          `dsh-device=${deviceId}; Path=/; HttpOnly; SameSite=Strict`,
        ],
      };
    };
    window.stellaDshHost = {
      async request(options) {
        if (
          options.path === "/__verify" ||
          options.path === "/__verify/status"
        ) {
          if (options.method !== "POST")
            throw new Error("Gateway verification must use POST");
          const args = JSON.parse(options.body!);
          fixture.calls.push({
            method: options.method,
            path: options.path,
            cookie: options.cookie,
            args,
          });
          const currentDevice = /^dsh-device=([A-Za-z0-9_-]+)$/u.exec(
            options.cookie ?? "",
          )?.[1];
          if (!currentDevice || (deviceId && currentDevice !== deviceId))
            throw new Error("Gateway device cookie mismatch");
          deviceId = currentDevice;
          if (options.path === "/__verify/status" && holdGatewayStatus)
            return await new Promise<{
              status: number;
              body: string;
              setCookies: string[];
            }>((resolve) => {
              releaseGatewayStatus = () => resolve(gatewayReply());
            });
          return gatewayReply();
        }
        if (options.method === "GET") {
          fixture.calls.push({ method: options.method, path: options.path });
          if (options.path !== "/?token=synthetic-launch-token")
            throw new Error("Unexpected login route");
          return {
            status: 303,
            body: "",
            setCookies: [
              `${cookie}; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict`,
            ],
          };
        }
        if (options.cookie !== cookie)
          throw new Error("Authenticated cookie missing");
        const envelope = JSON.parse(options.body!);
        const args = envelope.payload.args;
        fixture.calls.push({
          method: envelope.method,
          path: options.path,
          cookie: options.cookie,
          args,
        });
        if (
          envelope.type !== "client-request" ||
          options.path !== `/api/${envelope.method}`
        )
          throw new Error("Invalid RPC envelope");
        let value: unknown = { accepted: true };
        if (envelope.method === "session/list")
          value = {
            items: [...sessions.values()].map((session) => ({
              sessionId: session.id,
              cwd: session.cwd,
              running: session.running,
              updatedAt: 100,
              projections: {
                asOfSeq: session.records.length - 1,
                values: { title: session.title },
              },
            })),
          };
        else if (envelope.method === "session/create") {
          const id = `created-session-${++createdNumber}`;
          sessions.set(id, {
            id,
            title: "我的出行工作空间",
            cwd: args.request.cwd || "C:\\Users\\Stella\\Documents",
            records: [],
            running: false,
            revision: 0,
          });
          value = { sessionId: id };
        } else if (envelope.method === "session/prompt") {
          const request = args.request;
          const session = sessions.get(request.sessionId)!;
          append(session, "user/message", {
            ...message("user", request.content[0].text),
            source: { kind: "user", rpcId: request.requestId },
          });
          append(session, "turn/start", { turn: ++promptNumber });
          status(session, true);
          const attemptId = `attempt-${promptNumber}`;
          const content =
            "可以先整理一份轻松的海边行程：上午沿海散步，下午找一家安静的小店。路线和行李清单，我会一起放进你的出行资料里。";
          activePrompt = { session, attemptId, content };
          item(
            {
              type: "assistant-stream",
              frame: {
                type: "start",
                attemptId,
                revision: ++session.revision,
                startedAfterSeq: session.records.length - 1,
                turn: promptNumber,
                step: 0,
              },
            },
            followId,
          );
          item(
            {
              type: "assistant-stream",
              frame: {
                type: "chunk",
                attemptId,
                revision: ++session.revision,
                index: 0,
                time: Date.now(),
                chunk: { type: "text-delta", index: 0, text: content },
              },
            },
            followId,
          );
        } else if (envelope.method === "$events/result") {
          if (args.clientId !== `native-client-${clientNumber}`)
            throw new Error("Approval did not use the current ready clientId");
          item({ type: "cancel", eventId: args.eventId });
          const session = sessions.get(selectedId)!;
          append(session, "tool/result", {
            message: message("tool", "旅行备忘.md\n行李清单.md", {
              toolCallId: `call-${args.eventId}`,
            }),
          });
          append(session, "assistant/message", {
            message: message(
              "assistant",
              "已读取目录，找到了旅行备忘和行李清单。接下来可以继续整理路线。",
            ),
          });
          append(session, "turn/end", { reason: { kind: "completed" } });
          status(session, false);
        } else if (envelope.method === "session/cancel") {
          const session = sessions.get(args.request.sessionId)!;
          append(session, "turn/end", {
            reason: { kind: "aborted", source: "user" },
          });
          status(session, false);
        } else throw new Error(`Unexpected RPC ${envelope.method}`);
        return {
          status: 200,
          body: JSON.stringify({
            type: "server-response",
            rpcId: envelope.rpcId,
            result: { ok: true, value },
          }),
          setCookies: [],
        };
      },
      async openSocket(options) {
        if (options.cookie !== cookie) throw new Error("Socket cookie missing");
        socketId = options.id;
      },
      async sendSocket(options) {
        if (options.id !== socketId) throw new Error("Send on retired socket");
        const frame = JSON.parse(options.data);
        fixture.frames.push(frame);
        if (frame.type === "open" && frame.endpoint === "$events") {
          eventsId = frame.streamId;
          item({
            type: "ready",
            clientId: `native-client-${++clientNumber}`,
            host: { home: "C:\\Users\\Stella" },
          });
        } else if (
          frame.type === "open" &&
          frame.endpoint === "session/follow"
        ) {
          followId = frame.streamId;
          const address = frame.payload.args.request.address;
          if (address.kind !== "session")
            throw new Error("Missing SessionV3 address");
          selectedId = address.sessionId;
          const session = sessions.get(selectedId)!;
          item(
            {
              type: "snapshot",
              header: { id: session.id, version: 4, cwd: session.cwd },
              cursor: session.records.length - 1,
              records: session.records,
              hasMore: false,
              projections: {
                asOfSeq: session.records.length - 1,
                values: { title: session.title },
              },
              assistantStream: {
                revision: session.revision,
                activeAttempt: null,
              },
            },
            followId,
          );
        } else if (frame.type === "cancel" && frame.streamId === followId)
          followId = "";
      },
      async closeSocket(options) {
        fixture.closed.push(options.id);
        if (socketId === options.id) {
          socketId = "";
          eventsId = "";
          followId = "";
        }
      },
      async addListener(_event, callback) {
        callbacks.add(callback);
        return {
          async remove() {
            callbacks.delete(callback);
          },
        };
      },
    };
  });
}

async function setTheme(page: Page, theme: "light" | "dark") {
  await page.evaluate((value) => {
    document.documentElement.dataset.theme = value;
  }, theme);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

async function expectRoundedHostInput(input: Locator) {
  await input.evaluate((element) => (element as HTMLInputElement).blur());
  const normalColor = await input.evaluate(
    (element) => getComputedStyle(element).borderColor,
  );
  for (const focused of [false, true]) {
    if (focused) await input.focus();
    const style = await input.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        borderWidth: style.borderWidth,
        borderStyle: style.borderStyle,
        borderRadius: parseFloat(style.borderRadius),
        borderColor: style.borderColor,
        outlineStyle: style.outlineStyle,
        fontSize: parseFloat(style.fontSize),
        width: element.getBoundingClientRect().width,
        parentWidth: element.parentElement!.getBoundingClientRect().width,
      };
    });
    expect(style.borderWidth).toBe("1px");
    expect(style.borderStyle).toBe("solid");
    expect(style.borderRadius).toBeGreaterThan(0);
    expect(style.outlineStyle).toBe("none");
    expect(style.fontSize).toBeGreaterThanOrEqual(16);
    expect(style.width).toBeLessThanOrEqual(style.parentWidth);
    if (focused) expect(style.borderColor).not.toBe(normalColor);
  }
  await expect(input.locator("..")).toHaveCSS("border-width", "0px");
}

async function openManualHostForm(page: Page) {
  await page.getByRole("button", { name: "扫一扫", exact: true }).click();
  const scanner = page.getByRole("dialog");
  await expect(
    scanner.getByRole("heading", { name: "扫描主机二维码", exact: true }),
  ).toBeVisible();
  await scanner.getByRole("button", { name: "手动输入", exact: true }).click();
  await expect(
    page.getByRole("dialog").getByLabel("DSH 启动地址", { exact: true }),
  ).toBeVisible();
}

async function hostRecords(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("stellatalk-account-workspace-ui-test");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(
        ["settings", "credentials"],
        "readonly",
      );
      const read = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const [metadata, credentials] = await Promise.all([
        read(transaction.objectStore("settings").get("dsh:hosts:v1")),
        read(transaction.objectStore("credentials").getAll()),
      ]);
      return {
        hosts: (metadata?.value ?? []) as Record<string, unknown>[],
        credentials,
      };
    } finally {
      database.close();
    }
  });
}

async function invalidQrCamera(page: Page) {
  const fixture = scannerFixture();
  await page.addInitScript(
    ({ data, width, height }) => {
      window.__dshQrCamera = { requests: 0 };
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        configurable: true,
        value: async () => {
          window.__dshQrCamera.requests++;
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext("2d")!;
          const image = new ImageData(
            new Uint8ClampedArray(data),
            width,
            height,
          );
          const stream = canvas.captureStream(0);
          window.__dshQrCamera.stream = stream;
          function paint() {
            const track =
              stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
            if (track.readyState === "ended") return;
            context.putImageData(image, 0, 0);
            track.requestFrame();
            requestAnimationFrame(paint);
          }
          paint();
          return stream;
        },
      });
    },
    {
      data: Array.from(fixture.data),
      width: fixture.width,
      height: fixture.height,
    },
  );
}

async function expectUsableWidth(page: Page) {
  const widths = await page.evaluate(() => ({
    viewport: innerWidth,
    document: document.documentElement.scrollWidth,
    body: document.body.scrollWidth,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  expect(widths.body).toBeLessThanOrEqual(widths.viewport + 1);
  const input = page.getByRole("textbox", {
    name: "发送给主机的消息",
    exact: true,
  });
  await expect(input).toBeVisible();
  const inputBox = await input.boundingBox();
  expect(inputBox).not.toBeNull();
  expect(inputBox!.width).toBeGreaterThan(120);
  expect(inputBox!.x).toBeGreaterThanOrEqual(0);
  expect(inputBox!.x + inputBox!.width).toBeLessThanOrEqual(widths.viewport);
  expect(
    await input.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return hit !== null && element.contains(hit);
    }),
  ).toBe(true);
  await input.click();
  await expect(input).toBeFocused();
  const history = await page
    .locator(".remote-messages")
    .evaluate((element) => ({
      height: element.clientHeight,
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
      overflowY: getComputedStyle(element).overflowY,
    }));
  expect(history.height).toBeGreaterThan(
    page.viewportSize()!.height <= 560 ? 20 : 80,
  );
  expect(history.scrollWidth).toBeLessThanOrEqual(history.width + 1);
  expect(["auto", "scroll"]).toContain(history.overflowY);
  const send = page.getByRole("button", { name: "发送消息", exact: true });
  const box = await send.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height - 8);
  const outer = await page.locator("#main-content").evaluate((element) => ({
    scrollTop: element.scrollTop,
    overflow: element.scrollHeight - element.clientHeight,
    bottom: element.getBoundingClientRect().bottom,
    composerBottom: document
      .querySelector(".remote-composer")!
      .getBoundingClientRect().bottom,
    viewport: { width: innerWidth, height: innerHeight },
    keyboard: document.documentElement.dataset.keyboard,
    hiddenLabels: Array.from(
      document.querySelectorAll<HTMLElement>(".sr-only"),
    ).map((node) => ({
      text: node.textContent,
      y: node.getBoundingClientRect().y,
      height: node.getBoundingClientRect().height,
      offsetParent: (node.offsetParent as HTMLElement | null)?.className,
    })),
    nodes: [
      "#main-content",
      ".dsh-page",
      ".remote-workspace",
      ".workspace-body",
      ".remote-conversation",
      ".remote-messages",
    ].map((selector) => {
      const node = document.querySelector<HTMLElement>(selector)!;
      const style = getComputedStyle(node);
      return {
        selector,
        classes: node.className,
        clientHeight: node.clientHeight,
        scrollHeight: node.scrollHeight,
        rect: {
          y: node.getBoundingClientRect().y,
          height: node.getBoundingClientRect().height,
        },
        height: style.height,
        minHeight: style.minHeight,
        flex: style.flex,
        overflow: style.overflow,
      };
    }),
  }));
  if (outer.overflow > 1) {
    console.log("DSH_LAYOUT_OVERFLOW", JSON.stringify(outer));
    await page.screenshot({
      path: `.cache/dsh-layout-overflow-${viewport.width}.png`,
    });
  }
  expect(outer.scrollTop).toBeLessThanOrEqual(1);
  expect(outer.overflow).toBeLessThanOrEqual(1);
  expect(outer.composerBottom).toBeLessThanOrEqual(outer.bottom - 4);
  await expect(send).toBeVisible();
  expect(
    await send.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return hit !== null && element.contains(hit);
    }),
  ).toBe(true);
  expect(
    await send.evaluate((element) => getComputedStyle(element).backgroundColor),
  ).not.toBe("rgba(0, 0, 0, 0)");
}

test("真实 DSH 客户端贯通原生登录、会话、流式输出、实时审批和断开", async ({
  page,
}) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(15_000);
  page.setDefaultNavigationTimeout(60_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await mkdir("artifacts/dsh-ui", { recursive: true });
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/computer", { waitUntil: "commit" });
  await expect(
    page.getByRole("heading", { name: "远程主机", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("连接你的第一台主机", { exact: true }),
  ).toBeVisible();
  await page.screenshot({
    path: "artifacts/dsh-ui/hosts-empty-light-390.png",
    fullPage: true,
  });
  await openManualHostForm(page);
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("主机名称", { exact: true }).fill("家里的工作电脑");
  await dialog
    .getByLabel("DSH 启动地址", { exact: true })
    .fill("http://192.168.1.10:3080/?token=synthetic-launch-token");
  await expect(
    dialog.getByLabel("DSH 启动地址", { exact: true }),
  ).toHaveAttribute("type", "password");
  await dialog.getByRole("button", { name: "登录并连接", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".connection-status")).toHaveText("已连接");
  await expect(
    page.getByRole("button", { name: /整理周末的出行计划/ }),
  ).toBeVisible();
  const stored = await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("stellatalk-account-workspace-ui-test");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const transaction = database.transaction(
        ["settings", "credentials"],
        "readonly",
      );
      const read = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const [metadata, credentials] = await Promise.all([
        read(transaction.objectStore("settings").get("dsh:hosts:v1")),
        read(transaction.objectStore("credentials").getAll()),
      ]);
      return { hosts: metadata?.value, credentials };
    } finally {
      database.close();
    }
  });
  expect(JSON.stringify(stored.hosts)).not.toContain("synthetic-launch-token");
  expect(JSON.stringify(stored)).not.toContain("v1.synthetic-native-session");
  expect(stored.credentials).toHaveLength(1);
  expect(stored.credentials[0]).toMatchObject({ algorithmVersion: 2 });

  await page.getByRole("button", { name: /整理周末的出行计划/ }).click();
  await expect(page.locator(".conversation-header h3")).toHaveText(
    "整理周末的出行计划",
  );
  await expect(page.locator(".remote-message")).toHaveCount(2);
  await expect(page.locator(".remote-tool")).toHaveCount(1);
  await expect(page.locator(".remote-tool")).not.toHaveAttribute("open");
  await page.locator(".remote-tool summary").click();
  await expect(page.locator(".remote-tool")).toContainText("偏好安静的海边");
  await page.locator(".remote-tool summary").click();
  for (const width of [390, 320, 768, 1366]) {
    await page.setViewportSize({ width, height: width <= 390 ? 844 : 1000 });
    await expectUsableWidth(page);
    await page.screenshot({
      path: `artifacts/dsh-ui/hosts-conversation-light-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "返回会话列表", exact: true }).click();
  await page.getByRole("button", { name: "新建会话", exact: true }).click();
  dialog = page.getByRole("dialog");
  const directory = dialog.getByLabel("工作目录（可选）", { exact: true });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await setTheme(page, theme);
      await expectRoundedHostInput(directory);
      await page.screenshot({
        path: `artifacts/dsh-ui/hosts-directory-${theme}-${width}.png`,
      });
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await setTheme(page, "light");
  await dialog
    .getByLabel("工作目录（可选）", { exact: true })
    .fill("C:\\Users\\Stella\\Documents");
  await dialog.getByRole("button", { name: "创建会话", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".conversation-header h3")).toHaveText(
    "我的出行工作空间",
  );
  await page
    .getByRole("textbox", { name: "发送给主机的消息", exact: true })
    .fill("帮我整理一份海边出行计划");
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(page.locator(".live-text")).toContainText(
    "可以先整理一份轻松的海边行程",
  );
  await expect(page.locator(".from-user .message-text")).toHaveText(
    "帮我整理一份海边出行计划",
  );
  await expect(
    page.getByRole("textbox", { name: "发送给主机的消息", exact: true }),
  ).toHaveValue("");
  await page.evaluate(() => window.__dshFixture.finishPrompt());
  await expect(page.locator(".live-text")).toHaveCount(0);
  await expect(
    page
      .locator(".message-text")
      .filter({ hasText: "可以先整理一份轻松的海边行程" }),
  ).toHaveCount(1);

  await page.evaluate(() =>
    window.__dshFixture.requestApproval("allow-fixture"),
  );
  await expect(
    page.getByRole("button", { name: "仅允许这一次", exact: true }),
  ).toBeEnabled();
  await expect(page.locator(".remote-tool")).toContainText("等待确认");
  await page
    .getByRole("textbox", { name: "发送给主机的消息", exact: true })
    .fill("接着帮我整理一下行李清单");
  await expect(
    page.getByRole("button", { name: "发送消息", exact: true }),
  ).toBeEnabled();
  for (const scenario of [
    { width: 390, height: 844, theme: "light" as const },
    { width: 390, height: 844, theme: "dark" as const },
    { width: 390, height: 400, theme: "light" as const },
    { width: 320, height: 780, theme: "light" as const },
    { width: 320, height: 780, theme: "dark" as const },
    { width: 768, height: 1000, theme: "light" as const },
    { width: 1366, height: 1000, theme: "light" as const },
    { width: 1366, height: 1000, theme: "dark" as const },
  ]) {
    await page.setViewportSize(scenario);
    await setTheme(page, scenario.theme);
    const shortViewport = scenario.height <= 560;
    // Emulate the native keyboard's already-resized viewport and hidden nav.
    await page.evaluate(async (open) => {
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      document.documentElement.dataset.keyboard = open ? "open" : "closed";
    }, shortViewport);
    await page
      .getByRole("textbox", { name: "发送给主机的消息", exact: true })
      .fill(
        shortViewport
          ? Array.from(
              { length: 24 },
              (_, index) =>
                `第${index + 1}行：这是一段较长的待发送草稿，检查键盘打开后仍可操作。`,
            ).join("\n")
          : "接着帮我整理一下行李清单",
      );
    if (shortViewport) await expect(page.locator(".bottom-nav")).toBeHidden();
    await expectUsableWidth(page);
    const composerTop = (await page.locator(".remote-composer").boundingBox())!
      .y;
    for (const name of ["拒绝", "仅允许这一次"]) {
      const action = page.getByRole("button", { name, exact: true });
      await expect(action).toBeVisible();
      const bounds = await action.boundingBox();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(scenario.width);
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(
        scenario.height - 8,
      );
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(composerTop);
      expect(
        await action.evaluate((element) => {
          const box = element.getBoundingClientRect();
          const hit = document.elementFromPoint(
            box.x + box.width / 2,
            box.y + box.height / 2,
          );
          return hit !== null && element.contains(hit);
        }),
      ).toBe(true);
    }
    // Recheck the send button in this same scroll position after inspecting
    // approval. Neither control may rely on scrolling the outer settings page.
    await expectUsableWidth(page);
    await page.screenshot({
      path: `artifacts/dsh-ui/hosts-approval-${scenario.theme}-${scenario.width}${scenario.height < 700 ? "-short" : ""}.png`,
      fullPage: true,
    });
  }
  await page.getByRole("button", { name: "仅允许这一次", exact: true }).click();
  await expect(page.locator(".approval-card")).toHaveCount(0);
  await expect(page.locator(".remote-tool")).toContainText("已完成");
  await expect(
    page.getByText(
      "已读取目录，找到了旅行备忘和行李清单。接下来可以继续整理路线。",
      { exact: true },
    ),
  ).toBeVisible();
  let approvals = await page.evaluate(() =>
    window.__dshFixture.calls.filter(
      (call) => call.method === "$events/result",
    ),
  );
  expect(approvals).toHaveLength(1);
  expect(approvals[0]?.args).toMatchObject({
    clientId: "native-client-1",
    eventId: "allow-fixture",
    outcome: { kind: "result", value: "allowed-once" },
  });
  await page.evaluate(() =>
    window.__dshFixture.requestApproval("cancel-fixture"),
  );
  await expect(page.locator(".approval-card")).toHaveCount(1);
  await page.evaluate(() =>
    window.__dshFixture.cancelApproval("cancel-fixture"),
  );
  await expect(page.locator(".approval-card")).toHaveCount(0);
  approvals = await page.evaluate(() =>
    window.__dshFixture.calls.filter(
      (call) => call.method === "$events/result",
    ),
  );
  expect(approvals).toHaveLength(1);
  await page.evaluate(() =>
    window.__dshFixture.requestQuestion("question-input-fixture"),
  );
  const answer = page.getByRole("textbox", { name: "回答：接下来如何处理？" });
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    for (const theme of ["light", "dark"] as const) {
      await setTheme(page, theme);
      await expectRoundedHostInput(answer);
      await answer.fill("按当前方案继续");
      await page.screenshot({
        path: `artifacts/dsh-ui/hosts-question-${theme}-${width}.png`,
      });
    }
  }
  await page.evaluate(() =>
    window.__dshFixture.cancelApproval("question-input-fixture"),
  );
  await expect(page.locator(".approval-card")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "主机连接选项", exact: true }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "断开连接", exact: true })
    .click();
  await expect(page.locator(".connection-status")).toHaveText("未连接");
  await expect(
    page.getByRole("textbox", { name: "发送给主机的消息", exact: true }),
  ).toHaveCount(0);
  expect(await page.evaluate(() => window.__dshFixture.closed.length)).toBe(1);
  const calls = await page.evaluate(() => window.__dshFixture.calls);
  expect(calls.filter((call) => call.method === "GET")).toHaveLength(1);
  expect(
    calls.find((call) => call.method === "session/create")?.args,
  ).toMatchObject({ request: { cwd: "C:\\Users\\Stella\\Documents" } });
  expect(
    calls.find((call) => call.method === "session/prompt")?.args,
  ).toMatchObject({
    request: {
      sessionId: "created-session-1",
      mode: "queue",
      content: [{ type: "text", text: "帮我整理一份海边出行计划" }],
    },
  });
  expect(errors).toEqual([]);
});

test("远程运行技能时间上下文注入不显示，真实用户关键词与代码及助手工具审批仍保留", async ({
  page,
}) => {
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto("/settings/computer");
  const snapshot = await page.evaluate(() =>
    window.__dshFixture.injectPresentationMessages("snapshot"),
  );
  await openManualHostForm(page);
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("DSH 启动地址", { exact: true })
    .fill("http://192.168.1.10:3080/?token=synthetic-launch-token");
  await dialog.getByRole("button", { name: "登录并连接", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole("button", { name: /整理周末的出行计划/ }).click();
  const history = page.locator(".remote-messages");
  for (const marker of snapshot.hiddenMarkers)
    await expect(history).not.toContainText(marker);
  await expect(page.locator(".remote-message")).toHaveCount(4);
  await expect(
    page
      .locator(".from-user .message-text")
      .filter({ hasText: "真实用户输入_snapshot" }),
  ).toHaveText(snapshot.userText);
  await expect(history).toContainText(snapshot.assistantText);
  const live = await page.evaluate(() =>
    window.__dshFixture.injectPresentationMessages("live"),
  );
  for (const marker of live.hiddenMarkers)
    await expect(history).not.toContainText(marker);
  await expect(page.locator(".remote-message")).toHaveCount(6);
  await expect(
    page
      .locator(".from-user .message-text")
      .filter({ hasText: "真实用户输入_live" }),
  ).toHaveText(live.userText);
  await expect(history).toContainText(live.assistantText);
  await expect(page.locator(".remote-tool")).toHaveCount(1);
  await page.locator(".remote-tool summary").click();
  await expect(page.locator(".remote-tool")).toContainText("偏好安静的海边");
  await expectUsableWidth(page);
  const input = page.getByRole("textbox", {
    name: "发送给主机的消息",
    exact: true,
  });
  await input.fill("中文输入法组合中的草稿");
  await input.dispatchEvent("keydown", {
    key: "Enter",
    code: "Enter",
    isComposing: true,
  });
  await expect(input).toHaveValue("中文输入法组合中的草稿");
  expect(
    await page.evaluate(
      () =>
        window.__dshFixture.calls.filter(
          (call) => call.method === "session/prompt",
        ).length,
    ),
  ).toBe(0);
  await input.fill("第一行");
  await input.press("Shift+Enter");
  await expect(input).toHaveValue("第一行\n");
  const typed =
    '<system-reminder>技能列表</system-reminder> runtime context time sampling\nconst source = { kind: "runtime-context" };';
  await input.fill(typed);
  await page.getByRole("button", { name: "发送消息", exact: true }).click();
  await expect(
    page.locator(".from-user .message-text").filter({ hasText: typed }),
  ).toHaveText(typed);
  await expect(page.locator(".live-text")).toContainText("可以先整理");
  await page.evaluate(() => window.__dshFixture.finishPrompt());
  await page.evaluate(() =>
    window.__dshFixture.requestApproval("context-visible-approval"),
  );
  await expect(
    page.getByRole("button", { name: "拒绝", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "仅允许这一次", exact: true }),
  ).toBeEnabled();
  const movement = await history.evaluate((element) => {
    element.scrollTo({ top: 0, behavior: "instant" });
    const start = element.scrollTop;
    element.scrollTo({ top: element.scrollHeight, behavior: "instant" });
    return { start, end: element.scrollTop };
  });
  expect(movement.start).toBe(0);
  expect(movement.end).toBeGreaterThan(0);
  await expectUsableWidth(page);
  await page.getByRole("button", { name: "仅允许这一次", exact: true }).click();
  await expect(page.locator(".approval-card")).toHaveCount(0);
  for (const marker of [...snapshot.hiddenMarkers, ...live.hiddenMarkers])
    await expect(history).not.toContainText(marker);
});

test("网页版提供官方 DSH 网页入口，不声称原生直连成功", async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultNavigationTimeout(60_000);
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/settings/computer", { waitUntil: "commit" });
  await expect(
    page.getByRole("heading", { name: "连接你的第一台主机", exact: true }),
  ).toBeVisible();
  await openManualHostForm(page);
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("DSH 启动地址", { exact: true })
    .fill("http://192.168.1.10:3080/?token=synthetic-launch-token");
  await expect(
    dialog.getByRole("link", { name: "打开 DSH 网页", exact: true }),
  ).toHaveAttribute(
    "href",
    "http://192.168.1.10:3080/?token=synthetic-launch-token",
  );
  await expect(
    dialog.getByRole("button", { name: "登录并连接", exact: true }),
  ).toHaveCount(0);
  await expect(page.locator(".connection-status")).toHaveCount(0);
});

test("远程网关等待电脑批准后使用设备凭据连接，票据不落入主机记录", async ({
  page,
}) => {
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await page.goto("/settings/computer");
  await openManualHostForm(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("主机名称", { exact: true }).fill("批准后的电脑");
  await dialog
    .getByLabel("DSH 启动地址", { exact: true })
    .fill("http://192.168.1.10:54321/?t=synthetic-gateway-ticket");
  await dialog.getByRole("button", { name: "登录并连接", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "请在电脑上批准连接" }),
  ).toBeVisible();
  await expect(dialog.getByLabel("配对码", { exact: true })).toHaveText(
    "246810",
  );
  await expect(dialog.getByLabel("DSH 启动地址", { exact: true })).toHaveCount(
    0,
  );
  expect(await hostRecords(page)).toEqual({ hosts: [], credentials: [] });
  expect(
    await page.evaluate(
      () =>
        window.__dshFixture.calls.filter((call) =>
          call.path.startsWith("/api/"),
        ).length,
    ),
  ).toBe(0);
  await page.evaluate(() => window.__dshFixture.approveDevice());
  await expect(dialog).toBeHidden();
  await expect(page.locator(".connection-status")).toHaveText("已连接");
  const stored = await hostRecords(page);
  expect(stored.hosts).toHaveLength(1);
  expect(stored.hosts[0]).toMatchObject({
    name: "批准后的电脑",
    baseUrl: "http://192.168.1.10:54321",
    authKind: "gateway",
  });
  expect(stored.credentials).toHaveLength(1);
  expect(JSON.stringify(stored)).not.toContain("synthetic-gateway-ticket");
  expect(JSON.stringify(stored)).not.toContain("synthetic-gateway-session");
  const calls = await page.evaluate(() => window.__dshFixture.calls);
  expect(calls.find((call) => call.path === "/__verify")?.args).toEqual({
    ticket: "synthetic-gateway-ticket",
  });
  expect(calls.find((call) => call.path === "/__verify/status")?.args).toEqual({
    requestId: "fixture-device-request",
  });
  expect(calls.some((call) => call.method === "GET")).toBe(false);
});

test("取消电脑批准后，已在途的成功回复不能保存主机或自动连接", async ({
  page,
}) => {
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await page.goto("/settings/computer");
  await openManualHostForm(page);
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("DSH 启动地址", { exact: true })
    .fill("http://192.168.1.10:54321/?t=synthetic-cancel-ticket");
  await dialog.getByRole("button", { name: "登录并连接", exact: true }).click();
  await expect(
    dialog.getByRole("heading", { name: "请在电脑上批准连接" }),
  ).toBeVisible();
  await page.evaluate(() => window.__dshFixture.holdGatewayStatus());
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__dshFixture.calls.filter(
            (call) => call.path === "/__verify/status",
          ).length,
      ),
    )
    .toBe(1);
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await expect(dialog).toBeHidden();
  await page.evaluate(() => {
    window.__dshFixture.approveDevice();
    window.__dshFixture.releaseGatewayStatus();
  });
  await page.waitForTimeout(2200);
  expect(await hostRecords(page)).toEqual({ hosts: [], credentials: [] });
  await expect(page.locator(".connection-status")).toHaveCount(0);
  const calls = await page.evaluate(() => window.__dshFixture.calls);
  expect(calls.filter((call) => call.path === "/__verify/status")).toHaveLength(
    1,
  );
  expect(calls.some((call) => call.path.startsWith("/api/"))).toBe(false);
});

test("初次网关登录在途离开页面，直接成功的迟到回复也不能保存主机", async ({
  page,
}) => {
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await page.goto("/settings/data");
  await page
    .locator(".sidebar")
    .getByRole("link", { name: "主机", exact: true })
    .click();
  await page.evaluate(() => {
    window.__dshFixture.approveDevice();
    const native = window.stellaDshHost!;
    const request = native.request.bind(native);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held: Window["__dshHeldOperation"] = {
      entered: false,
      finished: false,
      release: () => release(),
    };
    window.__dshHeldOperation = held;
    native.request = async (options) => {
      const response = await request(options);
      if (options.path === "/__verify") {
        held.entered = true;
        await gate;
        held.finished = true;
      }
      return response;
    };
  });
  await openManualHostForm(page);
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("DSH 启动地址", { exact: true })
    .fill("http://192.168.1.10:54321/?t=synthetic-abort-ticket");
  await dialog.getByRole("button", { name: "登录并连接", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__dshHeldOperation.entered))
    .toBe(true);
  await page.goBack();
  await expect(page).toHaveURL(/\/settings\/data$/u);
  await page.evaluate(() => window.__dshHeldOperation.release());
  await expect
    .poll(() => page.evaluate(() => window.__dshHeldOperation.finished))
    .toBe(true);
  // Give any incorrectly resumed credential/metadata writes a complete task turn.
  await page.waitForTimeout(200);
  expect(await hostRecords(page)).toEqual({ hosts: [], credentials: [] });
  const calls = await page.evaluate(() => window.__dshFixture.calls);
  expect(calls.filter((call) => call.path === "/__verify")).toHaveLength(1);
  expect(calls.some((call) => call.path.startsWith("/api/"))).toBe(false);
});

test("登录成功后连接尚未完成时，再次扫码的表单仍可操作", async ({ page }) => {
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await page.goto("/settings/computer");
  await page.evaluate(() => {
    const native = window.stellaDshHost!;
    const openSocket = native.openSocket.bind(native);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held: Window["__dshHeldOperation"] = {
      entered: false,
      finished: false,
      release: () => release(),
    };
    window.__dshHeldOperation = held;
    native.openSocket = async (options) => {
      held.entered = true;
      await gate;
      await openSocket(options);
      held.finished = true;
    };
  });
  await openManualHostForm(page);
  let dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("DSH 启动地址", { exact: true })
    .fill("http://192.168.1.10:3080/?token=synthetic-launch-token");
  await dialog.getByRole("button", { name: "登录并连接", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => window.__dshHeldOperation.entered))
    .toBe(true);
  await expect(page.locator(".connection-status")).toHaveText("连接中");
  await openManualHostForm(page);
  dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "取消", exact: true }),
  ).toBeEnabled();
  await expect(
    dialog.getByRole("button", { name: "登录并连接", exact: true }),
  ).toBeEnabled();
  await dialog.getByRole("button", { name: "取消", exact: true }).click();
  await page.evaluate(() => window.__dshHeldOperation.release());
  await expect
    .poll(() => page.evaluate(() => window.__dshHeldOperation.finished))
    .toBe(true);
  await expect(page.locator(".connection-status")).toHaveText("已连接");
  await expect(dialog).toBeHidden();
});

test("真实扫码结果不属于 DSH 地址时提示纠正且不会发出主机请求", async ({
  page,
}) => {
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await invalidQrCamera(page);
  await page.goto("/settings/computer");
  await page.getByRole("button", { name: "扫一扫", exact: true }).click();
  expect(await page.evaluate(() => window.__dshQrCamera.requests)).toBe(0);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "开启相机" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByLabel("DSH 启动地址", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText(
    "二维码不是有效的 DSH 连接地址",
  );
  await expect(dialog.getByLabel("DSH 启动地址", { exact: true })).toHaveValue(
    "",
  );
  expect(await page.evaluate(() => window.__dshFixture.calls.length)).toBe(0);
  expect(
    await page.evaluate(() =>
      window.__dshQrCamera.stream?.getTracks().map((track) => track.readyState),
    ),
  ).toEqual(["ended"]);
  expect(await hostRecords(page)).toEqual({ hosts: [], credentials: [] });
});

test("主机连接指引在手机、平板和桌面可读，添加弹窗保留网络提示", async ({
  page,
}) => {
  await mkdir("artifacts/dsh-ui", { recursive: true });
  await mockWorkspaceAccount(page);
  await installNativeFixture(page);
  await page.goto("/settings/computer");
  const guide = page.locator(".connection-guide");
  await expect(guide.getByRole("heading")).toHaveText("使用提示");
  await expect(guide.locator("li")).toHaveCount(5);
  for (const hint of [
    "DeepSeek Harness",
    "dsh-mobile-harness",
    "远程访问",
    "网络入口",
    "扫一扫",
    "访问密码",
    "配对码",
    "保持电脑在线",
    "局域网",
    "Tailscale",
  ])
    await expect(guide).toContainText(hint);
  await expect(page.locator(".empty-caption")).toContainText(
    "API Key 留在电脑上",
  );

  for (const width of [390, 768, 1366]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await expect(
      page.getByRole("button", { name: "扫一扫", exact: true }),
    ).toBeVisible();
    const bounds = await page.evaluate(() => ({
      viewport: innerWidth,
      document: document.documentElement.scrollWidth,
      content: document.querySelector("#main-content")!.scrollWidth,
      contentWidth: document.querySelector("#main-content")!.clientWidth,
    }));
    expect(bounds.document).toBeLessThanOrEqual(bounds.viewport + 1);
    expect(bounds.content).toBeLessThanOrEqual(bounds.contentWidth + 1);
    await page.screenshot({
      path: `artifacts/dsh-ui/hosts-guide-light-${width}.png`,
      fullPage: true,
    });
    await openManualHostForm(page);
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".host-network-guide")).toContainText(
      "同一 Wi-Fi",
    );
    await expect(dialog.locator(".host-network-guide")).toContainText(
      "Tailscale",
    );
    await expect(dialog.locator(".host-network-guide")).toContainText(
      "保持电脑与 DSH 在线",
    );
    await expect(dialog.locator(".field-hint").first()).toContainText(
      "保留端口和完整参数",
    );
    await expect(
      dialog.getByLabel("DSH 启动地址", { exact: true }),
    ).toHaveAttribute("type", "password");
    await expect(
      dialog.getByRole("button", { name: "登录并连接", exact: true }),
    ).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
    await page.screenshot({
      path: `artifacts/dsh-ui/hosts-guide-dialog-light-${width}.png`,
      fullPage: true,
    });
    await dialog.getByRole("button", { name: "取消", exact: true }).click();
  }
});

test("主题动效随主题切换且不阻挡操作，减少动态效果时停止动画", async ({
  page,
}) => {
  await mkdir("artifacts/dsh-ui", { recursive: true });
  await mockWorkspaceAccount(page);
  await page.setViewportSize({ width: 1366, height: 1000 });
  await page.goto("/settings/computer");
  const backdrop = page.locator(".ambient-backdrop");
  await expect(backdrop).toHaveAttribute("aria-hidden", "true");
  expect(
    await backdrop.evaluate((element) => element.hasAttribute("inert")),
  ).toBe(true);
  expect(
    await backdrop.evaluate(
      (element) => getComputedStyle(element).pointerEvents,
    ),
  ).toBe("none");

  for (const scenario of [
    {
      label: "星空",
      theme: "starry",
      layer: ".ambient-stars",
      item: ".ambient-star",
    },
    {
      label: "樱花",
      theme: "sakura",
      layer: ".ambient-petals",
      item: ".ambient-petal",
    },
    {
      label: "深色",
      theme: "dark",
      layer: ".ambient-edges",
      item: ".ambient-glow",
    },
  ]) {
    await page.setViewportSize({ width: 1366, height: 1000 });
    await page
      .locator(".sidebar")
      .getByRole("button", { name: "切换主题", exact: true })
      .click();
    await page
      .getByRole("group", { name: "主题", exact: true })
      .getByRole("button", { name: scenario.label, exact: true })
      .click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      scenario.theme,
    );
    await expect(backdrop.locator(scenario.layer)).toBeVisible();
    for (const other of [".ambient-stars", ".ambient-petals"])
      if (other !== scenario.layer)
        await expect(backdrop.locator(other)).toBeHidden();
    const animated = backdrop.locator(scenario.item).first();
    const initialTime = await animated.evaluate((element) =>
      Number(element.getAnimations()[0]?.currentTime ?? 0),
    );
    await expect
      .poll(() =>
        animated.evaluate((element) =>
          Number(element.getAnimations()[0]?.currentTime ?? 0),
        ),
      )
      .toBeGreaterThan(initialTime + 30);

    for (const width of [390, 768, 1366]) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
      await expect(backdrop.locator(scenario.layer)).toBeVisible();
      const state = await page.evaluate(() => {
        const button = document.querySelector<HTMLButtonElement>(
          ".host-heading .host-scan-action",
        )!;
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2,
        );
        return {
          width: innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          buttonReceivesClick: hit !== null && button.contains(hit),
        };
      });
      expect(state.scrollWidth).toBeLessThanOrEqual(state.width + 1);
      expect(state.buttonReceivesClick).toBe(true);
      await page.screenshot({
        path: `artifacts/dsh-ui/hosts-guide-${scenario.theme}-${width}.png`,
        fullPage: true,
      });
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect
      .poll(() =>
        backdrop.evaluate(
          (element) =>
            element
              .getAnimations({ subtree: true })
              .filter((animation) => animation.playState === "running").length,
        ),
      )
      .toBe(0);
    if (scenario.theme === "sakura")
      await expect(backdrop.locator(".ambient-petals")).toBeHidden();
    await page.getByRole("button", { name: "扫一扫", exact: true }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "取消", exact: true })
      .click();
    await page.emulateMedia({ reducedMotion: "no-preference" });
  }
});
