import { activeAccountId, db } from "../../data/db";
import { authState } from "../auth/session";
import { credentials } from "../security/credentials";
import { parseDshQrPayload } from "./qr";
import { dshTransport, type DshTransport } from "./transport";

export interface DshHost {
  id: string;
  name: string;
  baseUrl: string;
  hostHeader?: string;
  authKind?: "direct" | "gateway";
  createdAt: number;
}

const HOSTS = "dsh:hosts:v1";
const SELECTED = "dsh:selected-host:v1";
const secretRef = (host: DshHost, owner: string) =>
  `dsh:${encodeURIComponent(owner).slice(0, 90)}:${host.id}`;

export function requireDshAccount(owner = activeAccountId()): string {
  if (!owner || owner !== activeAccountId())
    throw new Error("账号已切换，请重新打开远程主机。");
  return owner;
}

/** Launch tokens are accepted only on the root, with one token parameter. */
export function parseDshLaunchUrl(raw: string): {
  baseUrl: string;
  token?: string;
} {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new Error("请粘贴电脑上 dsh web 显示的完整地址。");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== "/" ||
    [...url.searchParams.keys()].some((key) => key !== "token") ||
    url.searchParams.getAll("token").length > 1
  )
    throw new Error("DSH 地址需要使用 HTTP 或 HTTPS，且仅包含启动 token。");
  const token = url.searchParams.get("token") ?? undefined;
  if (
    token !== undefined &&
    (!token || token.length > 8192 || /[\r\n]/u.test(token))
  )
    throw new Error("启动 token 无效，请重新复制电脑上的地址。");
  return { baseUrl: url.origin, token };
}

