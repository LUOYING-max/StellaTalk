import http from "node:http";
import https from "node:https";
import WebSocket from "ws";
import { Buffer } from "node:buffer";
import { isIP } from "node:net";

export const DSH_LIMITS = Object.freeze({ requestBytes: 128 * 1024, authBytes: 16 * 1024, responseBytes: 4 * 1024 * 1024, timeoutMs: 30000 });
const authenticationPaths = new Set(["/__verify", "/__verify/status"]);
const allowedRpc = new Set(["$events/result", "session/list", "session/create", "session/rename", "session/projections",
  "session/prompt", "session/cancel", "session/modelCatalog", "session/page", "commands/execute"]);
const safeError = (code = "DSH_NETWORK") => Object.assign(new Error(code === "DSH_INVALID" ? "DSH 连接请求无效。"
  : code === "DSH_TOO_LARGE" ? "DSH 数据超过大小上限。" : code === "DSH_TIMEOUT" ? "连接 DSH 超时，请检查电脑和网络。"
    : "无法连接 DSH，请检查地址、电脑在线状态和证书。"), { code });

function validCookie(cookie, authentication) {
  if (cookie === "") return true;
  if (typeof cookie !== "string" || cookie.length > 16384 || /[^\x20-\x7e]/u.test(cookie)) return false;
  const device = "dsh-device=[A-Za-z0-9_-]{6,128}";
  const gateway = "dsh-gw=[A-Za-z0-9_.~-]{1,8192}";
  return /^dsh-auth-[A-Za-z0-9_-]{1,128}=[A-Za-z0-9_.~%+/=-]{1,8192}$/u.test(cookie)
    || new RegExp(`^(?:${gateway}; ?${device}|${device}; ?${gateway})$`, "u").test(cookie)
    || authentication && new RegExp(`^${device}$`, "u").test(cookie);
}

function validateAuthenticationBody(path, body) {
  let data;
  try { data = JSON.parse(body); } catch { throw safeError("DSH_INVALID"); }
  if (!data || typeof data !== "object" || Array.isArray(data)) throw safeError("DSH_INVALID");
  const keys = Object.keys(data);
  const status = path === "/__verify/status";
  if (!keys.length || keys.some((key) => !(status ? key === "requestId" : key === "ticket" || key === "password")
    || typeof data[key] !== "string" || data[key].length > (key === "password" ? 4096 : 1024)
    || key !== "password" && /[^A-Za-z0-9_.~-]/u.test(data[key]))
    || !keys.some((key) => data[key].length > 0)) throw safeError("DSH_INVALID");
}

// Node otherwise derives SNI and certificate identity from the overridable Host header.
function tlsServername(url) {
  const hostname = url.hostname.replace(/^\[|\]$/gu, "");
  return isIP(hostname) ? "" : hostname;
}

