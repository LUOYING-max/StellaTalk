import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateAccountDatabase,
  db,
  deactivateAccountDatabase,
} from "../src/data/db";
import {
  beginDshGatewayLogin,
  cancelDshGatewayLogin,
  dshHostCookie,
  forgetDshHost,
  listDshHosts,
  loginDshHost,
  pollDshGatewayLogin,
  type DshGatewayPending,
} from "../src/core/dsh/hosts";
import type { DshTransport } from "../src/core/dsh/transport";

const { session } = vi.hoisted(() => ({
  session: {
    status: "authenticated",
    user: { id: "gateway-owner" },
    accessToken: "fixture-session",
  },
}));
vi.mock("../src/core/auth/session", () => ({ authState: session }));

type Request = Parameters<DshTransport["request"]>[0];
type Response = Awaited<ReturnType<DshTransport["request"]>>;
const address = "https://gateway.example";
const launchUrl = `${address}/?t=fixture-one-time-ticket`;
const waiting = new Set<DshGatewayPending>();

function transport(request: DshTransport["request"]): DshTransport {
  return {
    request: vi.fn(request),
    openSocket: vi.fn(),
    sendSocket: vi.fn(),
    closeSocket: vi.fn(),
    addListener: vi.fn(),
  };
}

function approved(request: Request): Response {
  const deviceId = request.cookie!.slice("dsh-device=".length);
  return {
    status: 200,
    body: JSON.stringify({ ok: true, deviceId }),
    setCookies: [
      `dsh-gw=fixture.epoch.signature; Path=/; HttpOnly`,
      `dsh-device=${deviceId}; Path=/; HttpOnly`,
    ],
  };
}

function pending(data: Record<string, unknown> = {}): Response {
  return {
    status: 202,
    body: JSON.stringify({
      ok: false,
      code: "pending",
      pending: true,
      requestId: "fixture-request-id",
      pairCode: "012345",
      expiresAt: Date.now() + 60_000,
      ...data,
    }),
    setCookies: [],
  };
}

async function start(native: DshTransport, url = launchUrl) {
  const result = await beginDshGatewayLogin(
    { name: "我的电脑", launchUrl: url },
    native,
  );
  if (result.kind !== "pending") throw new Error("Expected a pending pairing");
  waiting.add(result.pending);
  return result.pending;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { resolve, promise };
}

beforeEach(async () => {
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value: webcrypto,
  });
  session.status = "authenticated";
  session.user = { id: "gateway-owner" };
  session.accessToken = "fixture-session";
  await activateAccountDatabase("dsh-gateway-fixture");
  await db.settings.clear();
  await db.credentials.clear();
});

afterEach(() => {
  for (const attempt of waiting) cancelDshGatewayLogin(attempt);
  waiting.clear();
  vi.restoreAllMocks();
  deactivateAccountDatabase();
});