export function normalizeDshHostHeader(value?: string): string | undefined {
  if (!value?.trim()) return undefined;
  const header = value.trim();
  if (header.length > 255 || /[\s/@?#\\]/u.test(header))
    throw new Error("Host 应填写主机名与端口，例如 127.0.0.1:3080。");
  try {
    const parsed = new URL(`http://${header}`);
    if (parsed.host !== header || parsed.pathname !== "/") throw new Error();
  } catch {
    throw new Error("Host 主机名或端口无效。");
  }
  return header;
}

export async function listDshHosts(): Promise<DshHost[]> {
  const owner = requireDshAccount();
  const row = await db.settings.get(HOSTS);
  requireDshAccount(owner);
  if (!row) return [];
  if (!Array.isArray(row.value) || row.value.length > 50)
    throw new Error("本机主机记录无效，请重新添加。");
  return row.value.map((value: unknown) => {
    if (!value || typeof value !== "object") throw new Error("主机记录无效。");
    const host = value as DshHost;
    if (
      typeof host.id !== "string" ||
      !/^[\w-]{1,64}$/u.test(host.id) ||
      typeof host.name !== "string" ||
      !host.name ||
      host.name.length > 80 ||
      !Number.isFinite(host.createdAt) ||
      typeof host.baseUrl !== "string" ||
      (host.authKind !== undefined &&
        host.authKind !== "direct" &&
        host.authKind !== "gateway")
    )
      throw new Error("主机记录无效。");
    const parsed = parseDshLaunchUrl(host.baseUrl);
    if (parsed.token || parsed.baseUrl !== host.baseUrl)
      throw new Error("主机记录无效。");
    return {
      id: host.id,
      name: host.name,
      baseUrl: parsed.baseUrl,
      hostHeader: normalizeDshHostHeader(host.hostHeader),
      ...(host.authKind ? { authKind: host.authKind } : {}),
      createdAt: host.createdAt,
    };
  });
}

export async function loginDshHost(
  input: {
    name: string;
    launchUrl: string;
    hostHeader?: string;
    id?: string;
    signal?: AbortSignal;
  },
  transport: DshTransport = dshTransport(),
): Promise<DshHost> {
  const signal = input.signal;
  assertDshSignal(signal);
  const owner = requireDshAccount();
  const assertCurrent = () => {
    assertDshSignal(signal);
    requireDshAccount(owner);
  };
  const hosts = await listDshHosts();
  assertCurrent();
  if (!input.name.trim() || input.name.trim().length > 80)
    throw new Error("请输入 1–80 字的主机名称。");
  const parsed = parseDshLaunchUrl(input.launchUrl);
  if (!parsed.token) throw new Error("首次连接需要含 token 的启动地址。");
  const existing = hosts.find((host) => host.id === input.id);
  if (input.id && !existing) throw new Error("主机记录已移除，请重新添加。");
  if (!existing && hosts.length >= 50) throw new Error("最多保存 50 台主机。");
  const host: DshHost = {
    id: existing?.id ?? crypto.randomUUID(),
    name: input.name.trim(),
    baseUrl: parsed.baseUrl,
    hostHeader: normalizeDshHostHeader(input.hostHeader),
    createdAt: existing?.createdAt ?? Date.now(),
  };
  let response;
  try {
    assertCurrent();
    response = await transport.request({
      baseUrl: host.baseUrl,
      hostHeader: host.hostHeader,
      method: "GET",
      path: `/?token=${encodeURIComponent(parsed.token)}`,
    });
  } catch {
    assertCurrent();
    throw new Error("无法连接主机，请检查地址、网络和电脑上的 DSH 状态。");
  }
  assertCurrent();
  if (response.status === 401)
    throw new Error("启动地址已失效，请复制当前 dsh web 显示的地址。");
  if (response.status === 403)
    throw new Error(
      "主机拒绝此地址，请核对 DSH 的 trusted-host 或 Host 设置。",
    );
  if (![302, 303].includes(response.status))
    throw new Error("主机未返回 DSH 登录响应。");
  const cookie = response.setCookies
    .map((value) => value.split(";", 1)[0]!)
    .find((value) => /^dsh-auth-[\w-]+=[^\s;,]+$/u.test(value));
  if (!cookie) throw new Error("主机未签发登录凭据，请确认 DSH 版本。");
  await saveAuthenticatedHost(host, cookie, owner, existing, assertCurrent);
  assertCurrent();
  return host;
}

let hostWrites: Promise<void> = Promise.resolve();

/** Serialize commits so two successful logins cannot overwrite each other's metadata. */
async function saveAuthenticatedHost(
  host: DshHost,
  cookie: string,
  owner: string,
  previous: DshHost | undefined,
  assertCurrent: () => void,
) {
  const operation = hostWrites
    .catch(() => undefined)
    .then(async () => {
      assertCurrent();
      const table = db.settings;
      const hosts = await listDshHosts();
      assertCurrent();
      const existing = hosts.find((item) => item.id === host.id);
      if (JSON.stringify(existing) !== JSON.stringify(previous))
        throw new Error("主机记录已变化，请重新连接。");
      if (!existing && hosts.length >= 50)
        throw new Error("最多保存 50 台主机。");
      // Neither a launch token, gateway ticket, nor password is retained here.
      await credentials.set(
        secretRef(host, owner),
        JSON.stringify({
          baseUrl: host.baseUrl,
          hostHeader: host.hostHeader ?? "",
          authKind: host.authKind ?? "direct",
          cookie,
        }),
      );
      assertCurrent();
      await table.put({
        key: HOSTS,
        value: [...hosts.filter((item) => item.id !== host.id), host],
      });
      assertCurrent();
    });
  hostWrites = operation.catch(() => undefined);
  await operation;
}

export interface DshGatewayPending {
  readonly id: string;
  readonly requestId: string;
  readonly pairCode: string;
  readonly expiresAt: number;
  readonly baseUrl: string;
}

export type DshGatewayLoginResult =
  | { kind: "connected"; host: DshHost }
  | { kind: "pending"; pending: DshGatewayPending };

interface GatewayAttempt {
  id: string;
  owner: string;
  session: string;
  host: DshHost;
  previous?: DshHost;
  deviceId: string;
  cookie: string;
  deadline: number;
  transport: DshTransport;
  signal?: AbortSignal;
  removeAbortListener?: () => void;
  pending?: DshGatewayPending;
  operation?: Promise<DshGatewayLoginResult>;
}

class GatewayError extends Error {}
const gatewayAttempts = new Map<string, GatewayAttempt>();
const GATEWAY_WAIT_MS = 5 * 60 * 1000;
const GATEWAY_COOKIE =
  /^dsh-gw=[A-Za-z0-9_.~-]{1,8192}; dsh-device=[A-Za-z0-9_-]{6,128}$/u;

function assertDshSignal(signal?: AbortSignal) {
  if (signal?.aborted) throw new GatewayError("连接已取消，请重新连接。");
}

function closeGatewayAttempt(attempt: GatewayAttempt) {
  if (gatewayAttempts.get(attempt.id) === attempt)
    gatewayAttempts.delete(attempt.id);
  attempt.removeAbortListener?.();
  attempt.removeAbortListener = undefined;
}

function gatewaySession(): string {
  return JSON.stringify([
    authState.status,
    authState.user?.id,
    authState.accessToken,
  ]);
}

function assertGatewayAttempt(attempt: GatewayAttempt) {
  if (attempt.signal?.aborted) {
    closeGatewayAttempt(attempt);
    assertDshSignal(attempt.signal);
  }
  if (
    activeAccountId() !== attempt.owner ||
    gatewaySession() !== attempt.session
  ) {
    closeGatewayAttempt(attempt);
    throw new GatewayError("账号已切换，请重新打开远程主机。");
  }
  if (gatewayAttempts.get(attempt.id) !== attempt) {
    closeGatewayAttempt(attempt);
    throw new GatewayError("配对已取消，请重新连接。");
  }
  if (Date.now() >= attempt.deadline) {
    closeGatewayAttempt(attempt);
    throw new GatewayError("配对已过期，请重新扫码或输入访问密码。");
  }
}

function gatewayFailure(status: number, code: unknown): GatewayError {
  if (status === 429)
    return new GatewayError("尝试过于频繁，请等待五分钟后重试。");
  const messages: Record<string, string> = {
    ticket: "二维码已使用或过期，请重新扫描，或输入访问密码。",
    password: "访问密码不正确，请重新输入。",
    blocked: "这台设备已被电脑拉黑，请先在电脑上解除。",
    denied: "电脑已拒绝这台设备，请在电脑上核对后重新连接。",
    expired: "配对已过期，请重新扫码或输入访问密码。",
    "max-online": "电脑在线设备已达上限，请先断开其他设备。",
    "max-pending": "等待电脑同意的设备过多，请先在电脑上处理。",
    unavailable: "电脑设备准入暂不可用，请检查插件状态。",
  };
  return new GatewayError(
    typeof code === "string" && Object.hasOwn(messages, code)
      ? messages[code]!
      : "电脑未接受连接，请检查远程访问网关和设备准入设置。",
  );
}

function gatewayResponse(body: string): Record<string, unknown> {
  try {
    if (typeof body !== "string" || body.length > 32768) throw new Error();
    const value: unknown = JSON.parse(body);
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new GatewayError("网关返回的登录数据无效，请确认插件版本后重试。");
  }
}

function gatewayCookies(values: string[], deviceId: string): string {
  if (!Array.isArray(values) || values.length > 20)
    throw new GatewayError("网关未签发完整登录凭据，请重新连接。");
  const cookies = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== "string" || value.length > 16384)
      throw new GatewayError("网关未签发完整登录凭据，请重新连接。");
    const pair = value.split(";", 1)[0]!;
    const name = pair.slice(0, pair.indexOf("="));
    if (name !== "dsh-gw" && name !== "dsh-device") continue;
    if (cookies.has(name))
      throw new GatewayError("网关未签发完整登录凭据，请重新连接。");
    cookies.set(name, pair);
  }
  const result = `${cookies.get("dsh-gw")}; ${cookies.get("dsh-device")}`;
  if (
    result.length > 16384 ||
    !GATEWAY_COOKIE.test(result) ||
    cookies.get("dsh-device") !== `dsh-device=${deviceId}`
  )
    throw new GatewayError("网关未签发完整登录凭据，请重新连接。");
  return result;
}