export function validateDshOptions(value, socket = false) {
  if (!value || typeof value !== "object") throw safeError("DSH_INVALID");
  let base;
  try { base = new URL(value.baseUrl); } catch { throw safeError("DSH_INVALID"); }
  if (typeof value.baseUrl !== "string" || value.baseUrl.length > 2048 || !["http:", "https:"].includes(base.protocol)
    || base.username || base.password || base.search || base.hash || base.pathname !== "/" || !base.hostname
    || base.port === "0" || /\s/u.test(value.baseUrl)
    || Array.from(value.baseUrl).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw safeError("DSH_INVALID");
  const host = value.hostHeader ?? base.host;
  if (typeof host !== "string" || !/^(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::[1-9][0-9]{0,4})?$/u.test(host)) throw safeError("DSH_INVALID");
  let parsedHost;
  try { parsedHost = new URL(`http://${host}`); } catch { throw safeError("DSH_INVALID"); }
  if (parsedHost.port && Number(parsedHost.port) > 65535) throw safeError("DSH_INVALID");
  const cookie = value.cookie;
  const authentication = !socket && value.method === "POST" && authenticationPaths.has(value.path);
  if (cookie !== undefined && !validCookie(cookie, authentication)) throw safeError("DSH_INVALID");
  const headers = { Host: host, Accept: "application/json" };
  if (cookie) headers.Cookie = cookie;
  if (socket) {
    if (typeof value.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/u.test(value.id)) throw safeError("DSH_INVALID");
    return { url: new URL("/api/remote.mux", base), headers, id: value.id };
  }
  const { method, path, body } = value;
  if (typeof path !== "string" || path.length > 8192 || /[^\x21-\x7e]/u.test(path) || !["GET", "POST"].includes(method)) throw safeError("DSH_INVALID");
  const login = method === "GET" && /^\/\?token=[a-zA-Z0-9_.~%-]{1,8000}$/u.test(path);
  if (!(login || authentication || method === "POST" && path.startsWith("/api/") && allowedRpc.has(path.slice(5)))) throw safeError("DSH_INVALID");
  if (body !== undefined && typeof body !== "string" || method === "GET" && body !== undefined) throw safeError("DSH_INVALID");
  if (Buffer.byteLength(body ?? "") > (authentication ? DSH_LIMITS.authBytes : DSH_LIMITS.requestBytes)) throw safeError("DSH_TOO_LARGE");
  if (authentication) validateAuthenticationBody(path, body);
  if (method === "POST") headers["Content-Type"] = "application/json";
  return { url: new URL(path, base), method, headers, body };
}

/** No renderer-controlled headers, proxy, redirects, filesystem or process surface. */
export function createDshTransport(emit = () => {}) {
  const requests = new Set();
  const sockets = new Map();
  let disposed = false;
  function active() { if (disposed) throw safeError(); }
  function notify(value) { if (!disposed) emit(value); }
  return {
    async request(value) {
      active();
      const config = validateDshOptions(value);
      if (requests.size >= 4) throw safeError("DSH_BUSY");
      return new Promise((resolve, reject) => {
        let settled = false;
        let timer;
        const finish = (error, result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          requests.delete(request);
          if (error) reject(error); else resolve(result);
        };
        const request = (config.url.protocol === "https:" ? https : http).request(config.url, {
          method: config.method, headers: config.headers, agent: false, rejectUnauthorized: true,
          servername: tlsServername(config.url),
        }, (response) => {
          const chunks = [];
          let count = 0;
          if (Number(response.headers["content-length"]) > DSH_LIMITS.responseBytes) {
            finish(safeError("DSH_TOO_LARGE")); response.destroy(); return;
          }
          response.on("data", (chunk) => {
            count += chunk.length;
            if (count > DSH_LIMITS.responseBytes) { finish(safeError("DSH_TOO_LARGE")); response.destroy(); return; }
            chunks.push(chunk);
          });
          response.on("error", () => finish(safeError()));
          response.on("end", () => finish(null, { status: response.statusCode ?? 0,
            body: Buffer.concat(chunks).toString("utf8"), setCookies: response.headers["set-cookie"] ?? [] }));
        });
        requests.add(request);
        timer = setTimeout(() => { finish(safeError("DSH_TIMEOUT")); request.destroy(); }, DSH_LIMITS.timeoutMs);
        request.on("error", () => finish(safeError()));
        request.end(config.body);
      });
    },
    async openSocket(value) {
      active();
      const config = validateDshOptions(value, true);
      if (sockets.has(config.id) || sockets.size >= 4) throw safeError("DSH_BUSY");
      return new Promise((resolve, reject) => {
        let opened = false;
        let settled = false;
        const url = new URL(config.url);
        url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
        const socket = new WebSocket(url, { headers: config.headers, followRedirects: false, rejectUnauthorized: true,
          servername: tlsServername(config.url),
          perMessageDeflate: false, maxPayload: DSH_LIMITS.responseBytes, handshakeTimeout: 15000, closeTimeout: 2000 });
        sockets.set(config.id, socket);
        const rejectOpen = () => { if (!settled) { settled = true; reject(safeError()); } };
        socket.on("open", () => {
          if (disposed || sockets.get(config.id) !== socket) { rejectOpen(); socket.terminate(); return; }
          opened = true; settled = true;
          notify({ id: config.id, type: "open" });
          resolve({ id: config.id });
        });
        socket.on("message", (data, binary) => {
          if (binary) { socket.close(1003); return; }
          notify({ id: config.id, type: "message", data: data.toString("utf8") });
        });
        socket.on("error", () => {
          rejectOpen();
          if (opened) notify({ id: config.id, type: "error" });
        });
        socket.on("close", () => {
          if (sockets.get(config.id) === socket) sockets.delete(config.id);
          rejectOpen();
          notify({ id: config.id, type: "closed" });
        });
      });
    },
    async sendSocket(value) {
      active();
      if (!value || typeof value.data !== "string" || Buffer.byteLength(value.data) > DSH_LIMITS.requestBytes) throw safeError("DSH_TOO_LARGE");
      const socket = sockets.get(value.id);
      if (!socket || socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > DSH_LIMITS.requestBytes) throw safeError();
      return new Promise((resolve, reject) => socket.send(value.data, (error) => error ? reject(safeError()) : resolve()));
    },
    async closeSocket(value) {
      const socket = sockets.get(value?.id);
      if (!socket) return;
      sockets.delete(value.id);
      if (socket.readyState === WebSocket.OPEN) socket.close(1000); else socket.terminate();
    },
    dispose() {
      disposed = true;
      for (const request of requests) request.destroy();
      requests.clear();
      for (const socket of sockets.values()) socket.terminate();
      sockets.clear();
    },
  };
}