describe("DSH remote gateway authentication", () => {
  it("redeems a ticket with JSON POST and stores only an encrypted gateway cookie pair", async () => {
    const native = transport(async (request) => approved(request));
    const result = await beginDshGatewayLogin(
      { name: "我的电脑", launchUrl },
      native,
    );
    expect(result.kind).toBe("connected");
    expect(native.request).toHaveBeenCalledTimes(1);
    expect(native.request).toHaveBeenCalledWith({
      baseUrl: address,
      hostHeader: undefined,
      method: "POST",
      path: "/__verify",
      body: JSON.stringify({ ticket: "fixture-one-time-ticket" }),
      cookie: expect.stringMatching(/^dsh-device=[A-Za-z0-9_-]{6,128}$/u),
    });
    const hosts = await listDshHosts();
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.authKind).toBe("gateway");
    const metadata = JSON.stringify(
      (await db.settings.get("dsh:hosts:v1"))?.value,
    );
    expect(metadata).not.toMatch(
      /fixture-one-time-ticket|fixture\.epoch|dsh-device/u,
    );
    const encrypted = await db.credentials.toArray();
    expect(encrypted).toHaveLength(1);
    expect(JSON.stringify(encrypted)).not.toContain("fixture.epoch.signature");
    expect(await dshHostCookie(hosts[0]!)).toMatch(
      /^dsh-gw=fixture\.epoch\.signature; dsh-device=/u,
    );
  });

  it("submits a Unicode password separately from the bare endpoint and never retains it", async () => {
    const password = "  我的访问密码🔑  ";
    const native = transport(async (request) => approved(request));
    await beginDshGatewayLogin(
      { name: "电脑", launchUrl: address, password },
      native,
    );
    expect(native.request).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: address,
        path: "/__verify",
        body: JSON.stringify({ password }),
      }),
    );
    expect(JSON.stringify(await db.settings.toArray())).not.toContain(password);
    expect(JSON.stringify(await db.credentials.toArray())).not.toContain(
      password,
    );
  });

  it.each([
    { launchUrl: address },
    { launchUrl: address, password: "" },
    { launchUrl: `${address}/?token=fixture-direct` },
    { launchUrl, password: "a".repeat(4097) },
    { launchUrl: `${address}/?t=${"a".repeat(1025)}` },
  ])("rejects invalid credentials before sending: %o", async (input) => {
    const native = transport(async (request) => approved(request));
    await expect(
      beginDshGatewayLogin({ name: "电脑", ...input }, native),
    ).rejects.toThrow();
    expect(native.request).not.toHaveBeenCalled();
    expect(await listDshHosts()).toEqual([]);
  });

  it("preserves the generated device identity and request id until desktop approval", async () => {
    let count = 0;
    const native = transport(async (request) =>
      ++count === 3 ? approved(request) : pending(),
    );
    const initial = await start(native);
    expect(Object.isFrozen(initial)).toBe(true);
    expect(Object.keys(initial).sort()).toEqual([
      "baseUrl",
      "expiresAt",
      "id",
      "pairCode",
      "requestId",
    ]);
    expect(initial.pairCode).toBe("012345");
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
    const next = await pollDshGatewayLogin(initial);
    expect(next.kind).toBe("pending");
    const connected = await pollDshGatewayLogin(initial);
    expect(connected.kind).toBe("connected");
    const calls = vi
      .mocked(native.request)
      .mock.calls.map(([request]) => request);
    expect(calls.map((call) => call.cookie)).toEqual([
      calls[0]!.cookie,
      calls[0]!.cookie,
      calls[0]!.cookie,
    ]);
    expect(
      calls.slice(1).map((call) => ({ path: call.path, body: call.body })),
    ).toEqual([
      { path: "/__verify/status", body: '{"requestId":"fixture-request-id"}' },
      { path: "/__verify/status", body: '{"requestId":"fixture-request-id"}' },
    ]);
    expect(await listDshHosts()).toHaveLength(1);
  });

  it("polls the private endpoint and request id rather than tampered public fields", async () => {
    let count = 0;
    const native = transport(async (request) =>
      ++count === 1 ? pending() : approved(request),
    );
    const initial = await start(native);
    await pollDshGatewayLogin({
      ...initial,
      baseUrl: "https://attacker.example",
      requestId: "forged",
    });
    expect(native.request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        baseUrl: address,
        body: '{"requestId":"fixture-request-id"}',
      }),
    );
  });

  it("shares overlapping polls and stops sending after cancellation", async () => {
    const response = deferred<Response>();
    let count = 0;
    const native = transport(async () =>
      ++count === 1 ? pending() : response.promise,
    );
    const initial = await start(native);
    const first = pollDshGatewayLogin(initial);
    const second = pollDshGatewayLogin(initial);
    expect(native.request).toHaveBeenCalledTimes(2);
    cancelDshGatewayLogin(initial);
    response.resolve(pending());
    await expect(first).rejects.toThrow("取消");
    await expect(second).rejects.toThrow("取消");
    await expect(pollDshGatewayLogin(initial)).rejects.toThrow("取消或过期");
    expect(native.request).toHaveBeenCalledTimes(2);
  });

  it("discards an approved response received after cancelling the pairing", async () => {
    const response = deferred<Response>();
    let count = 0;
    let poll!: Request;
    const native = transport(async (request) => {
      if (++count === 1) return pending();
      poll = request;
      return response.promise;
    });
    const initial = await start(native);
    const operation = pollDshGatewayLogin(initial);
    cancelDshGatewayLogin(initial);
    response.resolve(approved(poll));
    await expect(operation).rejects.toThrow("取消");
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
  });

  it("does not send a gateway login when its signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    const native = transport(async (request) => approved(request));
    await expect(
      beginDshGatewayLogin(
        { name: "电脑", launchUrl, signal: controller.signal },
        native,
      ),
    ).rejects.toThrow("连接已取消");
    expect(native.request).not.toHaveBeenCalled();
  });

  it("discards the initial approved response when the view aborts before receiving a pending handle", async () => {
    const controller = new AbortController();
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    const response = deferred<Response>();
    let initialRequest!: Request;
    const native = transport(async (request) => {
      initialRequest = request;
      return response.promise;
    });
    const operation = beginDshGatewayLogin(
      { name: "电脑", launchUrl, signal: controller.signal },
      native,
    );
    await vi.waitFor(() => expect(native.request).toHaveBeenCalledTimes(1));
    expect(initialRequest).not.toHaveProperty("signal");
    controller.abort();
    expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));
    response.resolve(approved(initialRequest));
    await expect(operation).rejects.toThrow("连接已取消");
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
  });

  it("keeps the signal attached during pending approval and detaches it on cancellation", async () => {
    const controller = new AbortController();
    const added = vi.spyOn(controller.signal, "addEventListener");
    const removed = vi.spyOn(controller.signal, "removeEventListener");
    const native = transport(async () => pending());
    const result = await beginDshGatewayLogin(
      { name: "电脑", launchUrl, signal: controller.signal },
      native,
    );
    if (result.kind !== "pending")
      throw new Error("Expected a pending pairing");
    waiting.add(result.pending);
    expect(added).toHaveBeenCalledWith("abort", expect.any(Function), {
      once: true,
    });
    expect(removed).not.toHaveBeenCalled();
    controller.abort();
    expect(removed).toHaveBeenCalledWith("abort", added.mock.calls[0]![1]);
    await expect(pollDshGatewayLogin(result.pending)).rejects.toThrow(
      "取消或过期",
    );
    expect(native.request).toHaveBeenCalledTimes(1);
  });

  it.each(["success", "failure", "manual-cancel"])(
    "cleans the gateway abort listener on %s",
    async (outcome) => {
      const controller = new AbortController();
      const removed = vi.spyOn(controller.signal, "removeEventListener");
      const native = transport(async (request) => {
        if (outcome === "success") return approved(request);
        if (outcome === "manual-cancel") return pending();
        return {
          status: 403,
          body: '{"ok":false,"code":"denied"}',
          setCookies: [],
        };
      });
      const operation = beginDshGatewayLogin(
        { name: "电脑", launchUrl, signal: controller.signal },
        native,
      );
      if (outcome === "failure")
        await expect(operation).rejects.toThrow("拒绝");
      else {
        const result = await operation;
        if (result.kind === "pending") cancelDshGatewayLogin(result.pending);
      }
      expect(removed).toHaveBeenCalledTimes(1);
      controller.abort();
      expect(removed).toHaveBeenCalledTimes(1);
    },
  );

  it("discards the initial direct-login response after its signal is aborted", async () => {
    const controller = new AbortController();
    const response = deferred<Response>();
    const native = transport(async () => response.promise);
    const operation = loginDshHost(
      {
        name: "原版电脑",
        launchUrl: `${address}/?token=fixture`,
        signal: controller.signal,
      },
      native,
    );
    await vi.waitFor(() => expect(native.request).toHaveBeenCalledTimes(1));
    controller.abort();
    response.resolve({
      status: 303,
      body: "",
      setCookies: ["dsh-auth-fixture=fixture-cookie; Path=/"],
    });
    await expect(operation).rejects.toThrow("连接已取消");
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
  });

  it.each(["account", "session"])(
    "discards a late approval after %s changes",
    async (scope) => {
      const response = deferred<Response>();
      let count = 0;
      let poll!: Request;
      const native = transport(async (request) => {
        if (++count === 1) return pending();
        poll = request;
        return response.promise;
      });
      const initial = await start(native);
      const operation = pollDshGatewayLogin(initial);
      if (scope === "account") {
        await activateAccountDatabase("dsh-gateway-other");
        await db.settings.clear();
        await db.credentials.clear();
      } else session.accessToken = "fixture-new-session";
      response.resolve(approved(poll));
      await expect(operation).rejects.toThrow("账号已切换");
      expect(await listDshHosts()).toEqual([]);
      expect(await db.credentials.count()).toBe(0);
    },
  );

  it("expires locally without sending another polling request", async () => {
    const native = transport(async () => pending());
    const initial = await start(native);
    vi.spyOn(Date, "now").mockReturnValue(initial.expiresAt);
    await expect(pollDshGatewayLogin(initial)).rejects.toThrow("配对已过期");
    expect(native.request).toHaveBeenCalledTimes(1);
  });

  it.each([
    [401, "ticket", "二维码已使用或过期"],
    [401, "password", "访问密码不正确"],
    [403, "blocked", "拉黑"],
    [403, "denied", "拒绝"],
    [403, "expired", "配对已过期"],
    [403, "max-online", "在线设备已达上限"],
    [403, "max-pending", "等待电脑同意的设备过多"],
    [429, "too-many", "尝试过于频繁"],
    [503, "unavailable", "暂不可用"],
    [500, "fixture-sensitive-value", "电脑未接受连接"],
  ])(
    "uses safe local error messages for %s %s",
    async (status, code, message) => {
      const native = transport(async () => ({
        status: status as number,
        body: JSON.stringify({
          ok: false,
          code,
          message: "fixture-sensitive-value",
        }),
        setCookies: [],
      }));
      await expect(
        beginDshGatewayLogin({ name: "电脑", launchUrl }, native),
      ).rejects.toThrow(message as string);
      try {
        await beginDshGatewayLogin({ name: "电脑", launchUrl }, native);
      } catch (error) {
        expect((error as Error).message).not.toContain(
          "fixture-sensitive-value",
        );
      }
      expect(await listDshHosts()).toEqual([]);
    },
  );

  it("makes a rejected pairing terminal", async () => {
    let count = 0;
    const native = transport(async () =>
      ++count === 1
        ? pending()
        : {
            status: 403,
            body: '{"ok":false,"code":"denied"}',
            setCookies: [],
          },
    );
    const initial = await start(native);
    await expect(pollDshGatewayLogin(initial)).rejects.toThrow("拒绝");
    await expect(pollDshGatewayLogin(initial)).rejects.toThrow("取消或过期");
    expect(native.request).toHaveBeenCalledTimes(2);
  });

  it.each([
    { requestId: "" },
    { requestId: "request\r\ninjected" },
    { pairCode: "12345" },
    { pairCode: 123456 },
    { expiresAt: 0 },
    { expiresAt: "9999999999999" },
    { pending: false },
    { ok: true },
  ])("rejects malformed pending response %o", async (data) => {
    await expect(
      beginDshGatewayLogin(
        { name: "电脑", launchUrl },
        transport(async () => pending(data)),
      ),
    ).rejects.toThrow();
    expect(await listDshHosts()).toEqual([]);
  });

  it.each(["invalid-json", "[]", "null", "x".repeat(32769)])(
    "rejects malformed or oversized login bodies",
    async (body) => {
      await expect(
        beginDshGatewayLogin(
          { name: "电脑", launchUrl },
          transport(async () => ({
            status: 200,
            body,
            setCookies: [],
          })),
        ),
      ).rejects.toThrow("登录数据无效");
    },
  );

  it.each([
    "missing",
    "duplicate",
    "device-mismatch",
    "body-mismatch",
    "injected",
  ])("rejects an invalid gateway session: %s", async (variant) => {
    const native = transport(async (request) => {
      const result = approved(request);
      if (variant === "missing") result.setCookies.pop();
      if (variant === "duplicate")
        result.setCookies.push(result.setCookies[0]!);
      if (variant === "device-mismatch")
        result.setCookies[1] = "dsh-device=another-device";
      if (variant === "body-mismatch")
        result.body = '{"ok":true,"deviceId":"another-device"}';
      if (variant === "injected")
        result.setCookies[0] = "dsh-gw=fixture\r\ninjected";
      return result;
    });
    await expect(
      beginDshGatewayLogin({ name: "电脑", launchUrl }, native),
    ).rejects.toThrow();
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
  });

  it("rejects a changed request id while a pairing is pending", async () => {
    let count = 0;
    const native = transport(async () =>
      ++count === 1 ? pending() : pending({ requestId: "changed" }),
    );
    const initial = await start(native);
    await expect(pollDshGatewayLogin(initial)).rejects.toThrow("配对信息无效");
  });

  it("binds the restored cookie to its endpoint, Host override and authentication type", async () => {
    const result = await beginDshGatewayLogin(
      { name: "电脑", launchUrl, hostHeader: "localhost:3080" },
      transport(async (request) => approved(request)),
    );
    if (result.kind !== "connected") throw new Error("Expected connected host");
    for (const host of [
      { ...result.host, baseUrl: "https://another.example" },
      { ...result.host, hostHeader: "other:3080" },
      { ...result.host, authKind: "direct" as const },
      { ...result.host, authKind: undefined },
    ])
      await expect(dshHostCookie(host)).rejects.toThrow("地址已变化");
  });

  it("preserves two hosts that finish gateway authentication concurrently", async () => {
    const first = deferred<Response>();
    const second = deferred<Response>();
    const calls: Request[] = [];
    const native = transport(async (request) => {
      calls.push(request);
      return calls.length === 1 ? first.promise : second.promise;
    });
    const one = beginDshGatewayLogin({ name: "电脑一", launchUrl }, native);
    const two = beginDshGatewayLogin(
      { name: "电脑二", launchUrl: "https://second.example/?t=fixture" },
      native,
    );
    await vi.waitFor(() => expect(calls).toHaveLength(2));
    first.resolve(approved(calls[0]!));
    second.resolve(approved(calls[1]!));
    await Promise.all([one, two]);
    expect((await listDshHosts()).map((host) => host.name).sort()).toEqual([
      "电脑一",
      "电脑二",
    ]);
    expect(await db.credentials.count()).toBe(2);
  });

  it("does not resurrect a host removed while reauthentication is pending", async () => {
    const initial = await beginDshGatewayLogin(
      { name: "电脑", launchUrl },
      transport(async (request) => approved(request)),
    );
    if (initial.kind !== "connected")
      throw new Error("Expected connected host");
    const response = deferred<Response>();
    let request!: Request;
    const native = transport(async (value) => {
      request = value;
      return response.promise;
    });
    const operation = beginDshGatewayLogin(
      { name: "电脑", launchUrl, id: initial.host.id },
      native,
    );
    await vi.waitFor(() => expect(native.request).toHaveBeenCalled());
    await forgetDshHost(initial.host);
    response.resolve(approved(request));
    await expect(operation).rejects.toThrow("连接或保存主机失败");
    expect(await listDshHosts()).toEqual([]);
    expect(await db.credentials.count()).toBe(0);
  });

  it("retains compatibility with the original direct DSH login and cookie", async () => {
    const host = await loginDshHost(
      { name: "原版主机", launchUrl: `${address}/?token=fixture` },
      transport(async () => ({
        status: 303,
        body: "",
        setCookies: ["dsh-auth-fixture=fixture-cookie; Path=/"],
      })),
    );
    expect(host.authKind).toBeUndefined();
    expect(await dshHostCookie(host)).toBe("dsh-auth-fixture=fixture-cookie");
  });

  it("reuses the admitted device during same-endpoint gateway reauthentication", async () => {
    const native = transport(async (request) => approved(request));
    const original = await beginDshGatewayLogin(
      { name: "电脑", launchUrl, hostHeader: "localhost:3080" },
      native,
    );
    if (original.kind !== "connected")
      throw new Error("Expected connected host");
    await beginDshGatewayLogin(
      {
        name: "电脑新名称",
        launchUrl,
        hostHeader: "localhost:3080",
        id: original.host.id,
      },
      native,
    );
    const calls = vi.mocked(native.request).mock.calls;
    expect(calls[1]![0].cookie).toBe(calls[0]![0].cookie);
    const hosts = await listDshHosts();
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.name).toBe("电脑新名称");
    expect(hosts[0]?.createdAt).toBe(original.host.createdAt);
  });

  it.each(["origin", "Host", "missing-credential"])(
    "does not reuse a gateway device after changing %s",
    async (change) => {
      const native = transport(async (request) => approved(request));
      const original = await beginDshGatewayLogin(
        { name: "电脑", launchUrl, hostHeader: "localhost:3080" },
        native,
      );
      if (original.kind !== "connected")
        throw new Error("Expected connected host");
      if (change === "missing-credential") await db.credentials.clear();
      await beginDshGatewayLogin(
        {
          name: "电脑",
          id: original.host.id,
          launchUrl:
            change === "origin"
              ? "https://other.example/?t=fixture"
              : launchUrl,
          hostHeader: change === "Host" ? "another:3080" : "localhost:3080",
        },
        native,
      );
      const calls = vi.mocked(native.request).mock.calls;
      expect(calls[1]![0].cookie).not.toBe(calls[0]![0].cookie);
    },
  );

  it("rejects gateway cookie values exceeding the transport limit", async () => {
    const native = transport(async (request) => {
      const response = approved(request);
      response.setCookies[0] = `dsh-gw=${"a".repeat(8193)}`;
      return response;
    });
    await expect(
      beginDshGatewayLogin({ name: "电脑", launchUrl }, native),
    ).rejects.toThrow("完整登录凭据");
    expect(await listDshHosts()).toEqual([]);
  });

  it("rejects invalid stored authentication kinds", async () => {
    await db.settings.put({
      key: "dsh:hosts:v1",
      value: [
        {
          id: "fixture-host",
          name: "电脑",
          baseUrl: address,
          createdAt: Date.now(),
          authKind: "unsupported",
        },
      ],
    });
    await expect(listDshHosts()).rejects.toThrow("主机记录无效");
  });
});