function exchangeGateway(
  attempt: GatewayAttempt,
  path: "/__verify" | "/__verify/status",
  body: string,
): Promise<DshGatewayLoginResult> {
  if (attempt.operation) return attempt.operation;
  const operation = (async (): Promise<DshGatewayLoginResult> => {
    try {
      assertGatewayAttempt(attempt);
      let response;
      try {
        response = await attempt.transport.request({
          baseUrl: attempt.host.baseUrl,
          hostHeader: attempt.host.hostHeader,
          method: "POST",
          path,
          body,
          cookie: attempt.cookie,
        });
      } catch {
        assertGatewayAttempt(attempt);
        throw new GatewayError(
          "无法连接远程访问网关，请检查电脑和网络后重试。",
        );
      }
      assertGatewayAttempt(attempt);
      const data = gatewayResponse(response.body);
      if (response.status === 200 && data.ok === true) {
        const cookie = gatewayCookies(response.setCookies, attempt.deviceId);
        if (data.deviceId !== attempt.deviceId)
          throw new GatewayError("网关返回的设备身份不匹配，请重新连接。");
        await saveAuthenticatedHost(
          attempt.host,
          cookie,
          attempt.owner,
          attempt.previous,
          () => assertGatewayAttempt(attempt),
        );
        assertGatewayAttempt(attempt);
        closeGatewayAttempt(attempt);
        return { kind: "connected", host: attempt.host };
      }
      if (
        response.status === 202 &&
        data.ok === false &&
        data.code === "pending" &&
        data.pending === true
      ) {
        if (
          typeof data.requestId !== "string" ||
          !/^[A-Za-z0-9_-]{1,1024}$/u.test(data.requestId) ||
          (attempt.pending && data.requestId !== attempt.pending.requestId) ||
          typeof data.pairCode !== "string" ||
          !/^\d{6}$/u.test(data.pairCode) ||
          !Number.isSafeInteger(data.expiresAt) ||
          (data.expiresAt as number) <= Date.now()
        )
          throw new GatewayError("网关返回的配对信息无效，请重新连接。");
        attempt.deadline = Math.min(attempt.deadline, data.expiresAt as number);
        attempt.pending = Object.freeze({
          id: attempt.id,
          requestId: data.requestId,
          pairCode: data.pairCode,
          expiresAt: attempt.deadline,
          baseUrl: attempt.host.baseUrl,
        });
        return { kind: "pending", pending: attempt.pending };
      }
      throw gatewayFailure(response.status, data.code);
    } catch (error) {
      closeGatewayAttempt(attempt);
      if (error instanceof GatewayError) throw error;
      throw new GatewayError("连接或保存主机失败，请检查网络后重新连接。");
    }
  })();
  attempt.operation = operation;
  void operation
    .finally(() => {
      if (attempt.operation === operation) attempt.operation = undefined;
    })
    .catch(() => undefined);
  return operation;
}

export async function beginDshGatewayLogin(
  input: {
    name: string;
    launchUrl: string;
    password?: string;
    hostHeader?: string;
    id?: string;
    signal?: AbortSignal;
  },
  transport: DshTransport = dshTransport(),
): Promise<DshGatewayLoginResult> {
  const signal = input.signal;
  assertDshSignal(signal);
  const owner = requireDshAccount();
  const session = gatewaySession();
  const assertCurrent = () => {
    assertDshSignal(signal);
    requireDshAccount(owner);
    if (gatewaySession() !== session)
      throw new GatewayError("账号已切换，请重新连接。");
  };
  const hosts = await listDshHosts();
  assertCurrent();
  if (
    typeof input.name !== "string" ||
    !input.name.trim() ||
    input.name.trim().length > 80
  )
    throw new GatewayError("请输入 1–80 字的主机名称。");
  const parsed = parseDshQrPayload(input.launchUrl);
  if (parsed.kind === "launch-token")
    throw new GatewayError("这是 DSH 启动地址，请使用启动地址登录。");
  if (
    input.password !== undefined &&
    (typeof input.password !== "string" || input.password.length > 4096)
  )
    throw new GatewayError("访问密码格式无效，请重新输入。");
  const ticket = new URL(parsed.launchUrl).searchParams.get("t");
  if (!ticket && !input.password)
    throw new GatewayError("请输入电脑远程面板显示的访问密码。");
  const body = JSON.stringify({
    ...(ticket ? { ticket } : {}),
    ...(input.password ? { password: input.password } : {}),
  });
  if (new TextEncoder().encode(body).byteLength > 16384)
    throw new GatewayError("访问密码格式无效，请重新输入。");
  const previous = hosts.find((host) => host.id === input.id);
  if (input.id && !previous)
    throw new GatewayError("主机记录已移除，请重新添加。");
  if (!previous && hosts.length >= 50)
    throw new GatewayError("最多保存 50 台主机。");
  const hostHeader = normalizeDshHostHeader(input.hostHeader);
  let deviceId: string = crypto.randomUUID();
  if (
    previous?.authKind === "gateway" &&
    previous.baseUrl === parsed.baseUrl &&
    previous.hostHeader === hostHeader
  ) {
    // A renewed session is still the same admitted device. Never reuse an id
    // when changing the destination or when the old encrypted secret is gone.
    try {
      const savedCookie = await dshHostCookie(previous);
      deviceId = savedCookie.slice(savedCookie.lastIndexOf("dsh-device=") + 11);
    } catch {
      // Missing/replaced credentials require a new device admission.
    }
    assertCurrent();
  }
  for (const attempt of gatewayAttempts.values())
    if (
      attempt.owner !== owner ||
      attempt.session !== session ||
      Date.now() >= attempt.deadline
    )
      closeGatewayAttempt(attempt);
  if (gatewayAttempts.size >= 4)
    throw new GatewayError("正在连接的主机过多，请先取消其他配对。");
  const attempt: GatewayAttempt = {
    id: crypto.randomUUID(),
    owner,
    session,
    host: Object.freeze({
      id: previous?.id ?? crypto.randomUUID(),
      name: input.name.trim(),
      baseUrl: parsed.baseUrl,
      hostHeader,
      authKind: "gateway",
      createdAt: previous?.createdAt ?? Date.now(),
    }),
    previous,
    deviceId,
    cookie: `dsh-device=${deviceId}`,
    deadline: Date.now() + GATEWAY_WAIT_MS,
    transport,
    signal,
  };
  assertCurrent();
  gatewayAttempts.set(attempt.id, attempt);
  if (signal) {
    const abort = () => closeGatewayAttempt(attempt);
    signal.addEventListener("abort", abort, { once: true });
    attempt.removeAbortListener = () =>
      signal.removeEventListener("abort", abort);
  }
  return exchangeGateway(attempt, "/__verify", body);
}

export async function pollDshGatewayLogin(
  pending: DshGatewayPending,
): Promise<DshGatewayLoginResult> {
  const attempt = gatewayAttempts.get(pending?.id);
  if (!attempt?.pending)
    throw new GatewayError("配对已取消或过期，请重新连接。");
  assertGatewayAttempt(attempt);
  return exchangeGateway(
    attempt,
    "/__verify/status",
    JSON.stringify({ requestId: attempt.pending.requestId }),
  );
}

export function cancelDshGatewayLogin(pending: DshGatewayPending): void {
  const attempt = pending && gatewayAttempts.get(pending.id);
  if (attempt) closeGatewayAttempt(attempt);
}

export async function dshHostCookie(host: DshHost): Promise<string> {
  const owner = requireDshAccount();
  const ref = secretRef(host, owner);
  await credentials.restore([ref]);
  requireDshAccount(owner);
  let secret: {
    baseUrl: string;
    hostHeader: string;
    authKind?: string;
    cookie: string;
  };
  try {
    secret = JSON.parse(credentials.get(ref));
  } catch {
    throw new Error("本机登录凭据不可用，请用新的启动地址重新登录。");
  }
  if (
    !secret ||
    secret.baseUrl !== host.baseUrl ||
    secret.hostHeader !== (host.hostHeader ?? "") ||
    (secret.authKind ?? "direct") !== (host.authKind ?? "direct") ||
    typeof secret.cookie !== "string" ||
    (host.authKind === "gateway"
      ? !GATEWAY_COOKIE.test(secret.cookie) || secret.cookie.length > 16384
      : !/^dsh-auth-[\w-]+=[^\s;,]+$/u.test(secret.cookie))
  )
    throw new Error("主机地址已变化，请重新登录。");
  return secret.cookie;
}

export async function forgetDshHost(host: DshHost): Promise<void> {
  const owner = requireDshAccount();
  const hosts = await listDshHosts();
  requireDshAccount(owner);
  await credentials.remove(secretRef(host, owner));
  requireDshAccount(owner);
  await db.settings.put({
    key: HOSTS,
    value: hosts.filter((item) => item.id !== host.id),
  });
}

export async function selectedDshHost(): Promise<string> {
  const owner = requireDshAccount();
  const value = (await db.settings.get(SELECTED))?.value;
  requireDshAccount(owner);
  return typeof value === "string" ? value : "";
}

export async function selectDshHost(id: string): Promise<void> {
  requireDshAccount();
  await db.settings.put({ key: SELECTED, value: id });
}
